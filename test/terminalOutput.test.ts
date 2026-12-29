import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import {
  createBuffer,
  write,
  tail,
  rowCount,
  wasTrimmed,
  releaseText,
  MAX_LINE_LENGTH,
  MAX_SKIP_LENGTH,
  DEFAULT_MAX_LINES,
} from '../src/terminalOutput';

/**
 * Written against a REAL capture rather than invented escape sequences.
 *
 * `test/fixtures/terminal-chunks.json` is 51 chunks read off
 * `TerminalShellExecution.read()` in a live extension host on 2026-08-29 -
 * one `npm test` and one endless ticker, in VS Code 1.135.0 on Windows with
 * Git Bash. That matters because the thing this module exists to handle is
 * not the thing anyone would guess: the capture has 2250 escape sequences in
 * 27822 bytes and ZERO bare carriage returns. Everything redraws through
 * `ESC[2K ESC[1A`.
 *
 * The 51 chunks kept here are a SUBSET of that capture - 4442 bytes and 407
 * escapes. `node scripts/probe-terminal-fixtures.mjs` prints the census of
 * what is actually in them, which is the number to quote in a test name.
 */
const ESC = String.fromCharCode(27);
const BEL = String.fromCharCode(7);

const CHUNKS: string[] = JSON.parse(
  readFileSync(path.join(__dirname, 'fixtures', 'terminal-chunks.json'), 'utf8')
);

function render(...chunks: string[]): string {
  const buffer = createBuffer();
  for (const chunk of chunks) {
    write(buffer, chunk);
  }
  return tail(buffer, 100);
}

describe('the fixture itself', () => {
  it('is the real capture, not an empty file that would pass everything', () => {
    // Two empty sets are equal. Without this, a fixture that failed to load
    // would turn every test below green while checking nothing.
    expect(CHUNKS.length).toBeGreaterThan(40);
    expect(CHUNKS.join('')).toContain(ESC);
  });

  it('contains no bare carriage return, which is the whole reason this module exists', () => {
    const joined = CHUNKS.join('');
    expect(joined.match(/\r(?!\n)/g)).toBeNull();
    // ...and does contain the redraw idiom that replaces it.
    expect(joined).toContain(`${ESC}[2K${ESC}[1A`);
  });
});

describe('what a terminal shows', () => {
  it('keeps plain text and drops colour', () => {
    expect(render(`${ESC}[32mpassed${ESC}[39m\r\n`)).toBe('passed');
  });

  it(`drops the cursor-visibility noise, 118 of the fixture's 407 escapes`, () => {
    expect(render(`${ESC}[?25lhello${ESC}[?25h\r\n`)).toBe('hello');
  });

  it('swallows an OSC window title whole, terminator and all', () => {
    // ESC ] 0 ; text ESC \ - 47 of these in the capture. Mis-measuring the
    // terminator is how the title leaks into the output as text.
    expect(render(`${ESC}]0;npm test${ESC}\\done\r\n`)).toBe('done');
  });

  it('swallows a BEL-terminated OSC too - VS Code shell integration uses it', () => {
    expect(render(`${ESC}]633;C${BEL}output\r\n`)).toBe('output');
  });

  it('replaces a line rewritten with erase-and-move-up rather than keeping both', () => {
    const running = ` ${ESC}[90m路${ESC}[39m test/mentions.test.ts (45)\r\n`;
    const done = `${ESC}[2K${ESC}[1A${ESC}[2K${ESC}[G ${ESC}[32m+${ESC}[39m test/mentions.test.ts (45)\r\n`;
    expect(render(running, done)).toBe(' + test/mentions.test.ts (45)');
  });

  it('honours a bare carriage return too, even though this shell never sent one', () => {
    expect(render('working 10%\rworking 90%\r\n')).toBe('working 90%');
  });

  it('erases only to the end of the line for ESC[0K', () => {
    // 50 of these in the capture, and they follow text rather than preceding
    // it - so treating ESC[0K as "clear the row" would delete real output.
    expect(render(`keep this${ESC}[0K\r\n`)).toBe('keep this');
  });

  it('erases the character under the cursor for ESC[1K, as ECMA-48 says', () => {
    // `ESC[3G` is one-based, so the cursor sits on the `c`, and EL with Ps=1
    // erases from the start of the row THROUGH that cell. Slicing from the
    // cursor rather than past it left the `c` standing and rendered `  cdef`.
    expect(render(`abcdef${ESC}[3G${ESC}[1K\r\n`)).toBe('   def');
  });

  it('erases up to but not including the cursor for ESC[0K, which is the other half', () => {
    // The pair is the tell: 0K stops before the cursor cell and 1K takes it,
    // and having them agree about where the cursor is is the whole test.
    expect(render(`abcdef${ESC}[3G${ESC}[0K\r\n`)).toBe('ab');
  });

  it('drops trailing blank rows so an idle prompt does not read as no output', () => {
    expect(render('one\r\n\r\n\r\n')).toBe('one');
  });
});

