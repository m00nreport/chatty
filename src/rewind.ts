/**
 * Undoing a turn's file changes.
 *
 * `rewindFiles(userMessageId)` restores every tracked file to its state at that
 * message, so the points to offer are the user's own turns. Their UUIDs are
 * read from the stored session - the CLI's echo of a turn is dropped before
 * the panel sees it (`streamConsumer.ts`) - so the list and the ids come from
 * the same read.
 *
 * Nothing here imports `vscode` or the SDK.
 */

import { withCompactBoundaries } from './compactBoundary';
import { markIdleCompactions } from './idleCompaction';
import { peerBodyOf } from './peerMessages';
import { isPlumbingTurn } from './plumbingTurns';
import { splitReply } from './replyQuote';

/** One point a session can be rewound to. */
export type RewindTarget = {
  /** The stored user message's UUID, which is what `rewindFiles` takes. */
  uuid: string;
  /** The turn as the picker shows it. */
  label: string;
};

/** How much of a message the picker shows before it becomes unreadable. */
const LABEL_MAX = 80;

/**
 * A turn as both sides write it.
 *
 * The transcript in the panel and the session on disk are two different lists,
 * so a turn is matched across them by what it says. Shared here so neither side
 * can shorten or flatten it differently.
 */
export function labelFor(text: string): string {
  // A reply to part of an answer leads with its question, and the passage it
  // quotes follows: two replies asking "why?" about different passages must
  // not share a label, or the match falls back to the position, which can
  // name another turn - and Rewind restores files. See `replyQuote.ts`.
  const { quote, rest } = splitReply(text);
  const words = quote === undefined ? rest : rest.trim() ? `${rest} (re: ${quote})` : quote;
  const flat = words.replace(/\s+/g, ' ').trim();
  return flat.length > LABEL_MAX ? `${flat.slice(0, LABEL_MAX)}...` : flat;
}

function contentText(content: unknown): string {
  if (typeof content === 'string') {
    return content;
  }
  if (!Array.isArray(content)) {
    return '';
  }
  // A turn with an image and a sentence still has a sentence.
  const block = content.find(
    (entry) => (entry as { type?: string })?.type === 'text'
  ) as { text?: unknown } | undefined;
  return typeof block?.text === 'string' ? block.text : '';
}

/**
 * The turns worth offering, newest first.
 *
 * Only the user's own messages: a stored session is mostly tool results, which
 * are user-role messages too and would fill the picker with output nobody
 * typed. Synthetic messages are the CLI talking to itself.
 */
export function rewindTargets(messages: unknown[]): RewindTarget[] {
  const targets: RewindTarget[] = [];
  for (const entry of messages) {
    const message = entry as {
      type?: string;
      uuid?: string;
      isSynthetic?: boolean;
      isQueuedCommand?: boolean;
      parent_tool_use_id?: string | null;
      message?: { content?: unknown };
    };
    if (
      message?.type !== 'user' ||
      typeof message.uuid !== 'string' ||
      message.isSynthetic === true ||
      // Sent while Claude was working and folded into the running turn. SDK
      // 0.3.274 started returning these from `getSessionMessages`; the CLI
      // takes no checkpoint for them (0 of 54 here, measured 2026-09-22), so
      // there is nothing to rewind to. `isRewindPoint` in the webview is the
      // other half of this rule.
      message.isQueuedCommand === true ||
      (message.parent_tool_use_id ?? null) !== null
    ) {
      continue;
    }
    // A message from another session is a real turn here - it has a uuid and
    // the CLI can rewind to it - but its stored text is the whole wire
    // envelope, which listed the row as `Another Claude session sent a
    // message: <cross-session-message from="uds:...`. The body says the same
    // thing the card on screen does.
    const raw = peerBodyOf(entry) ?? contentText(message.message?.content);
    const text = raw.replace(/\s+/g, ' ').trim();
    // Not every user row is a turn: three of them are wrappers the panel draws
    // as notes. The list lives in `plumbingTurns.ts` rather than here, and the
    // reason is written up there - this line spelled two of the three and had
    // just been edited to add one of them, while the third had been offering
    // nine bogus rewind points per session all along.
    if (!text || isPlumbingTurn(text)) {
      continue;
    }
    // The RAW text, as the panel's side passes it: `labelFor` takes a reply's
    // quote off by its blank line, which flattening first would erase - the
    // two sides then labelled one turn differently and Rewind fell back to
    // the position, which can name another turn.
    targets.push({ uuid: message.uuid, label: labelFor(raw) });
  }
  // Newest first: the turn most likely to be undone is the one just taken.
  return targets.reverse();
}

