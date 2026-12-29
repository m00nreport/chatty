/**
 * The frames that report something happening TO the session rather than in
 * it: a pause, a compaction, a memory recall, a `/clear`, a timer firing, a
 * warning about the session's set-up.
 *
 * Its own file because they are read before the message's own `type` is looked
 * at all - each one is recognised by a helper of its own next door, and any of
 * them can arrive wearing a type the folds below would otherwise claim.
 */

import {
  COMPACTING_KEY,
  compactingLine,
  compactionLine,
  compactionProgress,
} from '../../compaction';
import { text } from '../blocks';
import { cliWarningLine, codeRunFailure } from '../../cliWarning';
import { isConversationReset } from '../../conversationReset';
import { memoryRecallLine } from '../../memoryRecall';
import { waitingLine } from '../../waiting';
import { wakeupLine } from '../../wakeup';
import type { WaitingLine } from '../../waiting';
import { MAIN, bucketAt, bucketFor, dropLast, lastIndex, nextId } from './state';
import type { FoldState } from './state';
import type { ContentItem, RawMessage } from '../../types';
import { LIMIT_REPEAT } from '../../../../../src/limitNotice';

/**
 * One line per `key` in the whole conversation, and the newest wins - so the
 * earlier one is REMOVED here rather than the new one suppressed.
 *
 * Claude Code reports its usage on every turn once a threshold is passed, so a
 * session collects a line per turn saying the same thing with a share that has
 * moved a point. Reported 2026-08-30 three times, and the first two answers
 * were both too timid. Comparing the TEXT let `25% used` and `26% used`
 * through, because the share ticks. Comparing only the line IMMEDIATELY above
 * then let them through again the moment anything was said in between - which,
 * in a conversation, is always; that is what the third report was a screenshot
 * of.
 *
 * The notice ends up at the bottom, beside the work in hand, carrying the
 * current figure - which is what a status is for, and what a transcript entry
 * restating a stale one is not. The key is the limit WINDOW, so the reached
 * line replaces the warning about that same window too, and a compaction that
 * failed replaces the line saying it was still running.
 *
 * Except a usage warning the host marked a REPEAT (`src/limitNotice.ts`):
 * `restate` updates it where it stands, and with no earlier line in this tab
 * nothing is drawn at all, because it was said before - in this session, in
 * another, or before a reload.
 *
 * The scan is `lastIndex`, shared with the other one-of-a-kind lines and
 * with `restate`, so the two cannot disagree about which line is the earlier
 * one.
 */
function dropWaiting(bucket: ContentItem[], key: string): void {
  dropLast(bucket, (item) => item.kind === 'waiting' && item.key === key);
}

/**
 * Put `line` in place of the earlier line of its key, if there is one. A new
 * object at the same index and with the same id, so the row re-renders with
 * the new figure and stays put.
 */
function restate(state: FoldState, bucket: ContentItem[], line: WaitingLine): void {
  const at = lastIndex(bucket, (item) => item.kind === 'waiting' && item.key === line.key);
  const earlier = bucket[at];
  if (earlier?.kind === 'waiting') {
    bucket[at] = { ...drawWaiting(state, line), id: earlier.id };
  }
}

/** A `WaitingLine` as the transcript holds it. */
function drawWaiting(state: FoldState, line: WaitingLine): ContentItem {
  return {
    kind: 'waiting',
    id: nextId(state),
    text: line.text,
    key: line.key,
    label: line.label,
    title: line.title,
    tone: line.tone,
    ...(line.busy ? { busy: true } : {}),
    ...(line.pause ? { pause: true } : {}),
    ...(line.retryMs ? { retryMs: line.retryMs } : {}),
  };
}

