import { describe, it, expect, vi } from 'vitest';
import { TERMINAL_OUTPUT_TOOL, TERMINAL_RUN_TOOL, TERMINALS_TOOL } from '../src/terminalNames';

/**
 * The SDK's factories are stood in for and the handlers captured, the way
 * `test/planTool.test.ts` does it: a handler is a plain async function taking
 * the model's arguments, and nothing else about the SDK is involved.
 */
type Handler = (args: Record<string, unknown>) => Promise<{ content: { text: string }[] }>;

const captured = new Map<string, { handler: Handler }>();

vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  createSdkMcpServer: (config: unknown) => ({ type: 'sdk', ...(config as object) }),
  tool: (name: string, _description: string, _schema: unknown, handler: Handler) => {
    captured.set(name, { handler });
    return { name };
  },
}));

import { createTerminalServer } from '../src/terminalTool';
import { createBuffer, tail, write } from '../src/terminalOutput';
import type { TerminalOutput } from '../src/terminalReport';
import type { RunOutcome, Terminals } from '../src/terminalRun';

/**
 * A real buffer behind the tool, not a stub answer.
 *
 * The defect this file exists for lives in the seam between the handler's
 * argument handling and `tail`'s arithmetic, so a stub that ignored `lines`
 * would pass either way.
 */
function terminalWith(...rows: string[]) {
  const buffer = createBuffer();
  write(buffer, rows.join('\r\n') + '\r\n');
  const asked: number[] = [];
  const outputOf = (id: number, lines: number): TerminalOutput | undefined => {
    asked.push(lines);
    if (id !== 1) {
      return undefined;
    }
    return {
      commandLine: 'npm run dev',
      text: tail(buffer, lines),
      trimmed: false,
      // Still going, which is the state a stub reaching for a dev server
      // should be in. The finished case is `finishedTerminal` below.
      startedAt: Date.now() - 5_000,
    };
  };
  return { asked, outputOf };
}

/** A runner that records what it was asked to run and answers as told. */
function runnerAnswering(outcome: RunOutcome) {
  const ran: string[] = [];
  return {
    ran,
    run: async (commandLine: string) => {
      ran.push(commandLine);
      return outcome;
    },
  };
}

const idle: RunOutcome = { kind: 'refused', reason: 'switched-off' };

/**
 * A source that answers nothing, with the one member under test replaced.
 *
 * The server needs all three members whichever tool is being driven, and
 * spelling the other two out at each call site is how the stub for a member
 * nobody exercises ends up saying something.
 */
function stubTerminals(over: Partial<Terminals> = {}): Terminals {
  return { reports: () => [], outputOf: () => undefined, run: async () => idle, ...over };
}

/** Build the server, then call the read tool the way the model would. */
async function read(args: Record<string, unknown>, source: ReturnType<typeof terminalWith>) {
  createTerminalServer(stubTerminals({ outputOf: source.outputOf }));
  const result = await captured.get(TERMINAL_OUTPUT_TOOL)!.handler(args);
  return result.content[0].text;
}

/** The same for the run tool: build the server, call it the way the model would. */
async function run(args: Record<string, unknown>, runner: ReturnType<typeof runnerAnswering>) {
  createTerminalServer(stubTerminals({ run: runner.run }));
  const result = await captured.get(TERMINAL_RUN_TOOL)!.handler(args);
  return result.content[0].text;
}

describe('the tools the model is offered', () => {
  it('registers all three under the names the permission rules use', () => {
    createTerminalServer(stubTerminals());
    expect(captured.has(TERMINALS_TOOL)).toBe(true);
    expect(captured.has(TERMINAL_OUTPUT_TOOL)).toBe(true);
    expect(captured.has(TERMINAL_RUN_TOOL)).toBe(true);
  });
});

