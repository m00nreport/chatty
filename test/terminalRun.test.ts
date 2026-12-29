import { describe, it, expect } from 'vitest';
import { describeLateEnd, describeRun } from '../src/terminalRun';
import { TERMINAL_LATE_END_TAG } from '../src/terminalNames';
import type { RunFinished, RunOutcome, RunRefusal } from '../src/terminalRun';

/**
 * The half of "run it where I can see it" that needs no editor.
 *
 * Two things are being guarded and only one of them is arithmetic. The other
 * is the wording, which is load-bearing here in a way it usually is not: the
 * answer for a command that has NOT finished is a tail of output that looks
 * exactly like the answer for one that has, and a model reading it will
 * conclude the tests passed unless the sentence above it refuses to let it.
 * `terminalReport.ts` calls that reporting an absence that was never
 * established; this file is where the same rule lands on a running command.
 */

const finished = (over: Partial<Extract<RunOutcome, { kind: 'finished' }>> = {}) =>
  describeRun({
    kind: 'finished',
    id: 3,
    commandLine: 'npm test',
    exitCode: 0,
    text: '12 passed',
    trimmed: false,
    ...over,
  });

const running = (over: Partial<Extract<RunOutcome, { kind: 'running' }>> = {}) =>
  describeRun({
    kind: 'running',
    id: 3,
    commandLine: 'npm run dev',
    text: 'Listening on 4321',
    trimmed: false,
    ...over,
  });

describe('reporting a command that finished', () => {
  it('names the terminal the user watched it in, and the exit code', () => {
    const said = finished();
    expect(said).toContain('VS Code terminal [3]');
    expect(said).toContain('npm test');
    expect(said).toContain('exit 0');
    expect(said).toContain('12 passed');
  });

  it('does not dress a failure up as a pass', () => {
    expect(finished({ exitCode: 1 })).toContain('exit 1');
  });

  /**
   * A rejected `exitCode` is shell integration saying it could not tell. The
   * one answer that must not appear here is `exit 0`, which would be a pass
   * this code invented.
   */
  it('says so when the exit code could not be read', () => {
    const said = finished({ exitCode: undefined });
    expect(said).toContain('exit code unknown');
    expect(said).not.toContain('exit 0');
  });

  it('marks a tail that had its beginning dropped', () => {
    expect(finished({ trimmed: true })).toContain('most recent part of the output only');
  });
});

describe('reporting a command that is still going', () => {
  /**
   * The sentence this whole file exists for. Without it the tail below reads
   * as a result, and a green line at the end of the first seconds of test output
   * is exactly the shape that gets reported to the user as "tests passed".
   */
  it('refuses to let the tail be read as a result', () => {
    const said = running();
    expect(said).toContain('STILL RUNNING');
    expect(said).toContain('not a result');
    expect(said).not.toMatch(/exit \d/);
  });

  it('hands over the id that read_terminal takes, and says not to start it again', () => {
    const said = running();
    expect(said).toContain('read_terminal with id 3');
    expect(said).toContain('Do not start the command again');
  });

  /**
   * The promise that stops the polling. It used to be guarded by a `notifying`
   * flag on the outcome, so the sentence could stay true for a caller that
   * wired no callback; the flag is gone because `LateEndRunner` makes the
   * callback REQUIRED and tsc now keeps what the boolean was asked to.
   */
  it('promises the end, which is what stops the polling', () => {
    expect(running()).toContain('the session that owns this panel is told');
    expect(running()).toContain('rather than polling');
  });

  /**
   * Measured 2026-09-04 with two live subagents, and the reason the sentence
   * names both cases instead of addressing "you". A subagent gets this tool,
   * its run behaves identically, and the completion message lands in the MAIN
   * conversation - `SessionManager` has one input queue and that is the only
   * way back in. The subagent sat through a minute of tool boundaries and
   * reported that nothing arrived.
   *
   * Detection was tried and there is nothing to detect with:
   * `scripts/probe-tool-caller.mjs` found the handler's `extra` identical
   * between a main-thread call and a subagent's except for the per-call
   * `claudecode/toolUseId`.
   */
  it('tells a subagent the message will not reach it, and what to do instead', () => {
    const said = running();
    expect(said).toContain('SUBAGENT');
    expect(said).toContain('will not reach you');
    expect(said).toContain('read_terminal with id 3');
  });

  /**
   * The wait is a constant, and the sentence says it through `describeSpan`
   * rather than dividing by a thousand - so raising it past a minute reads the
   * way every other duration in the extension does.
   */
  it('says how long it waited', () => {
    expect(running()).toContain('after 5s');
  });
});

