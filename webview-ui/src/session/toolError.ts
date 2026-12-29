/**
 * Why a call failed, short enough to keep and to draw.
 *
 * A result's body is thrown away as it arrives (`trimForMemory`), which is
 * right for a file's contents and wrong for the one sentence that says an edit
 * was refused: the row stood there with a red dot over a diff that looks
 * applied, and nothing said it was not, or why. The CLI's own wording is
 * readable as it is - "File has not been read yet. Read it first before
 * writing to it." - and is drawn as text, never as markup.
 */

/** Past this it is a dump, and the first lines are what names the trouble. */
const LONGEST = 400;

export function toolError(content: unknown): string | undefined {
  const raw =
    typeof content === 'string'
      ? content
      : Array.isArray(content)
        ? content.map((part: { text?: unknown }) => (typeof part?.text === 'string' ? part.text : '')).join('\n')
        : '';
  // The CLI wraps its own refusals in a tag of its own.
  const said = raw.replace(/<\/?tool_use_error>/g, '').trim();
  if (!said) {
    return undefined;
  }
  return said.length > LONGEST ? `${said.slice(0, LONGEST)}...` : said;
}
