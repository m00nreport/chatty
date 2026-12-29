/**
 * Turning what a terminal WRITES into what a terminal SHOWS.
 *
 * `TerminalShellExecution.read()` hands over the raw stream, escape sequences
 * and all, and the naive answer - delete every escape and keep the text - is
 * wrong in a way that is invisible until you look at real output. Measured
 * 2026-08-29 over one `npm test` in a VS Code terminal: 27822 bytes carrying
 * 2250 escape sequences, and **zero bare carriage returns**. Those two figures
 * describe the CAPTURE; the fixture checked in from it is a 51-chunk subset,
 * 4442 bytes and 407 escapes, which `scripts/probe-terminal-fixtures.mjs`
 * prints. Keeping the two apart matters because a count taken from one and
 * quoted against the other is the mistake this file already made once. Nothing
 * redraws
 * with `\r`. vitest replaces its running list with
 *
 *     ESC[2K  ESC[1A  ESC[2K  ESC[G  <the new line>
 *
 * erase this row, move up one, erase that row, go to column one, print. A
 * stripper that only removed escapes would keep every intermediate state, so
 * a run over 90 test files would arrive as several hundred near-identical
 * lines instead of ninety - and the reader paying for those tokens is a model.
 *
 * So this is a very small terminal: rows, a cursor, and the six control
 * sequences that were actually observed doing something. Everything else is
 * dropped, because everything else was colour, cursor visibility, or a window
 * title.
 *
 * Erase-display and cursor-home were added on 2026-08-29 WITHOUT a capture to
 * point at, which is the exception to that rule and worth saying why. The
 * census above is one `npm test`, and a test run never clears the screen; a
 * dev server clears it on every restart. Read rather than measured:
 * `node_modules/vite/dist/node/chunks/dep-BK3b2jBa.js` (vite 5.4.21) clears
 * with blank lines, `readline.cursorTo(stdout, 0, 0)` and
 * `readline.clearScreenDown(stdout)`, and those two calls emit `ESC[1;1H`
 * then `ESC[0J` - checked by running them on this machine's Node v22.13.1,
 * which is also exactly what `console.clear()` writes. Ignoring them left the
 * "ready in 412 ms" banner of a killed run sitting in the ring, and this tool
 * promises a reader that what comes back is what is on screen.
 *
 * It is a pure module on purpose - no `vscode` import, no I/O - because the
 * unit suite is the only lane that runs automatically in this repository, and
 * this is the half of the terminal feature that can be checked there.
 */

const ESC = String.fromCharCode(27);
const BEL = String.fromCharCode(7);

/**
 * Every character the scan in `write` has to stop on.
 *
 * The C0 controls except tab: ESC, newline and carriage return, which have
 * branches of their own, and the rest, which are dropped. Exactly the set the
 * old test `char < ' ' && char !== '\t'` matched, and no wider - DEL (0x7f) is
 * deliberately absent for the same reason, because that test never caught it
 * either and a DEL has always gone into the text as an ordinary character.
 *
 * It exists so a printable RUN can be found in one native scan and handed to
 * `put` whole, instead of a character at a time. Measured here on 2026-08-29,
 * Node v22.13.1, `write` alone with no `tail` in the timing - 27822 bytes fed
 * in 300-byte pieces, as the stream really delivers them - median of 15 rounds
 * of 200, the range being two runs of the whole thing:
 *
 *     escape density                      char-by-char    whole runs
 *     2280 escapes, the header census      0.73ms          0.65ms
 *     2843 escapes, the fixture repeated   0.75-0.82ms     0.74-0.79ms
 *     558 escapes, tsc-shaped              0.53-0.60ms     0.35-0.36ms
 *     none at all, a plain request log     0.34-0.37ms     0.09-0.11ms
 *
 * The first row is the important one and it is the opposite of the reason the
 * change was proposed, so it is written down rather than left as "faster". The
 * census in the header above - the output this module was actually built
 * against - leaves about seven printable characters between one escape and the
 * next, and over runs that short the scan barely pays for itself. It took 41
 * rounds to be sure of the direction at all: p10 0.549 against 0.466, median
 * 0.728 against 0.654, p90 0.768 against 0.697, so about a tenth faster with
 * the two bands overlapping, and a single round of 15 showed it slower once.
 *
 * What it is worth 3.6x on is output with no escapes in it - a server request
 * log, a build not writing to a tty, `git status` down a pipe - where the whole
 * 28KB is a handful of runs and the old loop did 28,000 appends for it. That is
 * the shape the 0.300ms-against-0.089ms figure this change was proposed with
 * belongs to; it does not reproduce on census-shaped input, and quoting it as
 * though it did would have made a 1.1x change sound like a 3.4x one. Neither
 * shape was measurably slower, which with a body no more complicated than the
 * one it replaces is the whole of why this is here.
 *
 * `lastIndex` is set at every use, and `write` is synchronous from its first
 * byte to its last with nothing awaited inside it, so one regex object shared
 * at module scope has no reentrancy to worry about.
 */