describe('running a command where the user can see it', () => {
  it('passes the command line through untouched', async () => {
    const runner = runnerAnswering({
      kind: 'finished',
      id: 2,
      commandLine: 'npm test',
      exitCode: 0,
      text: 'ok',
      trimmed: false,
    });
    const said = await run({ command: 'npm test' }, runner);
    expect(runner.ran).toEqual(['npm test']);
    expect(said).toContain('exit 0');
  });

  /**
   * The one answer the model must not read as a result. The tool is the seam
   * where a still-running command turns into text, so the sentence that says
   * so is checked here as well as in `terminalRun.test.ts` - it is the whole
   * reason a wait of a few seconds is allowed to give up.
   */
  it('says outright that a command still going is not a result', async () => {
    const runner = runnerAnswering({
      kind: 'running',
      id: 4,
      commandLine: 'npm run dev',
      text: 'ready in 300ms',
      trimmed: false,
    });
    const said = await run({ command: 'npm run dev' }, runner);
    expect(said).toContain('STILL RUNNING');
    expect(said).toContain('the session that owns this panel is told');
    expect(said).toContain('read_terminal with id 4');
  });

  /**
   * A model that sends a number, or nothing, must not reach the runner with
   * `undefined` spelled as a command. `String()` at the boundary is the same
   * shape as the `lines` clamp above: the schema is what the SDK validates,
   * and the handler is what actually runs.
   */
  it('never hands the runner anything but a string', async () => {
    const runner = runnerAnswering(idle);
    await run({ command: 42 }, runner);
    expect(runner.ran).toEqual(['42']);
  });
});

describe('how many lines the model asked for', () => {
  it('takes a count it can use', async () => {
    const source = terminalWith('one', 'two', 'three');
    expect(await read({ id: 1, lines: 2 }, source)).toContain('two\nthree');
    expect(source.asked).toEqual([2]);
  });

  it('falls back to the default when the field is left out', async () => {
    const source = terminalWith('one', 'two', 'three');
    await read({ id: 1 }, source);
    expect(source.asked).toEqual([80]);
  });

  it('does NOT turn a full terminal into "no output yet" for lines: 0', async () => {
    // The reported shape: a model reads "how many lines" and sends 0 meaning
    // "no limit". `typeof 0 === 'number'` passed the old guard, so 0 reached
    // `tail`, which slices past the last row and returns ''. `describeOutput`
    // is then holding a truthy result with empty text and answers "(no output
    // yet)" - an absence never established, over a terminal with three rows in
    // it. Measured against the real `tail` on 2026-08-29: count 80 gave all
    // three rows, count 0 gave ''.
    const source = terminalWith('one', 'two', 'three');
    const text = await read({ id: 1, lines: 0 }, source);
    expect(text).not.toContain('no output yet');
    expect(text).toContain('one\ntwo\nthree');
    expect(source.asked).toEqual([80]);
  });

  it('does the same for a negative count, which empties the slice too', async () => {
    const source = terminalWith('one', 'two', 'three');
    const text = await read({ id: 1, lines: -5 }, source);
    expect(text).not.toContain('no output yet');
    expect(text).toContain('one\ntwo\nthree');
    expect(source.asked).toEqual([80]);
  });

  it('rounds a fractional count down rather than handing it to slice', async () => {
    const source = terminalWith('one', 'two', 'three');
    await read({ id: 1, lines: 2.7 }, source);
    expect(source.asked).toEqual([2]);
  });

  it('lets Infinity mean everything, since the ring already bounds it', async () => {
    const source = terminalWith('one', 'two', 'three');
    expect(await read({ id: 1, lines: Infinity }, source)).toContain('one\ntwo\nthree');
  });

  it('still says "no output yet" when the command really printed nothing', async () => {
    // The other half of the same distinction: the empty answer has to survive,
    // or the fix above would have replaced one wrong answer with another.
    const source = terminalWith();
    expect(await read({ id: 1, lines: 20 }, source)).toContain('no output yet');
  });
});

/**
 * The seam the 2026-09-04 report landed on. `run_in_terminal` gives up after
 * `RUN_WAIT_MS` and points here, so what a source knows about the end of a
 * command has to survive the trip through the tool - it was being dropped at
 * `outputOf`, and the wording above it could not have said so if it wanted to.
 */
describe('whether the command has finished', () => {
  it('carries an exit code from the source through to what the model reads', async () => {
    const now = Date.now();
    createTerminalServer(
      stubTerminals({
        outputOf: () => ({
          commandLine: 'npm test',
          text: '12 passed',
          trimmed: false,
          startedAt: now - 42_000,
          endedAt: now - 1_000,
          exitCode: 1,
        }),
      })
    );
    const result = await captured.get(TERMINAL_OUTPUT_TOOL)!.handler({ id: 1 });
    const said = result.content[0].text;
    expect(said).toContain('finished in VS Code terminal [1]');
    expect(said).toContain('exit 1');
    expect(said).toContain('12 passed');
  });

  it('says a command with no end time is still going, not that it passed', async () => {
    const said = await read({ id: 1, lines: 20 }, terminalWith('one'));
    expect(said).toContain('STILL RUNNING');
    expect(said).not.toMatch(/exit \d/);
  });
});
