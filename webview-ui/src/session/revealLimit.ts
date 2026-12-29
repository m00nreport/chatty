/**
 * How much of a reply still being written is safe to draw.
 *
 * The reply is drawn as Markdown while it streams, so a construct that is
 * half written draws as something else until its last mark lands: `**the an`
 * shows its asterisks, `[the docs` shows a bracket, a fence opened as
 * "```ty" names a language that is about to change, a table's header is a
 * line of pipes until the row under it arrives. Then the mark lands and the
 * line redraws - the asterisks vanish, the words shift left, the paragraph
 * becomes a table. Seen in the preview on 2026-11-28 as the jerk left once
 * the text faded in, and taken on at the owner's word.
 *
 * So the pacer (`streamBuffer.ts`) reveals up to this point and no further,
 * and what is held comes out the moment it is complete - or, if the reply
 * ends first, fades in with the finished reply (`handoffFade`). It is a
 * limit on WHEN text appears, never on what: the finished reply is parsed
 * whole and carries every mark.
 *
 * Held back, each only where it is unambiguous and short:
 * - a word not yet followed by a space, up to 18 characters back -
 *   text arrives a word at a time and a word never redraws itself longer;
 * - an emphasis, strikethrough or code span opened on the last line and not
 *   closed, or a `[link` whose `](url)` is not finished, if it began within
 *   100 characters - a stray `*` in prose must not hold a paragraph;
 * - a code fence's opening line until it ends, so the language is whole;
 * - a table's first line until the row of dashes under it confirms it, and
 *   a table row until it ends;
 * - a last line of nothing but marks - a list bullet, a heading's `#`, a
 *   quote's `>`, a fence or an underline being drawn. A closing fence arriving
 *   a backtick at a time drew one more line of code until the third, and the
 *   block grew and shrank by a line (2026-11-11, `probe-bash-jump.mjs`); a
 *   lone "-" under a line underlines it into a heading.
 *
 * Inside a code block nothing is held but that closing fence: code is drawn
 * as it comes, a character at a time, as it always was.
 *
 * `test/revealLimit.test.ts` holds every case, and that over every prefix of
 * a corpus the limit only moves forward - the pacer cannot take back text it
 * has already shown.
 */

/**
 * How far back a partial word is held. Past this it is a URL or a path, and is
 * shown as it grows. 99.2% of the words in 123,000 of Claude's own, English
 * and Russian, are this long or shorter (2026-12-28).
 */
const WORD = 18;

/**
 * How far back an unclosed span is held. Past this it was a stray mark, and
 * the text goes on. Measured over the same replies: 99% of bold runs are
 * within 72 characters and of code spans within 54, and nine links in ten
 * within 103.
 */
const SPAN = 100;

/** A code fence, opening or closing: its indent, its marks, and what follows them. */
const FENCE = /^([ \t]*)(`{3,}|~{3,})(.*)$/;

/** A line made only of marks: a fence or an underline being drawn. */
const MARKS = /^[ \t]*(?:`+|~+|-+|=+)[ \t]*$/;

/** A line made only of container markers - a bullet, a number, a heading's #, a quote's > - with no words yet. */
// `#+(?!#)`, not `#{1,6}`: inside the repeated group, `#{1,6}` let a run of
// n hashes split in ~2^n ways, and a line of 40 hashes and a word (a banner
// in a code block) took hours to fail - on every pacer tick of the live reply.
// Measured 2026-11-28: 2, 7, 27ms at 18, 20, 22 hashes. Same lines match.
const MARKERS_ONLY = /^[ \t]*(?:(?:>|[-*+]|\d{1,9}[.)]|#+(?!#))[ \t]*)+$/;

/** A table line. */
const TABLE_LINE = /^ {0,3}\|/;

/**
 * A table's delimiter row: `|---|:---:|`. Read with its trailing blanks cut
 * off (`isDelimiter`), and with no two `[ \t]*` side by side: they split a
 * run of n spaces n^2 ways, 268ms for 20,000 on every pacer tick (measured
 * 2026-11-28) - the class `MARKERS_ONLY` above was fixed for.
 */
const DELIMITER = /^ {0,3}\|?[ \t]*:?-+:?(?:[ \t]*\|[ \t]*:?-+:?)*[ \t]*\|?$/;

function isDelimiter(line: string): boolean {
  return DELIMITER.test(line.trimEnd());
}

const WORDISH = /[\p{L}\p{N}]/u;

type Scan = {
  /** The text split into lines; the last is the one being written ('' when the text ends with a newline). */
  lines: string[];
  /** Where each line starts. */
  starts: number[];
  /** Whether the line being written is inside a code fence. */
  inFence: boolean;
};

function scan(text: string): Scan {
  const lines = text.split('\n');
  const starts: number[] = [];
  let fence: { mark: string; length: number } | undefined;
  let offset = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    starts.push(offset);
    offset += line.length + 1;
    if (index === lines.length - 1) {
      break;
    }
    const marks = FENCE.exec(line);
    if (fence) {
      if (marks && marks[2]![0] === fence.mark && marks[2]!.length >= fence.length && marks[3]!.trim() === '') {
        fence = undefined;
      }
    } else if (marks && !(marks[2]![0] === '`' && marks[3]!.includes('`'))) {
      fence = { mark: marks[2]![0]!, length: marks[2]!.length };
    }
  }
  return { lines, starts, inFence: fence !== undefined };
}

