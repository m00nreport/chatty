import { constants } from 'node:buffer';
import { describe, it, expect } from 'vitest';
import { parseTranscriptLines, readTranscriptStream } from '../src/transcriptLines';

const META = { type: 'user', isMeta: true, message: { role: 'user', content: 'the skill' } };
const SAY = (text: string) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } });

const line = (entry: unknown) => `${JSON.stringify(entry)}\n`;

describe('parseTranscriptLines', () => {
  it('reads whole lines and ignores blank ones', () => {
    const text = `${line(META)}\n${line(SAY('one'))}`;
    expect(parseTranscriptLines(text).entries).toHaveLength(2);
  });

  it('is empty rather than throwing on nothing at all', () => {
    expect(parseTranscriptLines('')).toEqual({ entries: [], badLines: 0 });
  });

  it('keeps what is complete when the file is caught mid-write', () => {
    // The normal case, not an error: the whole point is reading a file the CLI
    // is still appending to.
    const half = JSON.stringify(SAY('two')).slice(0, 40);
    const text = `${line(META)}${line(SAY('one'))}${half}`;
    expect(parseTranscriptLines(text).entries).toHaveLength(2);
  });

  it('does not call a half-written last line damage, because that is the normal case', () => {
    // What separates this from the test below is one byte, the trailing
    // newline, and it is the whole of the position test.
    const half = JSON.stringify(SAY('two')).slice(0, 40);
    expect(parseTranscriptLines(`${line(META)}${half}`).badLines).toBe(0);
  });

  it('does call a line that failed with a newline behind it damage', () => {
    // The writer finished this line and it is still not JSON, so the next read
    // will find it exactly as broken. Both shapes: with more file after it, and
    // as the last complete line.
    expect(parseTranscriptLines(`${line(META)}not json\n${line(SAY('one'))}`).badLines).toBe(1);
    expect(parseTranscriptLines(`${line(META)}not json\n`).badLines).toBe(1);
  });

  it('keeps every line after a damaged one, which is what a crash leaves behind', () => {
    // The case the two old policies disagreed about, and the one the CLI
    // actually produces: it appends after a torn tail rather than truncating
    // it, so a process killed mid-write leaves a permanent bad line with the
    // whole of the resumed session behind it. Stopping there would have
    // returned one entry.
    const text = `${line(META)}{"type":"assis\n${line(SAY('one'))}${line(SAY('two'))}`;
    const { entries, badLines } = parseTranscriptLines(text);
    expect(entries).toHaveLength(3);
    expect(badLines).toBe(1);
  });
});

describe('readTranscriptStream', () => {
  /** The text in chunks of `size` bytes, so lines and characters are cut anywhere. */
  async function* inChunks(text: string, size: number): AsyncGenerator<Buffer> {
    const bytes = Buffer.from(text, 'utf8');
    for (let at = 0; at < bytes.length; at += size) {
      yield bytes.subarray(at, at + size);
    }
  }

  it('reads what the one-string reader reads, wherever the chunks fall', async () => {
    // U+2028 is written unescaped by JSON.stringify and is not a line end.
    const text =
      line(META) + '\n' + line(SAY('naïve 日本 🎧 a\u2028b')) + '{"type":"assis\n' + line(SAY('two')) + '{"type":"us';
    const whole = parseTranscriptLines(text);
    expect(whole.entries).toHaveLength(3);
    expect(whole.badLines).toBe(1);
    for (const size of [1, 2, 3, 7, 64, 10_000]) {
      expect(await readTranscriptStream(inChunks(text, size))).toEqual(whole);
    }
  });

  it('keeps a last line that has no newline yet and is whole', async () => {
    const { entries } = await readTranscriptStream(inChunks(JSON.stringify(META), 5));
    expect(entries).toEqual([META]);
  });

  it('loses only the line that is too long to be a string', async () => {
    async function* chunks(): AsyncGenerator<Buffer> {
      yield Buffer.from(line(META));
      const long = Buffer.alloc(constants.MAX_STRING_LENGTH + 2);
      long[long.length - 1] = 0x0a;
      yield long;
      yield Buffer.from(line(SAY('one')));
    }
    expect(await readTranscriptStream(chunks())).toEqual({ entries: [META, SAY('one')], badLines: 1 });
  });

  it('hands each row to `shape` and keeps what it answers', async () => {
    const { entries } = await readTranscriptStream(inChunks(line(META) + line(SAY('one')), 9), (entry) =>
      (entry as { type: string }).type
    );
    expect(entries).toEqual(['user', 'assistant']);
  });
});
