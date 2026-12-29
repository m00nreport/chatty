/**
 * The `error` tag a synthetic answer carries, put back on a reopened session.
 *
 * When a request fails, the CLI answers the turn itself - "Failed to
 * authenticate", a rate limit, an outage - with an assistant row whose body is
 * `model: '<synthetic>'` and whose tag says which failure it was. The live
 * stream carries the tag. `getSessionMessages` returns only `type`, `uuid`,
 * `message` and the two parent ids, so the replay has the text and not the
 * tag, and the panel cannot tell the row from a real reply. Measured
 * 2026-09-29 on the session the auth report was made in: the file row reads
 * `error: 'authentication_failed'`, the replayed one has no such field.
 *
 * Copied by uuid onto whatever row the replay kept, and nothing else changes.
 * Nothing here imports `vscode` or the SDK.
 */

import { uuidOf } from './apiErrorBranch';

/**
 * `messages` with each row's `error` restored from the file, or the same array
 * when the file has none - the ordinary case, since only a failed request
 * writes one.
 */
export function withErrorTags(messages: unknown[], entries: unknown[]): unknown[] {
  const tags = new Map<string, string>();
  for (const entry of entries) {
    const error = (entry as { error?: unknown } | undefined)?.error;
    const uuid = uuidOf(entry);
    if (uuid && typeof error === 'string') {
      tags.set(uuid, error);
    }
  }
  if (tags.size === 0) {
    return messages;
  }
  return messages.map((message) => {
    const error = tags.get(uuidOf(message) ?? '');
    return error === undefined || (message as { error?: unknown }).error !== undefined
      ? message
      : { ...(message as object), error };
  });
}
