/**
 * Which words of a dictated draft have just been heard, so that they can fade
 * in the way thinking does (`session/fade.ts`).
 *
 * A transcript is the whole of a run said again, with corrections: a word that
 * was there a moment ago comes back capitalised, or with a comma, or one place
 * further along. Those are not news, and a line that blinked on every one of
 * them would be harder to read than one that appeared. So each word keeps the
 * time it was first heard at, found again in the next transcript by its
 * letters, and only a word that was not there gets the new time.
 */

/** From `from` up to the next word, first heard at `since` (`performance.now()`). */
export type HeardWord = { readonly from: number; readonly letters: string; readonly since: number };
export type HeardDraft = { readonly text: string; readonly words: readonly HeardWord[] };

/** Where the two drafts differ, as many words by as many as are worth comparing. */
const MOST_PAIRS = 250_000;

/** By word in every language, the ones written without spaces included. */
const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });

/** The words from `start` on, each heard at `since`. */
function wordsFrom(text: string, start: number, since: number): HeardWord[] {
  return [...segmenter.segment(text.slice(start))]
    .filter((segment) => segment.isWordLike)
    .map((segment) => ({ from: start + segment.index, letters: segment.segment.toLowerCase(), since }));
}

/** A draft nobody has just said: typed, or there before the microphone went on. */
export function settledDraft(text: string): HeardDraft {
  return { text, words: wordsFrom(text, 0, -Infinity) };
}

/** `text` as the microphone has it now, after `before`. */
export function hearDraft(before: HeardDraft, text: string, now: number): HeardDraft {
  // Everything up to where the two part is the same words at the same times.
  // Only what follows is taken apart, so a page pasted in front costs nothing.
  let same = 0;
  while (same < text.length && text[same] === before.text[same]) {
    same += 1;
  }
  let kept = 0;
  while (kept + 1 < before.words.length && before.words[kept + 1]!.from <= same) {
    kept += 1;
  }
  const start = kept === 0 ? 0 : before.words[kept]!.from;
  const old = before.words.slice(kept);
  return { text, words: [...before.words.slice(0, kept), ...keepTimes(old, wordsFrom(text, start, now))] };
}

/** `words` with the time of the old one wherever the two lists run the same, by their longest common run. */
function keepTimes(old: readonly HeardWord[], words: readonly HeardWord[]): HeardWord[] {
  if (old.length * words.length > MOST_PAIRS) {
    return words.map((word) => ({ ...word, since: -Infinity }));
  }
  // `common[i][j]`: how many words the lists from `i` and from `j` on have in common.
  const common = Array.from({ length: old.length + 1 }, () => new Uint32Array(words.length + 1));
  for (let i = old.length - 1; i >= 0; i -= 1) {
    for (let j = words.length - 1; j >= 0; j -= 1) {
      common[i]![j] =
        old[i]!.letters === words[j]!.letters ? common[i + 1]![j + 1]! + 1 : Math.max(common[i + 1]![j]!, common[i]![j + 1]!);
    }
  }
  let i = 0;
  return words.map((word, j) => {
    while (i < old.length && old[i]!.letters !== word.letters && common[i + 1]![j]! === common[i]![j]!) {
      i += 1;
    }
    if (i < old.length && old[i]!.letters === word.letters) {
      i += 1;
      return { ...word, since: old[i - 1]!.since };
    }
    return word;
  });
}

/** A stretch of a draft: words heard together at `since`, or text that has nothing to fade. */
export type DraftPiece = { readonly from: number; readonly text: string; readonly since?: number };

/**
 * The draft in as few pieces as its fade allows. Few, because text cut into
 * elements is laid out a fraction of a pixel away from the same text whole,
 * and the whole one is what the input shows a moment later: word by word the
 * line shimmered as the two changed places (measured 2026-12-28).
 */
export function draftPieces({ text, words }: HeardDraft, now: number, fadeMs: number): DraftPiece[] {
  const cuts: { from: number; since?: number }[] = [{ from: 0 }];
  for (const { from, since } of words) {
    const fresh = now - since < fadeMs ? since : undefined;
    if (cuts[cuts.length - 1]!.since !== fresh) {
      cuts.push(fresh === undefined ? { from } : { from, since: fresh });
    }
  }
  return cuts
    .map((cut, index) => ({ ...cut, text: text.slice(cut.from, cuts[index + 1]?.from ?? text.length) }))
    .filter((piece) => piece.text !== '');
}