const CONTROL = /[\x00-\x08\x0a-\x1f]/g;

/** Rows kept. A dev server writes without end; this is the whole ring. */
export const DEFAULT_MAX_LINES = 500;

/**
 * Rows handed BACK when nobody says how many - out of the ring above.
 *
 * One constant for the two ANSWERS, because they are read by the same model in
 * the same turn: `read_terminal`'s default and the tail a `run_in_terminal`
 * answer carries have to be the same number, or a run that returned fewer rows
 * would teach the model to call the read tool for output it had already been
 * given. That agreement used to be asserted in a comment beside a second
 * literal `80`.
 *
 * The completion message is deliberately NOT one of those two - see
 * `NOTIFY_TAIL_LINES`.
 */
export const DEFAULT_TAIL_LINES = 80;

/**
 * Rows carried by the message sent when a run ends after its tool call has
 * already answered.
 *
 * **The one place the paragraph above does not apply, and the reason is that
 * nobody asked for this text.** Both answers above are replies to a tool call
 * the model made; this arrives unbidden, in the middle of whatever the model
 * was doing. Reported by the owner on 2026-09-04 after watching it push eighty
 * rows of a flooding command into the conversation - output he had just seen
 * `read_terminal` return seconds earlier.
 *
 * The argument against a second constant was that a shorter answer teaches the
 * model to re-read what it already has. That argument holds for a reply and
 * not for this: the message exists to deliver an EXIT CODE, the code is the
 * part that cannot be got any other way, and the rest is one `read_terminal`
 * away from a tool whose answer now names the exit code too. Twenty rows is a
 * failing test's summary, which is the case worth carrying.
 *
 * Shortening is only safe because `rowCount` makes the shortfall visible: a
 * tail cut here says so, in the same sentence a ring drop uses.
 */
export const NOTIFY_TAIL_LINES = 20;

/**
 * Columns kept in one row.
 *
 * A guard rather than a display choice: a progress bar that never emits a
 * newline is one row growing without limit, and a row is only bounded by the
 * ring when there is more than one of them.
 */
export const MAX_LINE_LENGTH = 4000;

/**
 * How much of a sequence too long to hold is thrown away before this gives up
 * and starts printing again.
 *
 * A ceiling on the give-up path only, not a size anything real is expected to
 * reach: an OSC 52 clipboard write or an OSC 1337 inline image runs to
 * kilobytes and is skipped whole, well under this. It exists because the
 * alternative to a cap is a stream that opened `ESC]` and never terminated it
 * swallowing every remaining byte of the command's output in silence, which
 * is a worse failure than printing its tail as text.
 */
export const MAX_SKIP_LENGTH = 1_000_000;