/**
 * The turns of a stored session, counted as the reopened tab counts them:
 * each compaction's summary marked as the CLI's own (`withCompactBoundaries`),
 * and the `/compact` the panel sent itself while the session sat idle taken
 * out (`markIdleCompactions`), both as `restoreTranscript` does. The panel's
 * turn number is what `targetForTurn` falls back to, so one extra row here
 * per idle compaction named an earlier turn's files - found in the 0.8.12
 * review, once every stretch of a compacted session was read.
 */
export function storedTargets(
  messages: unknown[],
  entries: unknown[],
  idleCompactions: readonly string[]
): RewindTarget[] {
  return rewindTargets(markIdleCompactions(withCompactBoundaries(messages, entries), idleCompactions));
}

/**
 * Which stored turn a bubble in the transcript is.
 *
 * The two lists are built from different things - one from the live stream,
 * one from what the CLI wrote down - so neither an index nor the text alone is
 * enough on its own. The text decides when it is unique, which is almost
 * always; the position decides when the same thing was asked twice.
 */
export function targetForTurn(
  targets: RewindTarget[],
  turn: number,
  text: string
): RewindTarget | undefined {
  const wanted = labelFor(text);
  const named = targets.filter((target) => target.label === wanted);
  if (named.length === 1) {
    return named[0];
  }
  // `targets` is newest first, and a turn index counts from the start.
  return [...targets].reverse()[turn];
}

/** What `rewindFiles` answers, as far as this is concerned. */
export type RewindOutcome = {
  canRewind: boolean;
  error?: string;
  filesChanged?: string[];
  insertions?: number;
  deletions?: number;
  /** On a real rewind, also counts `skippedForFailedBackup`. */
  skippedLinks?: number;
  /**
   * Files left as they are because a backup failed (SDK 0.3.354). A preview
   * reports it too, and leaves those files out of `filesChanged`.
   */
  skippedForFailedBackup?: number;
};

/** The sentence for files a backup failed for, or nothing. */
function failedBackupNote(outcome: RewindOutcome): string {
  const failed = outcome.skippedForFailedBackup ?? 0;
  if (failed <= 0) {
    return '';
  }
  // "a backup", not "its backup": the count takes in files created after one failed.
  return failed === 1
    ? ' 1 file stays as it is because a backup failed.'
    : ` ${failed} files stay as they are because a backup failed.`;
}

/**
 * The sentence to show for a preview.
 *
 * **A rewind can report success and change nothing.** Measured 2026-08-24: only
 * the file-editing tools are checkpointed, so a turn that wrote through a shell
 * redirect leaves no backup - and `rewindFiles` still answers `canRewind: true`
 * with an empty file list. Said plainly here, because a Rewind button that
 * claims to have worked and did not is worse than one that refuses.
 */
export function describePreview(outcome: RewindOutcome): string {
  if (!outcome.canRewind) {
    return outcome.error ?? 'This session cannot be rewound.';
  }
  const files = outcome.filesChanged ?? [];
  const failed = failedBackupNote(outcome);
  if (files.length === 0) {
    // With a failed backup, "no file changed" would be false.
    return failed
      ? `Nothing can be restored.${failed}`
      : 'Nothing to restore: no checkpointed file changed since then. Anything written by a shell command is not tracked.';
  }
  const count = files.length === 1 ? '1 file' : `${files.length} files`;
  return `Restore ${count}: +${outcome.insertions ?? 0} -${outcome.deletions ?? 0}${failed && `.${failed}`}`;
}

/** The sentence to show once it has actually run. */
export function describeResult(outcome: RewindOutcome): string {
  if (!outcome.canRewind) {
    return outcome.error ?? 'Nothing was rewound.';
  }
  // `skippedLinks` counts the failed backups as well, so they are taken out
  // of it rather than reported twice.
  const unsafe = Math.max(0, (outcome.skippedLinks ?? 0) - (outcome.skippedForFailedBackup ?? 0));
  const note =
    unsafe > 0
      ? ` ${unsafe} left alone: a link, a moved parent directory or a file on another computer made restoring them unsafe.`
      : '';
  return `Files restored.${note}${failedBackupNote(outcome)}`;
}
