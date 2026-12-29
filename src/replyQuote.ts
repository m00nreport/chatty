/**
 * A reply to part of what Claude said: select a fragment of an answer, press
 * Reply, and the message goes out with that fragment quoted ahead of it.
 *
 * The CLI has no notion of answering a particular message - the model only
 * ever reads text - so the quote travels IN the text, as a Markdown
 * blockquote. The model reads that without being told what it is, and so does
 * claude.ai when the session is open there. The bubble takes the same
 * blockquote back off to draw it as a strip, which is why it survives a
 * reload: the transcript holds exactly what was sent.
 *
 * In `src/` rather than beside the panel because the host reads sent text
 * too: a tab title names the question, and a Rewind label names the question
 * and then the passage it answers (`labelFor`).
 * Nothing here touches the DOM, so all of it is checkable in the unit suite.
 */
import { UNSEEN_CLASS } from './unseen';

/**
 * Where a quote is cut. A whole screen of reply quoted back costs the tokens
 * twice for nothing - the fragment is there to say WHICH part, and the model
 * still has the reply itself in its context.
 */
export const QUOTE_LIMIT = 1500;

/**
 * Every line break a selection can carry. Splitting on `\n` alone left a
 * lone `\r` or a U+2028 inside one `> ` line, and whatever came after it
 * read to the model as the user's own words rather than as the quote.
 */
const LINE_BREAK = /\r\n?|\n|\u000B|\u000C|\u0085|\u2028|\u2029/g;

/**
 * Characters nobody sees: the default-ignorables (zero-width spaces, bidi
 * controls, the BOM, soft hyphens, fillers, the tag characters - which the
 * model reads as ASCII - and the variation selectors, which can smuggle bytes
 * the same way), every other format character, and control characters. A
 * reply can carry them from a page Claude read, and quoted back they would
 * reach the model as words the user wrote without the user seeing them.
 *
 * KEPT: the line break and tab (`LINE_BREAK` has made every break a `\n`
 * by then), the two joiners and VS16. Persian and Indic words are spelled
 * with ZWNJ, emoji like 👩‍💻 are built with ZWJ and ❤️ needs VS16, and
 * none of them can carry readable text alone.
 *
 * Dropped from what is SENT; the reply is drawn as written.
 */
const INVISIBLE = new RegExp(`(?![\\n\\t\\u200C\\u200D\\uFE0F])[${UNSEEN_CLASS}]`, 'gu');

/**
 * Text without the characters nobody sees (`INVISIBLE`). Shared with the
 * radio's station names, which a community directory supplies and a VS Code
 * list then draws.
 */
export function withoutInvisible(text: string): string {
  return text.replace(INVISIBLE, '');
}

/** The selected text as a quote, or nothing when there is nothing to quote. */
export function clipQuote(selected: string): string | undefined {
  const text = selected
    .replace(LINE_BREAK, '\n')
    .replace(INVISIBLE, '')
    .trim()
    .replace(/\n{3,}/g, '\n\n');
  if (!text) {
    return undefined;
  }
  if (text.length <= QUOTE_LIMIT) {
    return text;
  }
  // Counted in UTF-16 units, so the cut can land inside an emoji; half of one
  // is a lone surrogate the API can refuse as invalid text.
  const end = /[\uD800-\uDBFF]/.test(text[QUOTE_LIMIT - 1]) ? QUOTE_LIMIT - 1 : QUOTE_LIMIT;
  return `${text.slice(0, end).trimEnd()}…`;
}

/**
 * The message with the quote ahead of it, as a blockquote and a blank line -
 * or the blockquote alone, when the quote is the whole message.
 */
export function withReply(quote: string | undefined, text: string): string {
  if (!quote) {
    return text;
  }
  const block = quote
    .split(LINE_BREAK)
    .map((line) => (line ? `> ${line}` : '>'))
    .join('\n');
  return text ? `${block}\n\n${text}` : block;
}

/**
 * The quote a message opens with, and the rest of it.
 *
 * Only the shapes `withReply` writes: a run of `>` lines, then either the
 * end of the message (a quote sent on its own, with `rest` empty) or ONE
 * blank line and the rest. A quote that runs straight on into prose was typed
 * that way by somebody and is left as typed.
 */
export function splitReply(text: string): { quote?: string; rest: string } {
  const lines = text.split('\n');
  let end = 0;
  // Only the two shapes `withReply` writes. A bare `startsWith('>')` took a
  // pasted `>>> import os` for a quote and drew it with one `>` gone.
  while (end < lines.length && (lines[end] === '>' || lines[end].startsWith('> '))) {
    end += 1;
  }
  if (end === 0 || (end < lines.length && lines[end] !== '')) {
    return { rest: text };
  }
  const after = lines.slice(end + 1).join('\n');
  const rest = after.trim() ? after : '';
  const quote = lines
    .slice(0, end)
    .map((line) => line.replace(/^> ?/, ''))
    .join('\n');
  return { quote, rest };
}

/**
 * Whether a quote goes out with this draft: always, an empty one included -
 * the quote is then the whole message, the way an attachment can be - except
 * with a slash command, which only works as the first thing in the message.
 */
export function replyApplies(draft: string): boolean {
  return !SLASH_COMMAND.test(draft.trim());
}

/**
 * The words a sent message is named by in a tab title: what was typed, or the
 * quote when the quote was sent on its own. (A Rewind label adds the passage
 * after the question - see `labelFor`.)
 */
export function replyTitle(text: string): string {
  const { quote, rest } = splitReply(text);
  return quote !== undefined && !rest.trim() ? quote : rest;
}

/**
 * `/name`, alone or before its arguments. Not every leading slash: a message
 * that opens with `/Users/me/app/a.ts` is a question about a file, and
 * taking it for a command sent it without its quote.
 */
const SLASH_COMMAND = /^\/[^\s/]+(\s|$)/;