export type TerminalBuffer = {
  /** Newest last. Never longer than `maxLines`. */
  lines: string[];
  /** Index into `lines` the cursor sits on. */
  row: number;
  /** Column the cursor sits at, in characters. */
  col: number;
  /** How many rows have been dropped off the front, for "output was trimmed". */
  dropped: number;
  maxLines: number;
  /**
   * An escape sequence cut in half by the end of a chunk.
   *
   * Not a nicety: the stream arrives in pieces of a few hundred bytes, so a
   * sequence straddling two of them is ordinary. Dropping the first half and
   * printing the second is how `ESC[32m` reaches a reader as the text
   * "2mgreen" - measured by the test of that name, which failed before this
   * field existed.
   */
  pending: string;
  /**
   * A cursor-home waiting to find out what it meant.
   *
   * `ESC[1;1H` addresses the top of the SCREEN, and this buffer is scrollback
   * with no screen height in it, so row 1 has no honest translation: obeying
   * it would put the newest output on top of the oldest rows in the ring and
   * `tail` would then hand back the stale ones. What a home reliably means is
   * only knowable from what follows it - an erase-below immediately after is
   * how vite and `console.clear()` clear the screen - so the row is not moved
   * here, and this remembers the home until either that erase arrives (a
   * clear) or ordinary output does (nothing but a carriage return).
   */
  homed: boolean;
  /**
   * Which terminator is being waited for while an over-long sequence is
   * thrown away. Empty when nothing is being skipped. See `write`.
   */
  skipping: '' | 'osc' | 'csi';
  /** How much has been thrown away that way, against `MAX_SKIP_LENGTH`. */
  skipped: number;
};

export function createBuffer(maxLines: number = DEFAULT_MAX_LINES): TerminalBuffer {
  return {
    lines: [''],
    row: 0,
    col: 0,
    dropped: 0,
    maxLines,
    pending: '',
    homed: false,
    skipping: '',
    skipped: 0,
  };
}

/**
 * The escape sequences worth recognising, and nothing else.
 *
 * Written from the measured census rather than from the spec: of 22 distinct
 * shapes in the capture, exactly six change what is on screen. The other
 * sixteen are SGR colour, cursor visibility (`ESC[?25l` alone was 118 of
 * them), autowrap, an OSC window title, and VS Code's own shell-integration
 * marker `ESC]633;C`.
 */
type Control =
  | { kind: 'up'; count: number }
  | { kind: 'down'; count: number }
  | { kind: 'column'; col: number }
  | { kind: 'home'; col: number }
  | { kind: 'eraseLine' }
  | { kind: 'eraseToEnd' }
  | { kind: 'eraseToStart' }
  | { kind: 'eraseBelow' }
  | { kind: 'eraseAbove' }
  | { kind: 'eraseAll' }
  | { kind: 'ignore' };

/**
 * A column parameter, bounded before anything is built out of it.
 *
 * `ESC[99999999G` is legal, twelve bytes long, and can arrive from any
 * program that writes to the terminal. Measured here on 2026-08-29 without
 * the clamp: `buffer.col` became 99999998, so the next printable character
 * cost 12ms in `padTo` building that many spaces, and `ESC[50000000G` then
 * `ESC[1K` PERSISTED a 49,999,999-character row in the ring - `eraseToStart`
 * writes its padding straight in, with no line cap to save it. Worse,
 * `ESC[999999999999G` and one character threw `RangeError: Invalid string
 * length` out of `write`, which lands in the catch around the read loop in
 * `terminalWatch.ts` - a catch whose job is a terminal closing mid-command -
 * so the symptom is not a crash but one command that silently stops
 * collecting output for good. A row is capped at `MAX_LINE_LENGTH`, so no
 * column past it can be seen either: the row cap is the honest ceiling for
 * the cursor too.
 */
function columnAt(param: number): number {
  return Math.min(Math.max(0, param), MAX_LINE_LENGTH);
}

/**
 * Parse one escape sequence starting at `index`, which must point at ESC.
 *
 * Returns how many characters it spans and what it means. A sequence this
 * does not recognise still has to be MEASURED correctly, or its tail leaks
 * into the text as garbage - which is why the OSC and CSI shapes are matched
 * even when the answer is `ignore`.
 */
