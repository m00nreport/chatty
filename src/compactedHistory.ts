/**
 * The conversation from before a compaction, which a reopened tab lost.
 *
 * A compaction starts the transcript's parent chain again: the boundary row
 * has `parentUuid: null`, and the conversation it replaced is reached only
 * through its `logicalParentUuid`. `getSessionMessages` walks the chain from
 * the last message, so it stops at the newest boundary - measured 2026-12-18
 * on this disk, a session with 561 user and assistant rows came back as 5 on
 * a reopen, and one with 1,241 as 4. Live, the panel keeps everything it was
 * shown, so the loss appeared only at the next window reload, an extension
 * update or a reopen from the history list.
 *
 * The SDK can read the earlier part too: handed the file's rows up to the
 * compaction, through a `sessionStore` that loads exactly those, it returns
 * that stretch of the conversation exactly as a reopen before the compaction
 * would have. Verified the same day: given the whole file, the store path
 * returns what the file path returns, row for row, on every session checked.
 * So the earlier stretches are the SDK's own reading rather than a chain walk
 * of ours, and every restorer after this sees rows of one shape.
 *
 * Two things the file does that this has to undo:
 * - the reply just before a compaction is replayed again right after its
 *   summary, under the same uuid. Live it was drawn once, before the line, so
 *   the first copy stays;
 * - a summary does not always hang directly under its boundary
 *   (`boundaryAbove`).
 *
 * Nothing here imports `vscode` or the SDK.
 */

import { uuidOf } from './apiErrorBranch';
import { boundaryAbove, isCompactSummary, rowsByUuid } from './compactBoundary';
import type { Keyed } from './compactBoundary';

/** The SDK's reading of the file's first rows, as `getSessionMessages` would give it. */
export type ReadEarlier = (entries: unknown[]) => Promise<unknown[]>;

/**
 * `messages` with every stretch before each compaction in front of it, oldest
 * first, each one read by `readEarlier` from the rows that came before.
 *
 * Returns `messages` itself when nothing was compacted, so the common reopen
 * pays one scan of the file and nothing else.
 */
export async function withEarlierStretches(
  messages: unknown[],
  entries: unknown[],
  readEarlier: ReadEarlier
): Promise<unknown[]> {
  if (!entries.some(isCompactSummary)) {
    return messages;
  }
  const rows = rowsByUuid(entries);
  // The FIRST line of each uuid: a reply replayed after a summary is written
  // again under its old uuid, and the cut belongs before the boundary.
  const lines = new Map<string, number>();
  entries.forEach((entry, line) => {
    const uuid = uuidOf(entry);
    if (uuid && !lines.has(uuid)) {
      lines.set(uuid, line);
    }
  });

  const stretches = [messages];
  let head = messages;
  // Each stretch must end before the one after it began, which is also what
  // ends the loop on a file that links in a circle.
  let before = entries.length;
  for (;;) {
    const boundary = boundaryOf(head, rows);
    if (!boundary) {
      break;
    }
    const cut = cutFor(boundary, lines);
    if (cut === undefined || cut <= 0 || cut >= before) {
      break;
    }
    const earlier = await readEarlier(entries.slice(0, cut));
    if (earlier.length === 0) {
      break;
    }
    stretches.unshift(earlier);
    head = earlier;
    before = cut;
  }
  if (stretches.length === 1) {
    return messages;
  }

  const seen = new Set<string>();
  const out: unknown[] = [];
  for (const stretch of stretches) {
    for (const row of stretch) {
      const uuid = uuidOf(row);
      if (uuid !== undefined) {
        if (seen.has(uuid)) {
          continue;
        }
        seen.add(uuid);
      }
      out.push(row);
    }
  }
  return out;
}

/** The boundary the stretch opens with: the one above its first summary. */
function boundaryOf(stretch: unknown[], rows: ReadonlyMap<string, Keyed>): Keyed | undefined {
  for (const message of stretch) {
    const uuid = uuidOf(message);
    const row = uuid === undefined ? undefined : rows.get(uuid);
    if (row && isCompactSummary(row)) {
      return boundaryAbove(row, rows);
    }
  }
  return undefined;
}

/**
 * How many of the file's rows the earlier stretch is read from: up to and
 * including the message the compaction followed, so the SDK's newest message
 * in that slice is the one the conversation had reached. The boundary's own
 * line when the file does not name that message.
 */
function cutFor(boundary: Keyed, lines: ReadonlyMap<string, number>): number | undefined {
  const logical =
    typeof boundary.logicalParentUuid === 'string' ? lines.get(boundary.logicalParentUuid) : undefined;
  return logical !== undefined ? logical + 1 : lines.get(boundary.uuid);
}
