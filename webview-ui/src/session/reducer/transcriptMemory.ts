/**
 * What is kept of a message once it is only history, and the one thing read
 * back out of what was thrown away.
 *
 * Its own file because the trim runs at a different moment from everything
 * else here: before the fold, on each message as it arrives, deciding what the
 * session will still be holding an hour later. `webFrom` is beside it and not
 * beside its caller because it is the other half of the same decision - what
 * the trim distilled is only readable through the key the trim wrote.
 */

import { PATCH_KEY, writePatchFrom } from '../../../../src/writePatch';
import type { WritePatch } from '../../../../src/writePatch';
import { toolError } from '../toolError';
import { webResultFrom } from '../webResult';
import type { WebResult } from '../webResult';
import type { RawMessage } from '../types';
import type { Block } from './blocks';

/**
 * Where the panel's own distillation of a tool result lives.
 *
 * Not an SDK field. `trimForMemory` throws the tool's output away, so anything
 * the transcript wants out of it has to be taken BEFORE that and put somewhere
 * the reducer can find it - and a key of ours, named as ours, is better than
 * writing a smaller object back over the SDK's own and leaving the next reader
 * to wonder which one they have.
 */
export const WEB_KEY = 'companion_web';

/** On the BLOCK, not the message: one message can carry several results. */
const ERROR_KEY = 'companion_error';

/** Why this result failed, from either side of the trim. */
export function errorFrom(block: Block): string | undefined {
  const kept = block[ERROR_KEY];
  return typeof kept === 'string' ? kept : toolError(block.content);
}

/**
 * Strip what the transcript will never draw.
 *
 * A tool_result carries the tool's entire output - file contents, command
 * output - and almost none of it is ever read, so keeping the body would grow
 * a session's memory by megabytes for nothing. The full record still goes to
 * the session log on disk.
 *
 * **Two bodies, not one, and the second one hid here for months.** Beside the
 * block sits `tool_use_result`, a sidecar on the MESSAGE carrying the tool's
 * structured output - undocumented in the block typings and read by nothing
 * here until 2026-08-25. Emptying `block.content` and leaving it was half a
 * saving: measured by `scripts/probe-websearch.mjs`, one `Read` of a 625-line
 * file threw away 27,057 characters and kept 24,208 of the same file.
 *
 * So the sidecar goes too - but it is read on its way out, because it is the
 * only place the sources of a web search exist in structured form. See
 * `webResult.ts` for what is taken and why it is recognised by shape.
 */
export function trimForMemory(message: RawMessage): RawMessage {
  const content = message.message?.content;
  if (message.type !== 'user' || !Array.isArray(content)) {
    return message;
  }
  const web = webResultFrom(message.tool_use_result);
  // The other thing worth taking on the way out: what a `Write` over an
  // existing file changed. See `writePatch.ts`. Both spellings, because a
  // subagent's rows reach a reopened session RAW off its own transcript,
  // where the sidecar is `toolUseResult`.
  const patch = writePatchFrom(message.tool_use_result ?? message.toolUseResult);
  const trimmed: RawMessage = {
    ...message,
    message: {
      ...message.message,
      content: content.map((block: Block) =>
        block?.type === 'tool_result'
          ? { ...block, content: undefined, ...(block.is_error === true ? { [ERROR_KEY]: toolError(block.content) } : {}) }
          : block
      ),
    },
  };
  // Deleted rather than set to undefined: this object is kept for the life of
  // the session, and `undefined` still costs a key on every tool result.
  delete trimmed.tool_use_result;
  delete trimmed.toolUseResult;
  if (web) {
    trimmed[WEB_KEY] = web;
  }
  if (patch) {
    trimmed[PATCH_KEY] = patch;
  }
  return trimmed;
}

/**
 * What the `Write` this message reports changed, from either side of the
 * trim: the distilled form a live message carries after it, and the same key
 * the host puts on a replayed row, since the replay has no sidecar to distil.
 */
export function patchFrom(message: RawMessage): WritePatch | undefined {
  const distilled = message[PATCH_KEY];
  if (distilled && typeof distilled === 'object') {
    return distilled as WritePatch;
  }
  return writePatchFrom(message.tool_use_result ?? message.toolUseResult);
}

/**
 * The web call this message reports, from either side of the trim.
 *
 * A live message has been through `trimForMemory` and carries the distilled
 * form; a message replayed from a stored session has not been trimmed at all
 * and would carry the raw sidecar - if it had one, which today it does not:
 * `getSessionMessages` returns no `tool_use_result`, so a resumed transcript
 * shows the tool rows without their sources, the same way it comes back
 * without its cost. Reading both costs one `??` and means the reducer does not
 * care which path a message arrived by.
 */
export function webFrom(message: RawMessage): WebResult | undefined {
  const distilled = message[WEB_KEY];
  if (distilled && typeof distilled === 'object') {
    return distilled as WebResult;
  }
  return webResultFrom(message.tool_use_result);
}
