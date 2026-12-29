/**
 * Characters that draw nothing or turn the text around: Unicode's own lists,
 * the two line separators, and the blank Braille cell. The one list, for the
 * two that handle them: `replyQuote.ts` drops them from what is sent, and
 * `withUnseenShown` below writes them out on a card.
 */
export const UNSEEN_CLASS = '\\p{Cc}\\p{Cf}\\p{Default_Ignorable_Code_Point}\\u2028\\u2029\\u2800';

const UNSEEN = new RegExp(`(?![\\t\\n])[${UNSEEN_CLASS}]`, 'gu');

const ZWNJ = '\u200C';
const ZWJ = '\u200D';
const VS16 = '\uFE0F';

/** What an emoji's own joiner or variation selector can stand behind. */
const EMOJI = /[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F]$/u;
/** A digit about to become a keycap. */
const KEYCAP = /[0-9#*]$/;
/** Scripts whose words are spelled with the joiners. */
const JOINING =
  '[\\p{Script=Arabic}\\p{Script=Syriac}\\p{Script=Mongolian}\\p{Script=Devanagari}\\p{Script=Bengali}\\p{Script=Gurmukhi}\\p{Script=Gujarati}\\p{Script=Oriya}\\p{Script=Tamil}\\p{Script=Telugu}\\p{Script=Kannada}\\p{Script=Malayalam}\\p{Script=Sinhala}\\p{Script=Khmer}\\p{Script=Myanmar}]';
const JOINED_BEFORE = new RegExp(`${JOINING}$`, 'u');
const JOINED_AFTER = new RegExp(`^${JOINING}`, 'u');

/** Whether a joiner or a variation selector is doing its ordinary work here: spelling a word or an emoji. */
function atWork(char: string, before: string, after: string): boolean {
  if (char === VS16) {
    return EMOJI.test(before) || (KEYCAP.test(before) && after.startsWith('\u20E3'));
  }
  if (char === ZWJ && EMOJI.test(before)) {
    return true;
  }
  return (char === ZWJ || char === ZWNJ) && JOINED_BEFORE.test(before) && JOINED_AFTER.test(after);
}

/**
 * Text with every character that draws nothing written out as `<U+202E>`, for
 * a command somebody is about to approve. Taken out, the card would show a
 * command other than the one that runs; left in, a U+202E draws the part that
 * runs as if it sat inside a comment. A line break and a tab are seen, and a
 * joiner inside a Persian word or an emoji is how that word or emoji is spelled.
 */
export function withUnseenShown(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(UNSEEN, (char, at: number, whole: string) =>
    // Two units each way: enough for one character outside the basic plane.
    atWork(char, whole.slice(Math.max(0, at - 2), at), whole.slice(at + char.length, at + char.length + 2))
      ? char
      : `<U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}>`
  );
}