function readControl(
  data: string,
  index: number
): { length: number; control: Control; incomplete?: true } {
  const next = data[index + 1];

  // OSC: ESC ] ... terminated by BEL or ST (ESC \). Window titles and VS
  // Code's shell integration markers both arrive this way.
  if (next === ']') {
    for (let at = index + 2; at < data.length; at += 1) {
      if (data[at] === BEL) {
        return { length: at - index + 1, control: { kind: 'ignore' } };
      }
      if (data[at] === ESC && data[at + 1] === '\\') {
        return { length: at - index + 2, control: { kind: 'ignore' } };
      }
    }
    // Truncated at a chunk boundary - the terminator is in the next chunk.
    return { length: data.length - index, control: { kind: 'ignore' }, incomplete: true };
  }

  // CSI: ESC [ params final-byte
  if (next === '[') {
    let at = index + 2;
    while (at < data.length && /[0-9;?]/.test(data[at])) {
      at += 1;
    }
    if (at >= data.length) {
      return { length: data.length - index, control: { kind: 'ignore' }, incomplete: true };
    }
    const params = data.slice(index + 2, at);
    const final = data[at];
    const length = at - index + 1;
    // `?` params are private modes - cursor visibility, autowrap. None move
    // the cursor or erase anything.
    if (params.startsWith('?')) {
      return { length, control: { kind: 'ignore' } };
    }
    const first = Number.parseInt(params.split(';')[0] ?? '', 10);
    switch (final) {
      case 'A':
        // Deliberately NOT clamped, unlike `B` and `G`: the count is spent on
        // a single `Math.max` against the cursor row, so nine digits of it
        // cost one subtraction. Every OTHER numeric parameter in this switch
        // is spent on a loop or an allocation and is bounded on the way in.
        return { length, control: { kind: 'up', count: Number.isNaN(first) ? 1 : first } };
      case 'B':
        // Bounded at the write site rather than here, because the ceiling is
        // the ring size and this function does not have the buffer.
        return { length, control: { kind: 'down', count: Number.isNaN(first) ? 1 : first } };
      case 'G':
        // ESC[G and ESC[1G are the same column, and both were observed.
        return { length, control: { kind: 'column', col: Number.isNaN(first) ? 0 : columnAt(first - 1) } };
      case 'H':
      case 'f': {
        // CUP and HVP are the same movement with two spellings, and `clear`,
        // vite and `console.clear()` all send one of them. Only the home ROW
        // is acted on: a row further down addresses a screen this buffer does
        // not have, and guessing which ring index it meant would shuffle
        // output rather than lose it, which is the worse of the two. What
        // home itself does is decided later - see `homed` on the buffer.
        if (!Number.isNaN(first) && first > 1) {
          return { length, control: { kind: 'ignore' } };
        }
        const column = Number.parseInt(params.split(';')[1] ?? '', 10);
        return {
          length,
          control: { kind: 'home', col: Number.isNaN(column) ? 0 : columnAt(column - 1) },
        };
      }
      case 'J':
        // Erase display. 2 is the screen and 3 is the scrollback; this buffer
        // is both, so they are one answer. `clear` sends ESC[2J ESC[3J ESC[H
        // and a dev server restarting sends ESC[1;1H ESC[0J - without these
        // the previous run's banner stays in the ring and reads as current.
        if (first === 1) {
          return { length, control: { kind: 'eraseAbove' } };
        }
        if (first === 2 || first === 3) {
          return { length, control: { kind: 'eraseAll' } };
        }
        return { length, control: { kind: 'eraseBelow' } };
      case 'K':
        if (first === 2) {
          return { length, control: { kind: 'eraseLine' } };
        }
        if (first === 1) {
          return { length, control: { kind: 'eraseToStart' } };
        }
        return { length, control: { kind: 'eraseToEnd' } };
      default:
        return { length, control: { kind: 'ignore' } };
    }
  }

  // A lone ESC at the very end of a chunk: what it introduces is unknown
  // until the next byte arrives.
  if (next === undefined) {
    return { length: 1, control: { kind: 'ignore' }, incomplete: true };
  }
  // Anything else two-character (ESC =, ESC >, ESC M ...). One char of
  // payload, never observed doing anything here.
  return { length: 2, control: { kind: 'ignore' } };
}

