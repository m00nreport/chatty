/**
 * The conversation a reopened tab draws, put back together from the file.
 *
 * `getSessionMessages()` is not the transcript. It is the transcript's own
 * parent chain, walked from the last message back, filtered to `user` and
 * `assistant` - and six different kinds of row fall out of that, each
 * measured separately and each restored by its own module:
 *
 * - the turns a connection error orphaned from the chain (`apiErrorBranch.ts`);
 * - the sends the CLI folded into a running turn, filed as attachments
 *   (`foldedSends.ts`);
 * - the messages another session sent, dropped whole (`peerMessages.ts`);
 * - the compaction boundary, never returned, and its summary returned with
 *   every flag stripped (`compactBoundary.ts`);
 * - the row saying a timer started the turn, dropped whole
 *   (`wakeupMarkers.ts`);
 * - a terminal command's late end that started a turn, which the panel sends
 *   marked as not the user's and the replay therefore drops
 *   (`lateEndRows.ts`).
 *
 * One more falls out and is put back BEFORE this runs, not here: every
 * stretch before a compaction, which the replay never reaches past the
 * boundary's null parent (`compactedHistory.ts`, read in by
 * `storedConversation.ts`). So `messages` already holds them.
 *
 * And some fields fall off rows that keep their place: the `error` tag on the
 * CLI's own synthetic answers (`errorTags.ts`), without which a "Failed to
 * authenticate" reads as a reply; how a thinking block arrived
 * (`thinkingTags.ts`), without which some of Claude's words to the user read
 * as reasoning; and the sidecar of a tool result, which is the only place a
 * `Write` over an existing file says what it changed (`writePatch.ts`).
 *
 * One thing the file cannot say at all, which the panel remembered instead:
 * which compactions it started itself while the session sat idle
 * (`idleCompaction.ts`), and so which `/compact` rows were never the reader's.
 *
 * They stay separate modules because they anchor differently, for reasons each
 * one measured on real transcripts: by file position, after a precomputed
 * uuid, and after the nearest row the replay kept. What they do NOT have
 * separately is an order, and the order is load-bearing - which is why this
 * exists rather than the calls being nested at the one call site in an 84kb
 * file that imports `vscode` and so cannot be reached by the unit suite.
 *
 * **The order, and why.** The api_error splice runs FIRST, because everything
 * after it reads what it returns - `withPeerMessages` skips any row whose uuid
 * is already in the replay, and `planFromHistory` folds the result to decide
 * which step the plan is on. Peer rows are the one place the two splices could
 * both claim a row, and they are settled inside `apiErrorBranch.ts`, which
 * declines them by `isPeerRow` so the card is built here rather than the raw
 * envelope drawn there.
 *
 * Nothing here imports `vscode` or the SDK.
 */

import { withApiErrorBranches } from './apiErrorBranch';
import { withCompactBoundaries } from './compactBoundary';
import { markIdleCompactions } from './idleCompaction';
import { withErrorTags } from './errorTags';
import { foldedSendsFrom, withFoldedSends } from './foldedSends';
import { withLateEnds } from './lateEndRows';
import { withPeerMessages } from './peerMessages';
import { withThinkingTags } from './thinkingTags';
import { withWakeups } from './wakeupMarkers';
import { withWritePatches } from './writePatch';

/**
 * `messages` as `storedConversation` returned them - the SDK's replay of every
 * stretch - plus everything the file has that they do not.
 *
 * `entries` is one read of the same transcript - `readTranscriptEntries` - so
 * every restorer sees the same file rather than reading it again.
 */
export function restoreTranscript(
  messages: unknown[],
  entries: unknown[],
  /** The compaction boundaries this panel started while the session sat idle. */
  idleCompactions: readonly string[] = []
): unknown[] {
  let rows = withApiErrorBranches(messages, entries);
  rows = withFoldedSends(rows, foldedSendsFrom(entries));
  rows = withPeerMessages(rows, entries);
  // After the peer splice, so a message from another session that arrived
  // before the timer fired is an anchor here rather than a row this lands in
  // front of.
  rows = withWakeups(rows, entries);
  // Anchored the same way, so the same place in the order.
  rows = withLateEnds(rows, entries);
  // The order is not load-bearing for this one: it only needs the summary
  // row's final position, and it adds a `system` row nothing above would claim.
  rows = withCompactBoundaries(rows, entries);
  // After the boundaries are back, since those are the rows it marks - the
  // replay drops every one of them (`compactBoundary.ts`).
  rows = markIdleCompactions(rows, idleCompactions);
  // The tags go on after everything else, so a row the api_error splice put
  // back is tagged exactly like one the replay kept.
  rows = withErrorTags(rows, entries);
  rows = withThinkingTags(rows, entries);
  // And what each overwriting `Write` actually changed, which the replay
  // drops with the rest of the result's sidecar - see `writePatch.ts`.
  return withWritePatches(rows, entries);
}
