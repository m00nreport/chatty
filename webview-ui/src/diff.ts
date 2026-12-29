/**
 * Line diffs for the changed-file rows.
 *
 * Everything needed is already in the stream: an `Edit` tool call carries the
 * text it replaced and the text it wrote, so the diff can be computed here
 * without asking the host to read anything. A `Write` carries only the new
 * content, which is why `EditSummary.coarse` and the `whole` flag upstream
 * exist - a rewrite cannot report removals it was never told about.
 */

import { LruCache } from './lruCache';
import type { PatchLine } from '../../src/writePatch';

/** One replacement, as the tool call describes it. */
export type EditPair = { before: string; after: string };

/**
 * One line of a diff. The same type a `Write` result's patch is read into
 * (`src/writePatch.ts`), so the two kinds of edit row cannot drift apart. A
 * `gap` is unchanged lines left out; its `count` is 0 between two separate
 * edits.
 */
export type DiffLine = PatchLine;

export type EditSummary = {
  lines: DiffLine[];
  added: number;
  removed: number;
  /** The diff is a whole-block replacement: one side was too big to align. */
  coarse: boolean;
};

/** Unchanged lines kept either side of a change. */
export const CONTEXT_RADIUS = 3;

/**
 * Where the alignment is abandoned. The table below is quadratic, so a pair of
 * thousand-line strings is a million cells built while the reader waits - and
 * an edit that large is read as "this file was rewritten" anyway.
 */
const MAX_LINES = 1200;

/** How many diffs are kept computed. Old sessions scroll away; new ones stream. */
const CACHE_MAX = 400;

/**
 * Text as lines. A trailing newline ends the last line rather than starting an
 * empty one, and empty text has no lines at all - without that a `Write` of an
 * empty file reports one added line that does not exist.
 */
export function splitLines(text: string): string[] {
  if (text === '') {
    return [];
  }
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines;
}

/**
 * Which lines changed, by longest common subsequence.
 *
 * Deletions come out before the additions that replace them, which is the
 * order every diff tool shows and the order the eye expects.
 */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = splitLines(before);
  const b = splitLines(after);

  if (a.length > MAX_LINES || b.length > MAX_LINES) {
    return [
      ...a.map((text): DiffLine => ({ kind: 'del', text })),
      ...b.map((text): DiffLine => ({ kind: 'add', text })),
    ];
  }

  const width = b.length + 1;
  const table = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i * width + j] =
        a[i] === b[j]
          ? table[(i + 1) * width + j + 1] + 1
          : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
    }
  }

  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      lines.push({ kind: 'ctx', text: a[i] });
      i++;
      j++;
    } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) {
      lines.push({ kind: 'del', text: a[i] });
      i++;
    } else {
      lines.push({ kind: 'add', text: b[j] });
      j++;
    }
  }
  while (i < a.length) {
    lines.push({ kind: 'del', text: a[i++] });
  }
  while (j < b.length) {
    lines.push({ kind: 'add', text: b[j++] });
  }
  return lines;
}

/**
 * Drop context far from any change. A one-line fix inside a hundred lines of
 * quoted surroundings is a change nobody can find; the gap says how much was
 * left out so the row is not silently lying about the size of the edit.
 */
export function collapseContext(lines: DiffLine[], radius = CONTEXT_RADIUS): DiffLine[] {
  const keep: boolean[] = new Array(lines.length).fill(false);
  lines.forEach((line, index) => {
    if (line.kind === 'ctx' || line.kind === 'gap') {
      return;
    }
    const from = Math.max(0, index - radius);
    const to = Math.min(lines.length - 1, index + radius);
    for (let k = from; k <= to; k++) {
      keep[k] = true;
    }
  });

  const out: DiffLine[] = [];
  let dropped = 0;
  lines.forEach((line, index) => {
    if (!keep[index]) {
      dropped++;
      return;
    }
    if (dropped > 0) {
      out.push({ kind: 'gap', count: dropped });
      dropped = 0;
    }
    out.push(line);
  });
  if (dropped > 0) {
    out.push({ kind: 'gap', count: dropped });
  }
  return out;
}

/** Every edit to one file, as one diff with the edits separated. */
export function summarizeEdits(edits: EditPair[]): EditSummary {
  const lines: DiffLine[] = [];
  let added = 0;
  let removed = 0;
  let coarse = false;

  edits.forEach((edit, index) => {
    if (index > 0) {
      // Nothing is known about what sits between two edits, so the gap carries
      // no count rather than claiming zero unchanged lines.
      lines.push({ kind: 'gap', count: 0 });
    }
    if (splitLines(edit.before).length > MAX_LINES || splitLines(edit.after).length > MAX_LINES) {
      coarse = true;
    }
    for (const line of collapseContext(diffLines(edit.before, edit.after))) {
      if (line.kind === 'add') {
        added++;
      } else if (line.kind === 'del') {
        removed++;
      }
      lines.push(line);
    }
  });

  return { lines, added, removed, coarse };
}

const cache = new LruCache<string, EditSummary>(CACHE_MAX);

/**
 * The same diff, computed once.
 *
 * Written when the transcript was folded from scratch on every arriving
 * message, which it is not any more. It still earns its place: a restored
 * history rebuilds whole, and any frame writing into a bucket re-walks every
 * row in it. The key is the tool call's own id and the text behind it never
 * changes, so a hit is always the right answer.
 */
export function summarizeEditsCached(key: string, edits: EditPair[]): EditSummary {
  const hit = cache.get(key);
  if (hit) {
    return hit;
  }
  const summary = summarizeEdits(edits);
  cache.set(key, summary);
  return summary;
}