/**
 * The case this feature exists for: a dev server left running for hours,
 * clearing its own screen every time it restarts. A manual Ctrl+C and rerun
 * is not this - `terminalWatch` builds a fresh buffer per shell execution -
 * so what matters is a clear emitted WITHIN one execution: vitest redrawing
 * between watch runs, vite restarting itself on a config change, a script
 * that calls `clear`.
 */
describe('a screen the program cleared itself', () => {
  it('forgets the killed run when a dev server clears and reprints its banner', () => {
    const buffer = createBuffer();
    write(buffer, 'VITE v5.4.21  ready in 412 ms\r\n');
    write(buffer, 'watching for file changes\r\n');
    // vite 5.4.21's clearScreen: blank lines, then `readline.cursorTo(0, 0)`
    // and `readline.clearScreenDown`, which on Node v22.13.1 are ESC[1;1H and
    // ESC[0J. Ignored, all of it appended, and the 412 ms banner of a process
    // that no longer exists came back as the current state of the server.
    write(buffer, '\n\n\n');
    write(buffer, `${ESC}[1;1H${ESC}[0J`);
    write(buffer, 'VITE v5.4.21  ready in 388 ms\r\n');
    expect(tail(buffer, 100)).toBe('VITE v5.4.21  ready in 388 ms');
  });

  it('handles the home and the erase arriving in separate chunks', () => {
    // `console.clear()` is two writes, so the pair straddling a chunk
    // boundary is the ordinary case rather than the exotic one.
    const buffer = createBuffer();
    write(buffer, 'server listening on 3000\r\n');
    write(buffer, `${ESC}[1;1H`);
    write(buffer, `${ESC}[0Jrestarted\r\n`);
    expect(tail(buffer, 100)).toBe('restarted');
  });

  it('clears on ESC[2J ESC[3J ESC[H, which is what `clear` sends', () => {
    const buffer = createBuffer();
    write(buffer, 'old banner\r\n');
    write(buffer, `${ESC}[2J${ESC}[3J${ESC}[H`);
    write(buffer, 'new banner\r\n');
    expect(tail(buffer, 100)).toBe('new banner');
    // Earlier output existed and is gone, which is precisely what the note
    // this flag prints says.
    expect(wasTrimmed(buffer)).toBe(true);
  });

  it('says nothing was dropped when the clear came before any output', () => {
    // `clear && npm run dev` clears an empty buffer. Counting those rows would
    // put "earlier output was dropped" on a command that has printed
    // everything it ever printed.
    const buffer = createBuffer();
    write(buffer, `${ESC}[2J${ESC}[3J${ESC}[H`);
    write(buffer, 'only line\r\n');
    expect(tail(buffer, 100)).toBe('only line');
    expect(wasTrimmed(buffer)).toBe(false);
  });

  it('keeps output in order when a home arrives with no erase behind it', () => {
    // The reason home does not move the row on its own. This buffer is
    // scrollback with no screen height in it, so obeying row 1 would write the
    // newest line over the OLDEST row in the ring - and `tail` returns the
    // last rows, which would then be the stale ones. Losing output is bad;
    // silently reordering it is worse.
    const buffer = createBuffer();
    write(buffer, 'first\r\nsecond\r\n');
    write(buffer, `${ESC}[1;1Hthird\r\n`);
    expect(tail(buffer, 10)).toBe('first\nsecond\nthird');
  });

  it('erases only below the cursor for a bare ESC[0J', () => {
    // Cursor up, column one, erase down: how a renderer replaces its own last
    // frame. What is above it is real output and must survive.
    const buffer = createBuffer();
    write(buffer, 'kept\r\n');
    write(buffer, 'frame one\r\nframe two');
    write(buffer, `${ESC}[1A${ESC}[G${ESC}[0Jframe three\r\n`);
    expect(tail(buffer, 10)).toBe('kept\nframe three');
    // A frame the program redrew is not "earlier output was dropped". If it
    // were, a ticking renderer would set the flag forever and the note would
    // stop carrying information.
    expect(wasTrimmed(buffer)).toBe(false);
  });

  it('erases the rows above and this row through the cursor for ESC[1J', () => {
    const buffer = createBuffer();
    write(buffer, 'gone one\r\ngone two\r\nabcdef');
    write(buffer, `${ESC}[3G${ESC}[1J`);
    expect(tail(buffer, 10)).toBe('   def');
  });
});