/** Pad a row so a cursor sitting past its end can write there. */
function padTo(text: string, col: number): string {
  return text.length >= col ? text : text + ' '.repeat(col - text.length);
}

/**
 * Drop rows off the front once the ring is full.
 *
 * The cursor row moves with them: forgetting that is how a buffer ends up
 * writing into whatever row happens to be at that index now, which looks like
 * output arriving in the wrong order.
 */
function trim(buffer: TerminalBuffer): void {
  const excess = buffer.lines.length - buffer.maxLines;
  if (excess <= 0) {
    return;
  }
  buffer.lines.splice(0, excess);
  buffer.dropped += excess;
  buffer.row = Math.max(0, buffer.row - excess);
}

/** Write one printable run at the cursor, overwriting rather than inserting. */
function put(buffer: TerminalBuffer, text: string): void {
  const row = padTo(buffer.lines[buffer.row] ?? '', buffer.col);
  const ended = row.slice(0, buffer.col) + text + row.slice(buffer.col + text.length);
  buffer.lines[buffer.row] = ended.slice(0, MAX_LINE_LENGTH);
  buffer.col = Math.min(buffer.col + text.length, MAX_LINE_LENGTH);
  // Output after a home means the home was not the front half of a clear.
  buffer.homed = false;
}

function newline(buffer: TerminalBuffer): void {
  buffer.row += 1;
  while (buffer.lines.length <= buffer.row) {
    buffer.lines.push('');
  }
  trim(buffer);
  buffer.homed = false;
}

/**
 * Blank the current row from its start THROUGH the cursor cell.
 *
 * The inclusive part is the whole point and was the bug: ECMA-48 erases the
 * character under the cursor as well, so `abcdef` with the cursor at column 3
 * (`ESC[3G`, one-based, index 2) shows `   def` on a real terminal. Slicing
 * from `col` instead of past it kept the `c`. Shared by ESC[1K and ESC[1J,
 * which erase the same span of the row as each other.
 */
function eraseThroughCursor(buffer: TerminalBuffer): void {
  const through = buffer.col + 1;
  const line = buffer.lines[buffer.row] ?? '';
  buffer.lines[buffer.row] = (' '.repeat(through) + line.slice(through)).slice(0, MAX_LINE_LENGTH);
}

/**
 * The whole ring forgotten, cursor back at the top - what a clear does.
 *
 * The rows are counted into `dropped` rather than quietly discarded, because
 * the sentence that comes of it ("earlier output was dropped - this is the
 * most recent part only") is exactly true of a screen the program cleared:
 * there WAS more and it is gone. Only rows with something on them count, so a
 * script that opens with `clear` does not raise the flag over nothing.
 *
 * The column is reset along with the row, which a real terminal does not do -
 * it leaves the cursor where it stood. In a one-row buffer the old column is
 * a promise of spaces to pad out to a position nothing is left beside, and
 * every clear idiom that matters here homes the cursor anyway.
 */
function eraseAll(buffer: TerminalBuffer): void {
  buffer.dropped += buffer.lines.filter((line) => line !== '').length;
  buffer.lines = [''];
  buffer.row = 0;
  buffer.col = 0;
}

/**
 * ESC[1J - the display above the cursor, and this row through it.
 *
 * The rows above are removed rather than blanked. A real terminal leaves the
 * space and the cursor where they were, but a reader here is a model paying
 * per line, and forty blank rows say the same nothing at more cost.
 */
function eraseAbove(buffer: TerminalBuffer): void {
  const gone = buffer.lines.splice(0, buffer.row);
  buffer.dropped += gone.filter((line) => line !== '').length;
  buffer.row = 0;
  eraseThroughCursor(buffer);
}