// A compaction is the CLI folding everything above into a summary. It
// happens silently, and it is exactly the point after which the model
// stops remembering how the session began - so with nothing on screen it
// reads as the panel having lost the thread. Into the main conversation
// rather than a bucket: the context is the session's, not a subagent's.
// A pause the CLI is taking rather than a step it is running. Both frames
// arrive when nothing else does, which is what made them look like a hang.
export function foldWaiting(
  state: FoldState,
  message: RawMessage,
  parentId: string | null
): boolean {
  const waiting = waitingLine(message);
  if (!waiting) {
    return false;
  }
  const bucket = bucketFor(state, parentId);
  // See `dropWaiting`: a keyed line replaces the earlier one of its kind rather
  // than stacking under it. The retry line has no key on purpose - its repeats
  // are not repeats, they count the attempts.
  if (waiting.key !== undefined) {
    if (message[LIMIT_REPEAT] === true) {
      restate(state, bucket, waiting);
      return true;
    }
    dropWaiting(bucket, waiting.key);
  }
  bucket.push(drawWaiting(state, waiting));
  return true;
}

/**
 * A compaction reported as it runs, rather than only once it is over.
 *
 * The line itself is `compactingLine` in `session/compaction.ts`, beside the
 * boundary line and the frame reader - the same arrangement every other
 * notice here has, and the reason this file holds no wording of its own.
 *
 * It is a `waiting` item, which is the shape a pause uses: a line in the
 * transcript AND the heading the live strip shows, so one arm answers both
 * halves of the report - nothing in the conversation, and "Thinking" on the
 * strip while the CLI was folding a full window.
 *
 * Success leaves NO line behind, which is why the drop is unconditional and
 * the push is not: `foldCompaction` below draws the boundary with the numbers
 * on it, which is the better record and arrives moments later.
 */
export function foldCompacting(state: FoldState, message: RawMessage): boolean {
  const progress = compactionProgress(message);
  if (!progress) {
    return false;
  }
  const bucket = bucketFor(state, undefined);
  dropWaiting(bucket, COMPACTING_KEY);
  const line = compactingLine(progress);
  if (line) {
    bucket.push(drawWaiting(state, line));
  }
  return true;
}

export function foldCompaction(state: FoldState, message: RawMessage): boolean {
  const compacted = compactionLine(message);
  if (!compacted) {
    return false;
  }
  bucketFor(state, undefined).push({
    kind: 'compaction',
    id: nextId(state),
    text: compacted.text,
    title: compacted.title,
    ...(compacted.anchorUuid ? { anchorUuid: compacted.anchorUuid } : {}),
  });
  return true;
}

/**
 * `/clear`. Only the line: what the reset drops is dropped from the message
 * array before this runs - see `conversationReset.ts`.
 */
export function foldConversationReset(state: FoldState, message: RawMessage): boolean {
  if (!isConversationReset(message)) {
    return false;
  }
  state.clearReceiptDue = true;
  bucketFor(state, undefined).push({
    kind: 'cleared',
    id: nextId(state),
    ...(typeof message.timestamp === 'string' ? { at: message.timestamp } : {}),
    ...(typeof message.trigger === 'string' ? { trigger: message.trigger } : {}),
  });
  return true;
}

/**
 * The compaction this synthetic row is the summary OF, or nothing.
 *
 * By the uuid the boundary named, wherever that line ended up - which is the
 * link the CLI writes down, rather than one read off the order. Adjacency is
 * the fallback for a boundary that named no anchor, and only for that: a
 * compaction that DID name one and does not match is a different compaction,
 * and this row is some other synthetic message.
 */
function summarised(
  bucket: ContentItem[],
  message: RawMessage
): Extract<ContentItem, { kind: 'compaction' }> | undefined {
  const uuid = typeof message.uuid === 'string' ? message.uuid : undefined;
  if (uuid) {
    for (let at = bucket.length - 1; at >= 0; at -= 1) {
      const item = bucket[at];
      if (item.kind === 'compaction' && item.anchorUuid === uuid) {
        return item;
      }
    }
  }
  const last = bucket[bucket.length - 1];
  return last?.kind === 'compaction' && last.anchorUuid === undefined ? last : undefined;
}

