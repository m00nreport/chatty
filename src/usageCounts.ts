/**
 * Reading a token count off the wire, once.
 *
 * `usableCount` was written out identically in `src/liveTokens.ts` and in
 * `webview-ui/src/session/usage.ts` - one per side of the postMessage
 * boundary - and the two together decide the figure on the bar: the webview
 * folds a `result` into the settled total, the host folds `stream_event`s into
 * the running one, and the panel adds them. The repo's own record already
 * carries what a disagreement between them costs. A version of this shipped
 * summing every usage field and reported 5.1M tokens for a turn whose own
 * tooltip read 6,418, because a cache read is a RE-read of the whole prefix
 * and grows with the square of the request count.
 *
 * So the guard belongs in one place, and it sits in `src/` because the webview
 * may import from here and the host may not import from the webview. Nothing
 * in this file may reach `vscode` or a node builtin.
 */

/**
 * A number the maths can use: real, finite and not negative.
 *
 * Anything else counts as nothing, which is right for a field that is absent
 * or malformed and wrong for one that was simply not sent - see `knownCount`.
 */
export function usableCount(value: unknown): number {
  return knownCount(value) ?? 0;
}

/**
 * The same test, able to say "not reported" apart from "reported as nothing".
 *
 * The distinction is not academic. The SDK types a stream delta's
 * `input_tokens` as `number | null`, and collapsing a null to 0 drops a whole
 * API call's input from the running figure - which the next frame then folds
 * permanently into the settled total, where nothing can correct it.
 */
export function knownCount(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/** How long a cache the API wrote will live. */
export type CacheTtl = '1h' | '5m';

/** When a conversation's cache was last touched, and how long it lives. */
export type LastRequest = { at: number; ttl?: CacheTtl };

/**
 * Whether an assistant message body is a reply the API sent, as opposed to
 * one the CLI wrote itself. Shared by the idle clock's two halves - read off
 * live frames in the webview, off a stored transcript in the host - because
 * a rule written twice had already drifted once (a `null` usage counted live
 * and not on reload).
 */
export function madeRequest(body: { usage?: unknown; model?: unknown } | undefined): boolean {
  return body?.usage !== undefined && body.usage !== null && body.model !== '<synthetic>';
}

/**
 * How long the cache a reply wrote will live, read off its `usage`. Nothing
 * for a reply that wrote none: one that only READ the cache says nothing
 * about how long it lives.
 */
export function cacheTtlOfUsage(usage: unknown): CacheTtl | undefined {
  const creation = (usage as { cache_creation?: Record<string, unknown> } | null | undefined)?.cache_creation;
  if (usableCount(creation?.ephemeral_1h_input_tokens) > 0) {
    return '1h';
  }
  return usableCount(creation?.ephemeral_5m_input_tokens) > 0 ? '5m' : undefined;
}