/**
 * ESC[0J - this row from the cursor on, and every row below it.
 *
 * Nothing is counted into `dropped` here, unlike the two above. What is below
 * the cursor is the tail of the program's OWN last frame - it got there by
 * moving up to redraw - so a renderer doing that on every tick would set
 * "earlier output was dropped" permanently and the note would stop meaning
 * anything. Only content the user can no longer see is worth saying that of.
 */
function eraseBelow(buffer: TerminalBuffer): void {
  buffer.lines[buffer.row] = (buffer.lines[buffer.row] ?? '').slice(0, buffer.col);
  buffer.lines.length = buffer.row + 1;
}

/**
 * Where ordinary text resumes after a sequence too long to have been held.
 *
 * Returns `data.length` while the terminator still has not arrived, meaning
 * the whole chunk belonged to the sequence and is thrown away. The state it
 * needs is one field, and that field is the fix: forgetting an over-long
 * sequence WITHOUT remembering that one was open is how `ESC]52;c;` plus five
 * kilobytes of clipboard payload ended with the payload's own tail printed as
 * text, because the next chunk was parsed from the middle of the sequence.
 */
function skipPast(buffer: TerminalBuffer, data: string): number {
  if (buffer.skipping === 'csi') {
    for (let at = 0; at < data.length; at += 1) {
      // The same parameter bytes `readControl` accepts; anything else is the
      // final byte, and the final byte ends the sequence.
      if (!/[0-9;?]/.test(data[at])) {
        buffer.skipping = '';
        return at + 1;
      }
    }
    return data.length;
  }
  for (let at = 0; at < data.length; at += 1) {
    if (data[at] === BEL) {
      buffer.skipping = '';
      return at + 1;
    }
    if (data[at] === ESC && data[at + 1] === '\\') {
      buffer.skipping = '';
      return at + 2;
    }
  }
  // A trailing ESC is half of an ST that finishes in the next chunk. Held so
  // the pair is seen as `ESC \` rather than the `\` arriving alone, unmatched,
  // and the skip running on past the end of the sequence.
  if (data.endsWith(ESC)) {
    buffer.pending = ESC;
  }
  return data.length;
}

/**
 * Feed one raw chunk. Mutates, because this runs per chunk on a live stream
 * and a copy per chunk is a copy per 300 bytes.
 */
