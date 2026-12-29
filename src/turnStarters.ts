/**
 * Rows the replay dropped that STARTED a turn, put back in front of it.
 *
 * Two kinds so far, each with its own module saying what it draws in the
 * row's place: a timer's fire (`wakeupMarkers.ts`) and a terminal command's
 * late end sent while the session was idle (`lateEndRows.ts`). Both are
 * `user` rows the CLI writes with `isMeta: true`, and `getSessionMessages`
 * returns the turn each started without them. Where they go back is the part
 * that was measured, so it is written once.
 *
 * **Anchored on what the row STARTED, not on what came before it.** The row
 * goes in front of the first kept row whose parent chain reaches it through
 * rows the replay dropped. On the wakeup probe's transcript that chain is
 * reply <- three attachments <- the fire <- the previous turn's stop hook.
 * Anchoring after the previous kept row instead put every fire from before a
 * compaction at the very top of a reopened tab - the replay starts at the
 * summary, so none of their turns are on screen - and a fire on a branch the
 * conversation later left was drawn on the branch it kept.
 *
 * Nothing here imports `vscode` or the SDK.
 */

import { uuidOf } from './apiErrorBranch';

type Row = { parentUuid?: unknown };

/** A dropped row that started a turn: its uuid, and what to draw in its place. */
export type Starter = { uuid: string; drawn: unknown };

/**
 * `messages` with what `starterOf` draws in front of every turn such a row
 * began.
 *
 * Returns the same array when there is nothing to do, so a caller can tell -
 * and nearly every reopen is that one.
 */
export function inFrontOfWhatTheyStarted(
  messages: unknown[],
  entries: unknown[],
  starterOf: (entry: unknown) => Starter | undefined
): unknown[] {
  // Nearly every transcript has none at all, and then nothing is indexed.
  if (!entries.some((entry) => starterOf(entry) !== undefined)) {
    return messages;
  }
  const rows = new Map<string, unknown>();
  for (const entry of entries) {
    const uuid = uuidOf(entry);
    if (uuid) {
      rows.set(uuid, entry);
    }
  }
  const kept = new Set(messages.map(uuidOf).filter(Boolean));
  const drawn = new Set<string>();
  const before = new Map<string, unknown>();
  for (const message of messages) {
    const uuid = uuidOf(message);
    if (!uuid) {
      continue;
    }
    // Up through the rows the replay dropped, stopping at the first one it
    // kept: anything past that belongs to the turn above. `seen` bounds a
    // file whose links loop, which would otherwise never end.
    const seen = new Set<string>();
    let parent = (rows.get(uuid) as Row | undefined)?.parentUuid;
    while (typeof parent === 'string' && !kept.has(parent) && !seen.has(parent)) {
      seen.add(parent);
      const row = rows.get(parent);
      const starter = starterOf(row);
      if (starter) {
        // The first row the starter began gets it; a retry of the same turn
        // reaches the same starter and must not draw it twice.
        if (!drawn.has(starter.uuid)) {
          drawn.add(starter.uuid);
          before.set(uuid, starter.drawn);
        }
        break;
      }
      parent = (row as Row | undefined)?.parentUuid;
    }
  }
  if (before.size === 0) {
    return messages;
  }
  const out: unknown[] = [];
  for (const message of messages) {
    const drawnHere = before.get(uuidOf(message) ?? '');
    if (drawnHere) {
      out.push(drawnHere);
    }
    out.push(message);
  }
  return out;
}