/**
 * The summary a compaction replaced the conversation with, folded under the
 * line above rather than drawn as something the user typed.
 *
 * Measured 2026-09-21 with a real `/compact`: right after the boundary the CLI
 * replays the summary as a `user` frame with `isSynthetic: true` and the
 * boundary's `anchor_uuid` as its uuid. Read as a user message it was a wall
 * of "This session is being continued from a previous conversation..." in the
 * user's own bubble, and it took a turn number the Rewind picker then offered.
 *
 * The flag alone cannot be the rule: `isSynthetic` is the CLI's word for every
 * message it wrote in the user's voice (hook feedback, an image placeholder, a
 * caveat - swept across 1189 transcripts on disk). What tells this one apart
 * is written down by the CLI rather than worked out here - the boundary's
 * `anchor_uuid` IS the summary's uuid, on all 12 pairs on disk (swept
 * 2026-09-21) and on both live `/compact` runs. A reopened session gets the
 * same pair from `src/compactBoundary.ts`, which puts the boundary the SDK's
 * replay drops back in front of it, anchor included.
 */
export function foldCompactionSummary(state: FoldState, message: RawMessage): boolean {
  if (message.type !== 'user' || message.isSynthetic !== true) {
    return false;
  }
  const summary = text(message.message?.content).trim();
  if (!summary) {
    return false;
  }
  // Read first, claim only on a change: a synthetic row that belongs to no
  // compaction is not this fold's and must not mark the bucket dirty.
  const bucket = bucketAt(state, MAIN);
  const compaction = summarised(bucket, message);
  if (!compaction || compaction.summary !== undefined) {
    return false;
  }
  compaction.summary = summary;
  state.touched.buckets.add(MAIN);
  return true;
}

/**
 * A turn the CLI started on a timer. Into the main conversation, like a
 * compaction: a wakeup is the session's, whatever was open when it was set.
 */
export function foldWakeup(state: FoldState, message: RawMessage): boolean {
  const woken = wakeupLine(message);
  if (!woken) {
    return false;
  }
  bucketFor(state, undefined).push({ kind: 'wakeup', id: nextId(state), ...woken });
  return true;
}

/**
 * A warning the CLI sends about the session. Into the main conversation: it
 * is about the session's set-up, not any tool call that happened to be open.
 * Except code Claude ran that failed, which comes as one and is a step of the
 * work instead: a failed note, one per run, never de-duplicated.
 *
 * One line per key, the newest kept and the older REMOVED - the same rule as
 * `dropWaiting`, for the same reason: a warning about the set-up is sent again
 * when the set-up is read again, and repeating it adds nothing.
 */
export function foldCliWarning(state: FoldState, message: RawMessage): boolean {
  // Code Claude ran that failed is a step of the work, not a warning about the
  // session: a note the work window takes in - see `codeRunFailure`.
  const failure = codeRunFailure(message);
  if (failure !== undefined) {
    bucketFor(state, undefined).push({ kind: 'note', id: nextId(state), text: failure, failed: true });
    return true;
  }
  const warning = cliWarningLine(message);
  if (!warning) {
    return false;
  }
  const bucket = bucketFor(state, undefined);
  dropLast(bucket, (item) => item.kind === 'warning' && item.key === warning.key);
  bucket.push({ kind: 'warning', id: nextId(state), ...warning });
  return true;
}

// Same reasoning as compaction above: what memory the model is working
// from is the session's context, not whichever tool call happened to be
// open when the supervisor folded it in.
export function foldMemoryRecall(state: FoldState, message: RawMessage): boolean {
  const recalled = memoryRecallLine(message);
  if (!recalled) {
    return false;
  }
  bucketFor(state, undefined).push({
    kind: 'memoryRecall',
    id: nextId(state),
    mode: recalled.mode,
    memories: recalled.memories,
  });
  return true;
}