export function write(buffer: TerminalBuffer, raw: string): void {
  // Anything held back last time goes in front, so the two halves are read as
  // one sequence. Capped, so a stream that opens an OSC and never terminates
  // it cannot grow this without limit - past the cap the held text is given
  // up rather than kept forever.
  const data = buffer.pending ? buffer.pending + raw : raw;
  buffer.pending = '';
  let index = 0;
  let plain = '';

  // Still inside a sequence that was given up on rather than held. Discard up
  // to its terminator; only past MAX_SKIP_LENGTH is it treated as a stream
  // that will never terminate, and printing resumed so that one malformed
  // `ESC]` cannot swallow the rest of the command in silence.
  if (buffer.skipping) {
    index = skipPast(buffer, data);
    buffer.skipped += index;
    if (buffer.skipping && buffer.skipped > MAX_SKIP_LENGTH) {
      buffer.skipping = '';
      buffer.pending = '';
    }
    if (!buffer.skipping) {
      buffer.skipped = 0;
    }
    if (index >= data.length) {
      return;
    }
  }

  const flush = () => {
    if (plain) {
      put(buffer, plain);
      plain = '';
    }
  };

  while (index < data.length) {
    const char = data[index];

    if (char === ESC) {
      flush();
      const { length, control, incomplete } = readControl(data, index);
      if (incomplete) {
        const held = data.slice(index);
        // MAX_LINE_LENGTH is an arbitrary but generous ceiling: no real
        // sequence approaches it, and past it the stream is malformed rather
        // than merely split. What is past it is still not printable, though -
        // an OSC 52 clipboard write or an OSC 1337 inline image runs to
        // kilobytes legitimately - so the text is given up while the fact
        // that a sequence is open is kept, and the rest of it is skipped as
        // it arrives instead of being parsed as ordinary output.
        if (held.length <= MAX_LINE_LENGTH) {
          buffer.pending = held;
        } else {
          buffer.skipping = held[1] === ']' ? 'osc' : 'csi';
          buffer.skipped = held.length;
          if (buffer.skipping === 'osc' && held.endsWith(ESC)) {
            buffer.pending = ESC;
          }
        }
        return;
      }
      index += length;
      // A home survives only the sequences dropped outright - colour, cursor
      // visibility - because those are what a program puts between a home and
      // its erase. Anything that moves or erases decides what the home was.
      const homed = buffer.homed;
      buffer.homed = control.kind === 'ignore' ? homed : control.kind === 'home';
      switch (control.kind) {
        case 'up':
          buffer.row = Math.max(0, buffer.row - Math.max(1, control.count));
          break;
        case 'down':
          // Bounded by the ring: past `maxLines` blank rows every further one
          // pushes out a row that is already blank, so the buffer cannot look
          // any different, and the loop is the whole cost. Measured here on
          // 2026-08-29, ESC[200000B against a full 500-row ring: 87.8ms and
          // 200,000 rows dropped before the clamp, 0.38ms and 500 after. The
          // count is a parameter, so a nine-digit one is four more bytes and
          // minutes of a frozen extension host.
          for (
            let step = 0;
            step < Math.min(Math.max(1, control.count), buffer.maxLines);
            step += 1
          ) {
            newline(buffer);
          }
          break;
        case 'column':
          buffer.col = control.col;
          break;
        case 'home':
          // The row is deliberately not touched here: see `homed`.
          buffer.col = control.col;
          break;
        case 'eraseLine':
          buffer.lines[buffer.row] = '';
          break;
        case 'eraseToEnd':
          buffer.lines[buffer.row] = (buffer.lines[buffer.row] ?? '').slice(0, buffer.col);
          break;
        case 'eraseToStart':
          eraseThroughCursor(buffer);
          break;
        case 'eraseBelow':
          // Home then erase-below is a clear, and it is the ONLY reading of a
          // home this buffer can act on. Without the pairing the erase finds
          // the cursor at the bottom of the ring, deletes nothing, and the
          // killed run's banner stays above it.
          if (homed) {
            eraseAll(buffer);
          } else {
            eraseBelow(buffer);
          }
          break;
        case 'eraseAbove':
          eraseAbove(buffer);
          break;
        case 'eraseAll':
          eraseAll(buffer);
          break;
        default:
          break;
      }
      continue;
    }

    if (char === '\n') {
      flush();
      newline(buffer);
      buffer.col = 0;
      index += 1;
      continue;
    }

    if (char === '\r') {
      flush();
      buffer.col = 0;
      buffer.homed = false;
      index += 1;
      continue;
    }

    // Control characters that are neither ESC nor line movement - BEL from a
    // failed completion, a stray backspace - are dropped rather than printed,
    // because a model reading them learns nothing and pays for them.
    if (char < ' ' && char !== '\t') {
      flush();
      index += 1;
      continue;
    }

    // A whole printable run, taken in one scan. `char` has already failed all
    // four tests above, so `CONTROL` cannot match at `index` itself and the
    // run is never empty; no match at all means the rest of the chunk is
    // printable. Nothing is flushed here on purpose - the next turn of the
    // loop is a control character whose branch flushes, or the loop ends and
    // the flush below does - so this is still exactly one `put` per run, the
    // same count the character-at-a-time version made.
    CONTROL.lastIndex = index;
    const run = CONTROL.exec(data);
    const end = run ? run.index : data.length;
    plain += data.slice(index, end);
    index = end;
  }

  flush();
}

