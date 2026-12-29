/**
 * Reading a `.jsonl` transcript that is being appended to WHILE it is read.
 *
 * One function because two modules had two answers and both defended
 * themselves in a comment. `parseTranscript` in `forkedSkill.ts` stopped at the
 * first line that would not parse, on the grounds that "anything after it would
 * be partial too"; `readFoldedSends` in `foldedSends.ts` skipped it and carried
 * on. Both read files written by the same CLI, so at most one of them was
 * right.
 *
 * **The stopping one was wrong, and the reason is a fact about the writer.**
 * Measured 2026-08-30 against Claude Code 2.1.251: on finding a transcript
 * whose last byte is not a newline it appends AFTER the torn bytes rather than
 * truncating them. Reproduced end to end: a real session truncated 60 bytes short and reopened with `claude --resume` left
 * line 17 unreadable and lines 18 to 26 all valid, three of them the
 * `attachment` rows `foldedSends.ts` exists to recover.
 *
 * So a tear that outlives the process that made it is PERMANENT, with every
 * line the session writes from then on sitting behind it. "Anything after it
 * would be partial too" is a true statement about the tail of a live write and
 * a false one about every tear that survived a crash.
 *
 * **What the stopping one was RIGHT about is the tail**, and that is kept here
 * as the whole of the diagnostic. A file caught mid-append ends mid-line, which
 * is the normal case rather than a fault, and the next read gets that line
 * whole. Damage is anything else, and the two are told apart by POSITION rather
 * than by the parse having failed: `split` hands that over for free, since text
 * ending in a newline puts an empty string last, so a failing line is the last
 * element only when the file stopped mid-line. A raw newline cannot appear
 * inside a JSON string, so a valid line is never split in two by accident and
 * the test is exact rather than a guess.
 *
 * `badLines` is the only thing worth telling a caller, which is why this
 * returns a shape rather than an array, and it has exactly one reader: the
 * fork watch reads entry 0 by position, so "a line is missing" is what stops it
 * writing a real fork off as an ordinary subagent. Nothing here changes what
 * the panel draws today: swept 2026-08-30 with `scripts/probe-torn-jsonl.mjs`,
 * 2020 transcripts and 764MB under `~/.claude/projects` hold not one unreadable
 * line, torn tail or otherwise. It changes what happens the first time
 * something dies mid-write.
 *
 * A leading BOM and a run of NUL bytes are deliberately NOT handled: none of
 * those 2020 files has either, so it would be behaviour with no evidence under
 * it.
 */

/** Every line of a transcript that could be read, and how much could not. */
export type TranscriptLines = {
  /** The lines that parsed, in file order. */
  entries: unknown[];
  /**
   * Lines that did not parse and were NOT the half-written tail.
   *
   * Nonzero means damage that will still be there on the next read, which is
   * what separates it from a file caught mid-append. A torn tail is
   * deliberately not counted: it is the normal case, and counting it would
   * report every fork on every tick.
   */
  badLines: number;
};

export function parseTranscriptLines(text: string): TranscriptLines {
  const lines = text.split('\n');
  const read: TranscriptLines = { entries: [], badLines: 0 };
  // The position test, and the whole of it. The last element is the only
  // one that can be a half-written line, because a file ending in a
  // newline puts an empty string there instead. Anything earlier failed
  // with a newline behind it, which means the writer finished it and it is
  // still not JSON.
  lines.forEach((line, index) => take(read, line, index < lines.length - 1));
  return read;
}

/**
 * The same reading of a file too big to be one string.
 *
 * V8 refuses a string past about 512MB, so `readFile(..., 'utf8')` threw on
 * the longest sessions and the caller got no rows at all: measured
 * 2026-12-20, a 667MB and a 2.4GB transcript both reopened with only what
 * came after their last compaction. Here only one line is ever a string.
 *
 * Split on the newline BYTE, before decoding: it never occurs inside a
 * multi-byte character, so a character cut by a chunk's edge is whole again
 * in its line. Not `readline`, which also breaks on U+2028, and
 * `JSON.stringify` writes that one unescaped.
 *
 * `shape` sees each row before the next is read, which is the one moment a
 * body nobody needs can be dropped without having been held with all the rest.
 */
export async function readTranscriptStream(
  chunks: AsyncIterable<Buffer>,
  shape?: (entry: unknown) => unknown
): Promise<TranscriptLines> {
  const read: TranscriptLines = { entries: [], badLines: 0 };
  let pending: Buffer[] = [];
  const line = (tail: Buffer): Buffer => {
    const whole = pending.length === 0 ? tail : Buffer.concat([...pending, tail]);
    pending = [];
    return whole;
  };
  for await (const chunk of chunks) {
    let from = 0;
    for (let at = chunk.indexOf(NEWLINE); at !== -1; at = chunk.indexOf(NEWLINE, from)) {
      take(read, line(chunk.subarray(from, at)), true, shape);
      from = at + 1;
    }
    if (from < chunk.length) {
      pending.push(chunk.subarray(from));
    }
  }
  take(read, line(Buffer.alloc(0)), false, shape);
  return read;
}

const NEWLINE = 0x0a;

/**
 * One line into `read`. `finished` says a newline followed it, so a failure is
 * damage. Decoded inside the `try`: a line too long to be a string costs that
 * line, not the file.
 */
function take(
  read: TranscriptLines,
  line: string | Buffer,
  finished: boolean,
  shape?: (entry: unknown) => unknown
): void {
  let entry: unknown;
  try {
    const text = line.toString();
    if (!text.trim()) {
      return;
    }
    entry = JSON.parse(text);
  } catch {
    if (finished) {
      read.badLines += 1;
    }
    return;
  }
  read.entries.push(shape ? shape(entry) : entry);
}