/**
 * A build is silent for its first ten seconds, and both cases can arrive with
 * nothing in the buffer. "no output" and "nothing happening" are different
 * claims and only the first one has been established.
 */
describe('a command that has printed nothing yet', () => {
  it('says nothing has been printed, in both cases, rather than nothing is happening', () => {
    expect(running({ text: '' })).toContain('(no output yet)');
    expect(finished({ text: '' })).toContain('(no output yet)');
  });

  /**
   * The switch is one click and can be flipped while a run is in flight; the
   * watcher then throws away what it collected, on purpose. Reporting that as
   * "nothing printed yet" would be a claim of absence made in the exact moment
   * the user has told us we may not look - so the two are different values and
   * two different sentences.
   */
  it('does not confuse an unreadable command with a silent one', () => {
    for (const said of [running({ text: undefined }), finished({ text: undefined })]) {
      expect(said).toContain('cannot be read');
      expect(said).toContain('turned off while it ran');
      expect(said).not.toContain('no output yet');
    }
  });
});

describe('refusing to run', () => {
  const reasons: RunRefusal[] = ['switched-off', 'no-shell-integration', 'threw'];

  /**
   * Every refusal has to do two things: say that nothing ran, and leave the
   * model somewhere to go. A refusal that only says no gets retried.
   */
  it('tells the model what happened and what to do instead', () => {
    for (const reason of reasons) {
      const said = describeRun({ kind: 'refused', reason });
      expect(said.length).toBeGreaterThan(40);
      expect(said).toContain('shell tool');
    }
  });

  /**
   * The one refusal that is about a capability rather than a setting, and the
   * only one where "nothing was run" could be doubted: the command was sent
   * nowhere, so the model must not go on to read a terminal for its output.
   */
  it('is explicit that nothing ran when shell integration is missing', () => {
    const said = describeRun({ kind: 'refused', reason: 'no-shell-integration' });
    expect(said).toContain('Nothing was run');
    expect(said).toContain('VS Code terminal');
  });

  it('carries the detail of a throw when there is one', () => {
    const said = describeRun({ kind: 'refused', reason: 'threw', detail: 'task terminal' });
    expect(said).toContain('task terminal');
  });
});

/**
 * The two corner cases a live host found on 2026-08-31, after the unit suite
 * and a first live pass were both green.
 */
describe('what the live host found', () => {
  /**
   * A command of one space is not a command. Sent to the terminal it drew a
   * prompt, and the end event that followed carried an execution object that
   * was NOT the one `executeCommand` returned - so the wait ran its full
   * twenty seconds, answered "STILL RUNNING" about a shell sitting idle, and
   * left that terminal marked busy for the life of the window.
   */
  it('refuses an empty command rather than waiting out the clock on it', () => {
    const said = describeRun({ kind: 'refused', reason: 'empty' });
    expect(said).toContain('empty');
    expect(said).toContain('Nothing was run');
  });

  /**
   * `executeCommand` sends the text exactly as given, so two lines are two
   * commands - that part is fine and is left alone. What broke was the report:
   * one row per command, with a row that contained a newline in the middle of
   * it, so the second half read as a terminal of its own.
   */
  it('keeps a two-line command on one row', () => {
    const said = describeRun({
      kind: 'finished',
      id: 3,
      commandLine: 'echo first\necho second',
      exitCode: 0,
      text: 'first\nsecond',
      trimmed: false,
    });
    const [head] = said.split('\n');
    expect(head).toContain('echo first ; echo second');
    // The OUTPUT keeps its newlines. Only the command line is a row.
    expect(said).toContain('first\nsecond');
  });
});