/**
 * The last `count` rows as text, newest last.
 *
 * Trailing blank rows are dropped: a terminal sitting at a fresh prompt has
 * the cursor on an empty row, and handing a model a run of empty lines reads
 * as "the command printed nothing" when it printed plenty. They are dropped
 * BEFORE `count` is applied, which is the part worth stating: a reader asking
 * for the last ten rows of an idle dev server wants ten rows of log, not seven
 * and three blanks.
 *
 * The walk backwards is how it avoids copying the ring to trim its end. It
 * used to spread `buffer.lines` into a new array - 500 strings for a default
 * buffer - and `pop` the blanks off the copy, which is a full copy of the ring
 * on every call to hand back the last hundred rows of it. Finding where the
 * blanks start and slicing once reaches the same rows; the copy `slice` makes
 * is the one the caller needs anyway, and `buffer.lines` is still never
 * mutated here.
 */
export function tail(buffer: TerminalBuffer, count: number): string {
  const lines = buffer.lines;
  const end = lastRow(lines);
  return lines
    .slice(Math.max(0, end - count), end)
    .map((row) => row.replace(/\s+$/, ''))
    .join('\n');
}

/**
 * Where the real rows stop, blank tail excluded. Shared so that `rowCount`
 * counts exactly the rows `tail` would hand back and not one more - two walks
 * of the same array with the same rule is a rule that drifts, and the whole
 * point of `rowCount` is to be compared against `tail`'s output.
 */
function lastRow(lines: readonly string[]): number {
  let end = lines.length;
  while (end > 0 && lines[end - 1].trim() === '') {
    end -= 1;
  }
  return end;
}

/**
 * How many rows are there to hand back at all.
 *
 * Exists so a caller can tell whether the `count` it asked for CUT anything,
 * which `wasTrimmed` does not answer and never did: that one reports the ring
 * dropping rows, and a tail of 20 taken from 60 rows held drops 40 without the
 * ring being involved at all. Reporting that as untrimmed presents a fifth of
 * the output as the whole of it - a claim of completeness nobody established,
 * which is the one thing the wording in `terminalReport.ts` may not do.
 *
 * Latent while every caller asked for `DEFAULT_TAIL_LINES` out of a 500-row
 * ring and reachable only through `read_terminal`'s `lines`. It stopped being
 * latent when the completion message started asking for `NOTIFY_TAIL_LINES`,
 * because that one is unprompted and short by design.
 */
export function rowCount(buffer: TerminalBuffer): number {
  return lastRow(buffer.lines);
}

/** Whether anything has been dropped, so a tail can say so rather than imply completeness. */
export function wasTrimmed(buffer: TerminalBuffer): boolean {
  return buffer.dropped > 0;
}

/**
 * Give up a buffer's text, keeping everything still asked of it.
 *
 * `terminalWatch` holds five commands per terminal and can hand back the text
 * of exactly one of them: `outputOf` returns `commands[commands.length - 1]`
 * and nothing else, and the rows `reports()` builds for the other four are
 * metadata - command line, times, exit code - plus `wasTrimmed`, which is a
 * counter rather than text. So four rings of up to 500 rows each sat in the
 * extension host per terminal, reachable by no code path at all, for as long
 * as the terminal was open. This is what the fifth calls when the sixth
 * arrives.
 *
 * `dropped` is deliberately NOT cleared, and `maxLines` is left alone. The
 * whole promise is that every report comes out exactly as it did before:
 * `trimmed` is built from `wasTrimmed` and from nothing else, so zeroing the
 * counter here would switch "earlier output was dropped" off on precisely the
 * commands where it was true, and a reader would be told a truncated command
 * was complete. That is a worse bug than the memory this saves.
 *
 * The parser state goes too - `pending`, `skipping`, `skipped`, `homed` - and
 * that is a guard rather than a saving. A released buffer is one nothing is
 * writing to any more, because a terminal runs one command at a time and the
 * superseded one's stream has ended; that is the same assumption `onEnd`
 * already matches on. If it is ever wrong, a late chunk should land in a
 * buffer that starts from the top, not in one still holding half an escape
 * sequence from before the release.
 */
export function releaseText(buffer: TerminalBuffer): void {
  buffer.lines = [''];
  buffer.row = 0;
  buffer.col = 0;
  buffer.pending = '';
  buffer.homed = false;
  buffer.skipping = '';
  buffer.skipped = 0;
}
