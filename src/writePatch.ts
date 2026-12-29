/**
 * What a `Write` over an existing file actually changed.
 *
 * A `Write` call carries the whole new content and nothing about the old, so
 * the row for it is drawn as a file written whole: `+3689` for a three-line
 * change, and a note that the previous version is not in the transcript. But
 * the previous version did not have to be: the CLI's RESULT for that call
 * says what changed. Beside the `tool_result` block sits a sidecar - the
 * message's `tool_use_result` live, the row's `toolUseResult` in a stored
 * transcript - with `type: 'update'` and a `structuredPatch` of hunks.
 *
 * Counted 2026-11-21 over this project's transcripts: 231 Write results, 135
 * of them an `update`, every one with a non-empty patch. Nothing read it.
 *
 * Shared by the two halves: the webview distils it from a live frame before
 * the trim throws the sidecar away, and the host distils it from the stored
 * rows on reopen, because `getSessionMessages` returns no sidecar at all.
 * Nothing here imports `vscode`, the SDK or the webview.
 */

/** One line of the diff, in the shape the edit rows already draw. */
export type PatchLine =
  | { kind: 'add' | 'del' | 'ctx'; text: string }
  /** Unchanged lines between two hunks. */
  | { kind: 'gap'; count: number };

export type WritePatch = {
  lines: PatchLine[];
  added: number;
  removed: number;
  /** The first and last line of the NEW file that the change touched. */
  from: number;
  to: number;
};

/**
 * Where the distilled patch lives on a message. Ours, named as ours, for the
 * reason `companion_web` is: the SDK's own field is thrown away.
 */
export const PATCH_KEY = 'companion_patch';

/**
 * Past this many diff lines the row stays "written whole". A patch that long
 * is a rewrite in all but name, and it would be kept for the life of the
 * session. The same size `diff.ts` stops aligning two texts at.
 */
const MAX_PATCH_LINES = 1200;

type Hunk = { oldStart?: unknown; oldLines?: unknown; newStart?: unknown; lines?: unknown };

/**
 * The patch a Write result reports, or nothing when this is not one.
 *
 * Recognised by shape, since the sidecar is undeclared: an `update` that
 * carries the content it wrote. An `Edit`'s result has a patch too and is
 * left alone - its row already has both sides from the call - and so is a
 * `create`, where every line really is new.
 */
export function writePatchFrom(sidecar: unknown): WritePatch | undefined {
  if (typeof sidecar !== 'object' || sidecar === null) {
    return undefined;
  }
  const result = sidecar as { type?: unknown; content?: unknown; oldString?: unknown; structuredPatch?: unknown };
  if (
    result.type !== 'update' ||
    typeof result.content !== 'string' ||
    result.oldString !== undefined ||
    !Array.isArray(result.structuredPatch)
  ) {
    return undefined;
  }
  const lines: PatchLine[] = [];
  let added = 0;
  let removed = 0;
  let from = Number.POSITIVE_INFINITY;
  let to = 0;
  let afterLast: number | undefined;
  for (const hunk of result.structuredPatch as Hunk[]) {
    const { oldStart, oldLines, newStart } = hunk ?? {};
    if (
      typeof oldStart !== 'number' ||
      typeof oldLines !== 'number' ||
      typeof newStart !== 'number' ||
      !Array.isArray(hunk.lines)
    ) {
      return undefined;
    }
    if (afterLast !== undefined && oldStart > afterLast) {
      lines.push({ kind: 'gap', count: oldStart - afterLast });
    }
    afterLast = oldStart + oldLines;
    let at = newStart;
    for (const raw of hunk.lines as unknown[]) {
      if (typeof raw !== 'string') {
        return undefined;
      }
      const text = raw.slice(1);
      if (raw.startsWith('+')) {
        lines.push({ kind: 'add', text });
        added += 1;
        from = Math.min(from, at);
        to = Math.max(to, at);
        at += 1;
      } else if (raw.startsWith('-')) {
        lines.push({ kind: 'del', text });
        removed += 1;
        // A deletion has no line of its own in the new file; it sits where
        // the next one is.
        from = Math.min(from, Math.max(1, at));
        to = Math.max(to, Math.max(1, at));
      } else if (raw.startsWith(' ')) {
        lines.push({ kind: 'ctx', text });
        at += 1;
      }
      // Anything else is the "\\ No newline at end of file" marker.
      if (lines.length > MAX_PATCH_LINES) {
        return undefined;
      }
    }
  }
  if (added === 0 && removed === 0) {
    return undefined;
  }
  return { lines, added, removed, from, to };
}

/**
 * The replay with each overwriting Write's patch put back on its result row.
 *
 * `getSessionMessages` returns the `tool_result` and not the sidecar beside
 * it, so a reopened session drew every such Write as a whole new file again.
 * `entries` is the same read of the transcript the other restorers use, and
 * a result row keeps its `uuid` through the replay, so the two are matched
 * by it. The same array comes back when there is nothing to add.
 */
export function withWritePatches(messages: unknown[], entries: readonly unknown[]): unknown[] {
  const patches = new Map<string, WritePatch>();
  for (const entry of entries) {
    const row = entry as { type?: unknown; uuid?: unknown; toolUseResult?: unknown } | null;
    if (!row || row.type !== 'user' || typeof row.uuid !== 'string' || row.toolUseResult === undefined) {
      continue;
    }
    const patch = writePatchFrom(row.toolUseResult);
    if (patch) {
      patches.set(row.uuid, patch);
    }
  }
  if (patches.size === 0) {
    return messages;
  }
  return messages.map((message) => {
    const uuid = (message as { uuid?: unknown } | null)?.uuid;
    const patch = typeof uuid === 'string' ? patches.get(uuid) : undefined;
    return patch ? { ...(message as object), [PATCH_KEY]: patch } : message;
  });
}