/**
 * The message the session is sent when a run ends after its tool call has
 * already answered, which is the whole of what the owner reported missing on
 * 2026-09-04: his own shell tool tells the model when a backgrounded command
 * exits, and a VS Code terminal did not.
 *
 * Two audiences read one string and that is what these guard. The MODEL needs
 * the exit code and the output, because it has no other way to see either. The
 * PANEL draws the first line of the body and nothing else, so that line has to
 * be a whole sentence on its own - `fold/user.ts` takes it with `split('\n')[0]`
 * and would otherwise put half a sentence in the transcript.
 */
describe('telling the session a run has ended', () => {
  const lateEnd = (over: Partial<RunFinished> = {}): string =>
    describeLateEnd({
      kind: 'finished',
      id: 3,
      commandLine: 'npm test',
      exitCode: 0,
      text: '12 passed',
      trimmed: false,
      ...over,
    });

  it('is wrapped in the tag the panel folds, spelled once for both sides', () => {
    const said = lateEnd();
    expect(said.startsWith(`<${TERMINAL_LATE_END_TAG}>`)).toBe(true);
    expect(said.endsWith(`</${TERMINAL_LATE_END_TAG}>`)).toBe(true);
  });

  it('says which command, which terminal and with what code', () => {
    const said = lateEnd();
    expect(said).toContain('npm test');
    expect(said).toContain('VS Code terminal [3]');
    expect(said).toContain('exit 0');
    expect(said).toContain('12 passed');
  });

  /** The line the panel draws. Everything after it is for the model only. */
  it('opens with one whole sentence, because that is all the panel shows', () => {
    const [, first] = lateEnd().split('\n');
    expect(first).toContain('finished in VS Code terminal [3]');
    expect(first).toContain('exit 0');
    expect(first.trimEnd().endsWith('.')).toBe(true);
    expect(first).not.toContain('12 passed');
  });

  /**
   * A model that has been sitting through a long turn reads this out of
   * nowhere, and the failure it invites is starting the command again on the
   * belief that something new happened.
   *
   * It must NOT say the reader started it. Caught live on 2026-09-04: a
   * subagent's run ended and this message arrived in the main conversation
   * reading "the command YOU started earlier", about a terminal the main
   * session had never touched. The recipient is always this session and the
   * starter is not, so the sentence covers both.
   */
  it('says the command is not new, without claiming the reader started it', () => {
    const said = lateEnd();
    expect(said).toContain('Nothing new was started');
    expect(said).toContain('or by one of its subagents');
    expect(said).not.toMatch(/command you started/);
  });

  it('does not invent a pass out of an exit code that could not be read', () => {
    const said = lateEnd({ exitCode: undefined });
    expect(said).toContain('exit code unknown');
    expect(said).not.toContain('exit 0');
  });

  /**
   * Reported by the owner on 2026-09-04, watching it push eighty rows of a
   * flooding command into the conversation unbidden - output `read_terminal`
   * had returned seconds earlier. It now carries `NOTIFY_TAIL_LINES`, so the
   * sentence has to say the tail is an end rather than a whole, and where the
   * rest is. `outputOf` marks the shortfall separately, through `trimmed`.
   */
  it('says the output is only an end, and where to get the rest', () => {
    const said = lateEnd();
    expect(said).toContain('Only the end of its output is below');
    expect(said).toContain('read_terminal with id 3');
  });

  /**
   * The switch can go off between the run and its end, which is unbounded -
   * a dev server's waiter lives as long as the session does. The same
   * distinction holds here as everywhere else in this feature: unreadable is
   * not silent.
   */
  it('keeps "cannot be read" apart from "printed nothing"', () => {
    expect(lateEnd({ text: undefined })).toContain('cannot be read');
    expect(lateEnd({ text: '' })).toContain('(no output yet)');
  });
});