describe('numbers that arrive inside a sequence', () => {
  it('bounds a column parameter instead of building 99,999,998 spaces', () => {
    const buffer = createBuffer();
    write(buffer, `x${ESC}[99999999G`);
    expect(buffer.col).toBeLessThanOrEqual(MAX_LINE_LENGTH);
    write(buffer, 'y');
    expect(buffer.lines[0].length).toBeLessThanOrEqual(MAX_LINE_LENGTH);
  });

  it('does not throw on a column past the longest string that can exist', () => {
    // Measured before the clamp: `RangeError: Invalid string length`, thrown
    // out of write() and swallowed by the catch around the read loop in
    // terminalWatch - so the command stops collecting output and says nothing.
    const buffer = createBuffer();
    expect(() => write(buffer, `x${ESC}[999999999999Gy`)).not.toThrow();
  });

  it('does not let ESC[1K persist a row of fifty million spaces', () => {
    // The erases write into the row directly, with none of the capping `put`
    // does, so an unbounded cursor column ended up STORED in the ring rather
    // than merely allocated once.
    const buffer = createBuffer();
    write(buffer, `abc${ESC}[50000000G${ESC}[1K`);
    expect(buffer.lines[0].length).toBeLessThanOrEqual(MAX_LINE_LENGTH);
  });

  it('bounds ESC[<n>B by the ring rather than moving down n times', () => {
    const buffer = createBuffer(10);
    write(buffer, 'top\r\n');
    write(buffer, `${ESC}[200000B`);
    // Unclamped this was 200000 calls to newline() and 200000 rows dropped
    // off a ring ten rows deep, every one of them already blank.
    expect(buffer.dropped).toBeLessThanOrEqual(10);
    expect(buffer.lines.length).toBeLessThanOrEqual(10);
  });
});

describe('the real capture', () => {
  const rendered = render(...CHUNKS);

  it('collapses 51 chunks into far fewer lines than the escapes suggest', () => {
    const lines = rendered.split('\n');
    // The capture is one npm test interleaved with a ticker. Every
    // intermediate redraw kept would run to several hundred rows; the point
    // of the module is that it does not.
    expect(lines.length).toBeLessThan(120);
    expect(lines.length).toBeGreaterThan(5);
  });

  it('leaves no escape character anywhere in the output', () => {
    expect(rendered).not.toContain(ESC);
    expect(rendered).not.toContain(BEL);
  });

  it('leaves no window title behind', () => {
    // The literal payload of the 47 OSC titles. If the terminator were
    // mis-measured this is the text that would appear.
    expect(rendered).not.toContain('node (vitest');
    expect(rendered).not.toContain('0;npm');
  });

  it('keeps the text a reader actually wants', () => {
    expect(rendered).toContain('claude-code-companion-vscode@0.3.0 test');
    expect(rendered).toContain('vitest run');
    // The ticker ran throughout and its lines are ordinary output.
    expect(rendered).toMatch(/tick \d+ /);
  });

  it('keeps the ticker lines in order', () => {
    const ticks = [...rendered.matchAll(/tick (\d+) /g)].map((match) => Number(match[1]));
    expect(ticks.length).toBeGreaterThan(3);
    expect([...ticks]).toEqual([...ticks].sort((a, b) => a - b));
  });
});

describe('the ring', () => {
  it('drops the oldest rows and says so', () => {
    const buffer = createBuffer(10);
    for (let index = 0; index < 25; index += 1) {
      write(buffer, `line ${index}\r\n`);
    }
    const lines = tail(buffer, 100).split('\n');
    expect(lines.length).toBeLessThanOrEqual(10);
    expect(lines[lines.length - 1]).toBe('line 24');
    expect(lines).not.toContain('line 0');
    expect(wasTrimmed(buffer)).toBe(true);
  });

  it('says nothing was dropped when nothing was', () => {
    const buffer = createBuffer(10);
    write(buffer, 'only line\r\n');
    expect(wasTrimmed(buffer)).toBe(false);
  });

  it('keeps writing to the right row after the ring has rotated', () => {
    // The bug this guards: trimming the front without moving the cursor row
    // means the next write lands in whatever row now sits at that index, and
    // output appears shuffled rather than truncated.
    const buffer = createBuffer(5);
    for (let index = 0; index < 12; index += 1) {
      write(buffer, `row ${index}\r\n`);
    }
    write(buffer, 'last');
    expect(tail(buffer, 5).split('\n').pop()).toBe('last');
  });

  it('caps a single line that never ends, so one progress bar cannot grow forever', () => {
    const buffer = createBuffer(10);
    write(buffer, 'x'.repeat(MAX_LINE_LENGTH * 3));
    expect(buffer.lines[0].length).toBe(MAX_LINE_LENGTH);
  });

  it('defaults to a ring big enough to be worth reading', () => {
    expect(DEFAULT_MAX_LINES).toBeGreaterThanOrEqual(200);
  });
});

