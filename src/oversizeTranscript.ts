/**
 * What is left out of a transcript too big to be handed over whole.
 *
 * Reading such a file line by line (`readTranscriptStream`) is half of it.
 * The other half is that the rows then have to fit: in the extension host's
 * heap, which every tab shares, and in the ONE string `postMessage` makes of
 * the history. Measured 2026-12-20 on a 2.4GB session: 2.8GB of heap, and a
 * history of 773MB, past the 512MB V8 allows a string.
 *
 * Almost all of that was two things. 513 `Write` calls held screenshots as
 * base64, 538MB of them; and the `toolUseResult` sidecars held 750MB, of which
 * only an overwriting `Write`'s patch has a reader (`writePatch.ts`). The
 * largest thing left after those is pictures inside tool results, which the
 * panel empties on arrival (`trimForMemory`).
 *
 * Only for a file past `WHOLE_FILE_LIMIT`: a cut `Write` counts fewer lines
 * than it wrote, which is worth it for a session that otherwise loses its
 * history and for no other.
 *
 * Nothing here imports `vscode` or the SDK.
 */

import { stat } from 'node:fs/promises';
import { writePatchFrom } from './writePatch';

/** Bytes: about the longest string V8 will make, and so the longest one-string read. */
export const WHOLE_FILE_LIMIT = 512 * 1024 * 1024;

/** Whether this transcript is past it. A file that cannot be read is not. */
export async function isOversize(file: string): Promise<boolean> {
  return stat(file).then(
    ({ size }) => size > WHOLE_FILE_LIMIT,
    () => false
  );
}

/** Characters of a written file kept, and of a patch. The panel would draw all of it, so this is a real cut. */
const WRITE_KEPT = 200_000;

type Block = { type?: unknown; name?: unknown; input?: { content?: unknown }; content?: unknown } | null;

/**
 * What `writePatchFrom` reads of a sidecar, without the old and new file
 * beside it. Nothing when there is no patch, or it is a huge one: a few long
 * lines pass that function's count of lines.
 */
function slimSidecar(sidecar: unknown): unknown {
  const patch = writePatchFrom(sidecar);
  if (!patch) {
    return undefined;
  }
  const size = patch.lines.reduce((sum, line) => sum + (line.kind === 'gap' ? 0 : line.text.length), 0);
  const { structuredPatch } = sidecar as { structuredPatch: unknown };
  return size > WRITE_KEPT ? undefined : { type: 'update', content: '', structuredPatch };
}

/** The row without the bodies above. Changed in place: it was parsed a moment ago for this. */
export function slimRow(entry: unknown): unknown {
  const row = entry as { toolUseResult?: unknown; message?: { content?: unknown }; hostContent?: unknown } | null;
  if (typeof row !== 'object' || row === null) {
    return entry;
  }
  if (row.toolUseResult !== undefined) {
    const slim = slimSidecar(row.toolUseResult);
    if (slim) {
      row.toolUseResult = slim;
    } else {
      delete row.toolUseResult;
    }
  }
  slimBlocks(row.message?.content);
  // Where a Code Mode call keeps its own content. The SDK's replay puts it in
  // place of the empty one in `message`: 129MB of pictures in a 700MB session
  // came back that way (measured 2026-12-21).
  slimBlocks(row.hostContent);
  return row;
}

function slimBlocks(content: unknown): void {
  for (const block of Array.isArray(content) ? (content as Block[]) : []) {
    const written = block?.type === 'tool_use' && block.name === 'Write' ? block.input?.content : undefined;
    if (block?.input && typeof written === 'string' && written.length > WRITE_KEPT) {
      const left = written.length - WRITE_KEPT;
      // Copied through a Buffer: V8's `slice` points into the whole string and
      // would keep all of it in memory.
      const kept = Buffer.from(written.slice(0, WRITE_KEPT)).toString();
      block.input.content = `${kept}\n[${left} more characters]`;
    }
    if (block?.type === 'tool_result' && Array.isArray(block.content)) {
      block.content = block.content.map((part: { type?: unknown } | null) =>
        part?.type === 'image' ? { type: 'text', text: '[image]' } : part
      );
    }
  }
}
