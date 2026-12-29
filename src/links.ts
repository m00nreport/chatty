/**
 * What the panel is willing to hand to the operating system.
 *
 * Everything clickable in the transcript was written by a model - a link in
 * prose, the URL behind a search result's chip - so this is untrusted text on
 * its way to `vscode.env.openExternal`, which is a general "open this with
 * whatever owns it" call rather than a browser. It will take a `vscode:` URI
 * back into this editor, a `file:` URI into whichever program claims the
 * extension, and on Windows any scheme an installed program registered.
 *
 * So the filter is a whitelist: a page on the web is the whole of what these
 * links are for. `mailto:` is excluded with the rest, not because it is
 * dangerous but because nothing in the panel offers one.
 *
 * The scheme is read by parsing rather than by matching text. `new URL`
 * tolerates whitespace and control characters inside the scheme - it reads
 * `java\nscript:` as `javascript:` - and a `startsWith('http')` check reads
 * the same string as neither.
 */
const OPENABLE = new Set(['http:', 'https:']);

/**
 * The link as it should be opened, or undefined when it should not be.
 *
 * The returned string is the parsed form rather than the input, so the host
 * opens exactly what was inspected and not a second reading of the original.
 */
export function externalUrl(raw: string): string | undefined {
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return undefined;
  }
  return OPENABLE.has(parsed.protocol) ? parsed.href : undefined;
}