describe('chunk boundaries', () => {
  it('does not print the tail of an escape split across two chunks', () => {
    const buffer = createBuffer();
    // A CSI cut in half. The stream arrives in ~300 byte pieces, so this is
    // ordinary rather than exotic.
    write(buffer, `red${ESC}[3`);
    write(buffer, '2mgreen\r\n');
    const shown = tail(buffer, 10);
    expect(shown).not.toContain('2mgreen');
    expect(shown).not.toContain(ESC);
  });

  it('does not print the tail of an OSC split across two chunks', () => {
    const buffer = createBuffer();
    write(buffer, `${ESC}]0;some very long tit`);
    write(buffer, `le${ESC}\\after\r\n`);
    expect(tail(buffer, 10)).not.toContain('some very long');
  });

  it('does not print the tail of a sequence too long to hold', () => {
    // An OSC 52 clipboard write or an OSC 1337 inline image runs to
    // kilobytes, so "longer than MAX_LINE_LENGTH" is a real payload rather
    // than a malformed stream. Giving the held TEXT up past the cap is
    // deliberate - holding it would be unbounded - but giving up the
    // knowledge that a sequence was open is what made the next chunk parse
    // from the middle of it and print `MORE` as though it were output.
    const buffer = createBuffer();
    write(buffer, `before ${ESC}]52;c;${'A'.repeat(MAX_LINE_LENGTH + 1000)}`);
    write(buffer, `MORE${BEL}real text\r\n`);
    expect(tail(buffer, 10)).toBe('before real text');
  });

  it('finishes skipping one when its ST is itself split down the middle', () => {
    const buffer = createBuffer();
    write(buffer, `before ${ESC}]1337;File=${'A'.repeat(MAX_LINE_LENGTH + 1000)}${ESC}`);
    write(buffer, '\\after\r\n');
    expect(tail(buffer, 10)).toBe('before after');
  });

  it('gives up rather than swallowing the whole command when no terminator comes', () => {
    // The other end of the trade: a stream that opens `ESC]` and never closes
    // it would otherwise take every remaining byte of the command's output
    // with it, and silence is a worse answer than a tail of garbage.
    const buffer = createBuffer();
    write(buffer, `${ESC}]52;c;${'A'.repeat(MAX_SKIP_LENGTH)}`);
    write(buffer, 'B'.repeat(10));
    write(buffer, 'later output\r\n');
    expect(tail(buffer, 10)).toBe('later output');
  });
});

/**
 * `tail` walks back to the last row with something on it rather than copying
 * the whole ring and popping the blanks off the copy, so the two things that
 * were true of the copy are pinned here: which rows count, and in what order
 * the blanks and the `count` are applied.
 */
describe('the tail that is handed back', () => {
  it('counts the rows after the blank ones have gone rather than before', () => {
    const buffer = createBuffer(20);
    write(buffer, 'alpha\r\nbeta\r\ngamma\r\n\r\n\r\n');
    // Three blank rows sat on the end - two newlines and the row the cursor
    // rests on. Applying `count` first would hand back `gamma` and two empty
    // strings, which is the "the command printed nothing" reading this whole
    // function exists to avoid, arriving through the count instead.
    expect(tail(buffer, 2)).toBe('beta\ngamma');
  });

  it('drops a trailing row that is spaces rather than empty', () => {
    // `.trim()` rather than `=== ''`, and it matters: a padded row is what an
    // erase or a cursor moved past the end of the text leaves behind.
    const buffer = createBuffer(20);
    write(buffer, 'alpha\r\n     ');
    expect(tail(buffer, 10)).toBe('alpha');
  });

  it('keeps a blank row that has output under it', () => {
    // Only the TRAILING blanks go. A blank line in the middle of a stack
    // trace is output, and deleting it changes what the command printed.
    const buffer = createBuffer(20);
    write(buffer, 'alpha\r\n\r\ngamma\r\n');
    expect(tail(buffer, 10)).toBe('alpha\n\ngamma');
  });

  it('strips trailing whitespace from the rows it does return', () => {
    const buffer = createBuffer(20);
    write(buffer, 'alpha   \r\nbeta\t\t\r\n');
    expect(tail(buffer, 10)).toBe('alpha\nbeta');
  });

  it('is empty when every row is blank', () => {
    const buffer = createBuffer(20);
    write(buffer, '   \r\n\r\n   \r\n');
    expect(tail(buffer, 10)).toBe('');
  });
});

