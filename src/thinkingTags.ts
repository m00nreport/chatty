/**
 * Two fields of a thinking row, put back on a reopened session.
 *
 * Claude's words to the user between calls come back as a `thinking` block,
 * and what tells one from reasoning is how long the block took to arrive and
 * which display the request asked for (`isProgressUpdate` in the webview's
 * `reducer/blocks.ts`). The live frame carries both; the file keeps them
 * under camelCase names, and `getSessionMessages` drops them. Without them a
 * reopened tab folded an answer away that the live one had shown.
 *
 * Copied by uuid onto whatever row the replay kept, like `errorTags.ts`.
 * Nothing here imports `vscode` or the SDK.
 */

import { uuidOf } from './apiErrorBranch';

type ThinkingTags = { thinking_duration_ms?: number; thinking_display?: string };

/**
 * One file row's tags, under the names the live frame uses; empty for a row
 * with none. Exported for the readers that build frames from an agent's own
 * file, whose rows never pass `withThinkingTags`.
 */
export function thinkingTagsOf(entry: unknown): ThinkingTags {
  const { thinkingDurationMs, thinkingDisplay } = (entry ?? {}) as { thinkingDurationMs?: unknown; thinkingDisplay?: unknown };
  return {
    ...(typeof thinkingDurationMs === 'number' ? { thinking_duration_ms: thinkingDurationMs } : {}),
    ...(typeof thinkingDisplay === 'string' ? { thinking_display: thinkingDisplay } : {}),
  };
}

/** `messages` with the tags restored, or the same array when the file has none. */
export function withThinkingTags(messages: unknown[], entries: unknown[]): unknown[] {
  const tags = new Map<string, ThinkingTags>();
  for (const entry of entries) {
    const found = thinkingTagsOf(entry);
    const uuid = uuidOf(entry);
    if (uuid && Object.keys(found).length > 0) {
      tags.set(uuid, found);
    }
  }
  if (tags.size === 0) {
    return messages;
  }
  return messages.map((message) => {
    const found = tags.get(uuidOf(message) ?? '');
    return found ? { ...(message as object), ...found } : message;
  });
}