function runOf(text: string, at: number): number {
  let end = at;
  while (text[end] === text[at]) {
    end += 1;
  }
  return end - at;
}

/** Where an unfinished inline span on the line starting at `from` begins, or the text's length. */
function spanHold(text: string, from: number): number {
  const end = text.length;
  let hold = end;
  const opened = new Map<string, number>();
  const brackets: number[] = [];
  let code: { length: number; at: number } | undefined;
  let at = from;
  while (at < end) {
    const char = text[at]!;
    if (char === '\\') {
      at += 2;
      continue;
    }
    if (char === '`') {
      const run = runOf(text, at);
      if (!code) {
        code = { length: run, at };
      } else if (run === code.length) {
        code = undefined;
      }
      at += run;
      continue;
    }
    if (code) {
      at += 1;
      continue;
    }
    if (char === '*' || char === '_' || char === '~') {
      const run = runOf(text, at);
      const before = at > from ? text[at - 1]! : ' ';
      const after = text[at + run];
      if (after === undefined) {
        // At the very end, it may open or close: nothing to read it by yet.
        hold = Math.min(hold, at);
      } else if (!(char === '~' && run < 2) && !(char === '_' && WORDISH.test(before) && WORDISH.test(after))) {
        // A single ~ is "about" in prose far more often than it is a strike,
        // and an underscore inside a word is part of the word.
        const key = run >= 2 ? char + char : char;
        if (opened.has(key) && !/\s/.test(before)) {
          opened.delete(key);
        } else if (!/\s/.test(after) && !opened.has(key)) {
          opened.set(key, at);
        }
      }
      at += run;
      continue;
    }
    if (char === '[') {
      brackets.push(text[at - 1] === '!' && at > from ? at - 1 : at);
      at += 1;
      continue;
    }
    if (char === ']' && brackets.length > 0) {
      const open = brackets.pop()!;
      const after = text[at + 1];
      if (after === undefined) {
        hold = Math.min(hold, open);
      } else if (after === '(') {
        const close = text.indexOf(')', at + 2);
        if (close === -1) {
          hold = Math.min(hold, open);
          break;
        }
        at = close + 1;
        continue;
      }
    }
    at += 1;
  }
  const unfinished = [...opened.values(), ...brackets, ...(code ? [code.at] : [])];
  for (const start of unfinished) {
    if (end - start <= SPAN) {
      hold = Math.min(hold, start);
    }
  }
  return hold;
}

/** Where the word being written begins, or the text's length when it is finished or too long to be a word. */
function wordHold(text: string): number {
  if (text === '' || /\s/.test(text[text.length - 1]!)) {
    return text.length;
  }
  for (let at = text.length - 1; at >= Math.max(0, text.length - WORD - 1); at -= 1) {
    if (/\s/.test(text[at]!)) {
      return at + 1;
    }
  }
  return text.length <= WORD ? 0 : text.length;
}

/** Where an unconfirmed table, or the table row being written, begins. */
function tableHold(text: string, { lines, starts }: Scan): number {
  const complete = text.endsWith('\n');
  const last = complete ? lines.length - 2 : lines.length - 1;
  let first = last;
  while (first >= 0 && TABLE_LINE.test(lines[first]!)) {
    first -= 1;
  }
  first += 1;
  if (first > last) {
    return text.length;
  }
  const finished = last - first + (complete ? 1 : 0);
  if (finished >= 2) {
    // Two whole lines: a table if the second is its dashes, prose otherwise.
    // Either way only a row still being written is held.
    return isDelimiter(lines[first + 1]!) && !complete ? starts[last]! : text.length;
  }
  return starts[first]!;
}

/**
 * The length of `text` the pacer may reveal, and a safe place to stop: the
 * text up to it is held back nowhere when read on its own.
 *
 * The rules are each applied to the whole text, so one can cut inside what
 * another let through - "**the answer**, arr" holds the half word, and the
 * cut lands inside the bold the closer had finished. Taken again on the cut
 * until nothing moves, it lands before the bold instead.
 */
export function revealLimit(text: string): number {
  let limit = holdOnce(text);
  for (;;) {
    const again = holdOnce(text.slice(0, limit));
    if (again >= limit) {
      return limit;
    }
    limit = again;
  }
}

function holdOnce(text: string): number {
  const parsed = scan(text);
  const lastStart = parsed.starts[parsed.starts.length - 1]!;
  const lastLine = parsed.lines[parsed.lines.length - 1]!;
  let limit = text.length;
  if (!parsed.inFence) {
    limit = Math.min(limit, wordHold(text), spanHold(text, lastStart), tableHold(text, parsed));
    // A fence's opening line, until it ends and the language is whole.
    if (FENCE.test(lastLine)) {
      limit = Math.min(limit, lastStart);
    }
  }
  // Wherever the cut fell, it must not end on a line of nothing but marks.
  const cut = text.slice(0, limit);
  const lineStart = cut.lastIndexOf('\n') + 1;
  const tail = cut.slice(lineStart);
  if (MARKS.test(tail) || MARKERS_ONLY.test(tail)) {
    limit = lineStart;
  }
  return limit;
}