/**
 * The text of a command nothing can read again.
 *
 * `terminalWatch` keeps five commands per terminal and can hand back the text
 * of exactly one: `outputOf` returns `commands[commands.length - 1]`, and the
 * rows `reports()` builds for the other four are metadata plus `wasTrimmed`.
 * So four rings of up to 500 rows each sat in the extension host per terminal,
 * reachable by nothing, until the terminal was closed. What a report reads has
 * to survive the release, because the alternative is quietly telling a reader
 * that a truncated command was complete.
 */
describe('releasing the text of a superseded command', () => {
  it('gives up the rows', () => {
    const buffer = createBuffer(10);
    for (let index = 0; index < 25; index += 1) {
      write(buffer, `line ${index}\r\n`);
    }
    expect(tail(buffer, 100)).not.toBe('');
    releaseText(buffer);
    expect(tail(buffer, 100)).toBe('');
    // Not merely blanked. A ring of 500 empty strings is still an array of
    // 500, and holding one per finished command is the thing being fixed.
    expect(buffer.lines).toEqual(['']);
  });

  it('goes on saying output was dropped, which is what a report row reads', () => {
    const buffer = createBuffer(10);
    for (let index = 0; index < 25; index += 1) {
      write(buffer, `line ${index}\r\n`);
    }
    expect(wasTrimmed(buffer)).toBe(true);
    releaseText(buffer);
    // `reports()` builds `trimmed` from this and from nothing else, so a
    // release that reset the counter would promote every truncated command in
    // the list to a complete one - and the report would look right.
    expect(wasTrimmed(buffer)).toBe(true);
  });

  it('does not start claiming output was dropped when none was', () => {
    const buffer = createBuffer(10);
    write(buffer, 'one short line\r\n');
    releaseText(buffer);
    // The other half of "exactly as before": releasing is not itself a drop
    // worth reporting. These rows went because nothing could reach them, not
    // because the ring overflowed.
    expect(wasTrimmed(buffer)).toBe(false);
  });

  it('leaves a buffer that can still be written to', () => {
    // A terminal runs one command at a time, so the superseded command's
    // stream has ended before the next one starts - the same assumption
    // `onEnd` matches on. If that is ever wrong, a late chunk has to land in a
    // buffer that starts from the top. Held here is half an OSC: without the
    // parser state going too, the next write would be read as the rest of that
    // sequence and swallowed whole.
    const buffer = createBuffer(10);
    write(buffer, `held ${ESC}]0;a title cut in ha`);
    releaseText(buffer);
    write(buffer, 'plain text\r\n');
    expect(tail(buffer, 10)).toBe('plain text');
  });
});

/**
 * The fact `wasTrimmed` does not carry, and the reason this had to exist.
 *
 * `wasTrimmed` answers whether the RING overflowed. It says nothing about a
 * caller asking for fewer rows than are held - and that is not a hypothetical
 * shape: `read_terminal` takes `lines`, and the message sent when a run ends
 * asks for `NOTIFY_TAIL_LINES` out of a 500-row ring every time. Without this,
 * twenty rows of a forty-row run went out marked untrimmed, which presents
 * half the output as the whole of it.
 */
describe('how many rows there are to hand back', () => {
  it('counts what tail would return, blank tail excluded', () => {
    const buffer = createBuffer();
    write(buffer, 'one\r\ntwo\r\nthree\r\n\r\n\r\n');
    expect(rowCount(buffer)).toBe(3);
    expect(tail(buffer, 80)).toBe('one\ntwo\nthree');
  });

  it('is zero for a buffer nothing has been written to', () => {
    expect(rowCount(createBuffer())).toBe(0);
  });

  /**
   * The comparison the caller actually makes. A count at or above the row
   * count cuts nothing; one below it cuts, whatever the ring did.
   */
  it('is what says whether a given count would cut anything', () => {
    const buffer = createBuffer();
    write(buffer, Array.from({ length: 40 }, (_, i) => `row ${i}`).join('\r\n') + '\r\n');
    expect(wasTrimmed(buffer)).toBe(false);
    expect(rowCount(buffer)).toBe(40);
    expect(rowCount(buffer) > 20).toBe(true);
    expect(rowCount(buffer) > 80).toBe(false);
    expect(tail(buffer, 20).split('\n')).toHaveLength(20);
  });
});
