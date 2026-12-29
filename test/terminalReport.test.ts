import { describe, it, expect } from 'vitest';
import { describeOutput, describeTerminals, oneLine } from '../src/terminalReport';
import type { TerminalOutput, TerminalReport } from '../src/terminalReport';

const NOW = 1_700_000_000_000;

function terminal(over: Partial<TerminalReport> = {}): TerminalReport {
  return {
    id: 1,
    name: 'bash',
    cwd: 'c:\\m00nsolutions\\claude-code-companion',
    opaque: false,
    commands: [],
    ...over,
  };
}

function command(over: Partial<TerminalReport['commands'][number]> = {}) {
  return {
    commandLine: 'npm run dev',
    cwd: 'c:\\m00nsolutions\\claude-code-companion',
    startedAt: NOW - 240_000,
    running: true,
    trimmed: false,
    ...over,
  };
}

describe('how long a command has been up', () => {
  it('says both units, because an hour and a half is not "2h"', () => {
    // The rule the whole file is written to: how long something has been
    // running is the evidence the "is a dev server already up" decision is
    // made on, and a single rounded unit overstated it by up to 29 minutes.
    const text = describeTerminals(
      [terminal({ commands: [command({ startedAt: NOW - 5_370_000 })] })],
      NOW
    );
    expect(text).toContain('started 1h 29m ago');
  });

  it('never leaves the duration blank when a clock disagrees with itself', () => {
    // A command that reports finishing after `now` is two clocks disagreeing,
    // not a negative span. Saying nothing there would render the sentence as
    // "(ran 6s, finished  ago)".
    const text = describeTerminals(
      [
        terminal({
          commands: [command({ running: false, startedAt: NOW - 1_000, endedAt: NOW + 5_000 })],
        }),
      ],
      NOW
    );
    expect(text).toContain('(ran 6s, finished <1s ago)');
  });
});

describe('what is running', () => {
  it('says so plainly when there are no terminals at all', () => {
    expect(describeTerminals([], NOW)).toBe('No terminals are open in this window.');
  });

  it('names the running command, where it runs and how long it has run', () => {
    const text = describeTerminals([terminal({ commands: [command()] })], NOW);
    expect(text).toContain('RUNNING  npm run dev');
    expect(text).toContain('started 4m ago');
    expect(text).toContain('c:\\m00nsolutions\\claude-code-companion');
  });

  it('gives the exit code of something that finished', () => {
    const text = describeTerminals(
      [
        terminal({
          commands: [
            command({
              commandLine: 'npm test',
              running: false,
              endedAt: NOW - 60_000,
              exitCode: 1,
            }),
          ],
        }),
      ],
      NOW
    );
    expect(text).toContain('exit 1  npm test');
    expect(text).toContain('finished 1m ago');
  });

  it('distinguishes an unknown exit code from a zero one', () => {
    // Measured: `exitCode` is undefined when the user pressed ctrl+c, among
    // other cases. Printing that as 0 would report a killed command as a
    // successful one.
    const text = describeTerminals(
      [
        terminal({
          commands: [command({ running: false, endedAt: NOW, exitCode: undefined })],
        }),
      ],
      NOW
    );
    expect(text).toContain('exit code unknown');
    expect(text).not.toContain('exit 0');
  });

  it('puts the newest command first, because that is what the question is about', () => {
    const text = describeTerminals(
      [
        terminal({
          commands: [
            command({ commandLine: 'npm install', running: false, endedAt: NOW - 300_000, exitCode: 0 }),
            command({ commandLine: 'npm run dev' }),
          ],
        }),
      ],
      NOW
    );
    expect(text.indexOf('npm run dev')).toBeLessThan(text.indexOf('npm install'));
  });

  it('says when output was trimmed rather than implying it is complete', () => {
    const text = describeTerminals([terminal({ commands: [command({ trimmed: true })] })], NOW);
    expect(text).toContain('only the most recent lines were kept');
  });

  it('says a terminal is idle when it really is one we have watched throughout', () => {
    expect(describeTerminals([terminal()], NOW)).toContain('nothing has run in it');
  });
});

describe('the terminals we cannot see into', () => {
  /**
   * The measured case: after `Developer: Reload Window` three live shells sat
   * on screen with `exitStatus=running`, and twenty seconds of watching
   * produced zero events. Reporting that as "nothing is running" is the exact
   * belief that makes a second dev server get started.
   */
  it('never claims an opaque terminal is idle', () => {
    const text = describeTerminals([terminal({ opaque: true })], NOW);
    expect(text).not.toContain('nothing has run in it');
    expect(text).toContain('already open before this window started');
  });

  it('tells the model to ask rather than assume the port is free', () => {
    const text = describeTerminals([terminal({ opaque: true })], NOW);
    expect(text).toContain('Ask the user before starting');
  });

  it('counts them, and still lists the ones it does know about', () => {
    const text = describeTerminals(
      [
        terminal({ id: 1, commands: [command()] }),
        terminal({ id: 2, opaque: true }),
        terminal({ id: 3, opaque: true }),
      ],
      NOW
    );
    expect(text).toContain('3 terminals open');
    expect(text).toContain('2 terminals were already open');
    expect(text).toContain('RUNNING  npm run dev');
  });

  it('gets the grammar right for exactly one', () => {
    const text = describeTerminals([terminal({ opaque: true })], NOW);
    expect(text).toContain('1 terminal open');
    expect(text).toContain('1 terminal was already open');
  });
});

describe('reading a terminal', () => {
  const output = (over: Partial<TerminalOutput> = {}): TerminalOutput => ({
    commandLine: 'npm run dev',
    text: 'ready in 412 ms',
    trimmed: false,
    startedAt: NOW - 90_000,
    ...over,
  });

  it('returns the text under the command it belongs to', () => {
    const text = describeOutput(output(), 1, [], NOW);
    expect(text).toContain('`npm run dev`');
    expect(text).toContain('ready in 412 ms');
  });

  /**
   * The defect this pair was written for, reported 2026-09-04. `run_in_terminal`
   * gives up after `RUN_WAIT_MS` and sends the model here for the rest, and
   * "Output of `npm test`:" is equally true of a suite that passed, one that
   * failed and one still on its third file - so the only thing left to read the
   * answer by was the tail, which is the inference this whole feature forbids.
   */
  it('says a command is still running, and refuses the tail as a result', () => {
    const text = describeOutput(output({ commandLine: 'npm test' }), 1, [], NOW);
    expect(text).toContain('STILL RUNNING');
    expect(text).toContain('started 1m 30s ago');
    expect(text).toContain('not a result');
    expect(text).not.toMatch(/exit \d/);
  });

  it('says a command finished, with its exit code and how long it took', () => {
    const text = describeOutput(
      output({ commandLine: 'npm test', endedAt: NOW - 30_000, exitCode: 1 }),
      1,
      [],
      NOW
    );
    // The same spelling `run_in_terminal` uses, from the shared
    // `terminalName` - the two answers said `terminal [1]` and `VS Code
    // terminal [1]` about one terminal, in a turn that reads both.
    expect(text).toContain('finished in VS Code terminal [1]');
    expect(text).toContain('exit 1');
    expect(text).toContain('after 1m');
    expect(text).toContain('30s ago');
    expect(text).not.toContain('STILL RUNNING');
  });

  /** An end with no code is shell integration saying it could not tell. */
  it('does not invent a pass for a finished command with no exit code', () => {
    const text = describeOutput(output({ endedAt: NOW }), 1, [], NOW);
    expect(text).toContain('exit code unknown');
    expect(text).not.toContain('exit 0');
  });

  it('says the output was cut rather than presenting a tail as the whole', () => {
    const text = describeOutput(output({ commandLine: 'x', text: 'tail', trimmed: true }), 1, [], NOW);
    expect(text).toContain('most recent part of the output only');
  });

  it('distinguishes "nothing printed yet" from "nothing to read"', () => {
    const text = describeOutput(output({ text: '' }), 1, [], NOW);
    expect(text).toContain('no output yet');
  });

  it('lists what ids do exist when the one asked for does not', () => {
    const text = describeOutput(undefined, 9, [terminal({ id: 1 }), terminal({ id: 2 })], NOW);
    expect(text).toContain('No terminal 9');
    expect(text).toContain('1, 2');
  });

  it('answers "cannot be read" for an opaque terminal, never "no output"', () => {
    const text = describeOutput(undefined, 1, [terminal({ id: 1, opaque: true })], NOW);
    expect(text).toContain('cannot be read');
    expect(text).toContain('re-run the command');
    expect(text).not.toMatch(/Nothing has run/);
  });

  it('says nothing has run only for a terminal watched since it opened', () => {
    const text = describeOutput(undefined, 1, [terminal({ id: 1, opaque: false })], NOW);
    expect(text).toContain('Nothing has run in terminal 1');
  });
});

describe('a command line that is not one line', () => {
  /**
   * Measured in a live host: a model sent two lines, `executeCommand` ran
   * both - which is right - and the list then broke across rows in the middle
   * of itself, so the second line read as a terminal of its own.
   */
  it('collapses it to one row without touching what ran', () => {
    expect(oneLine('echo one\necho two')).toBe('echo one ; echo two');
    expect(oneLine('  npm test  ')).toBe('npm test');
    expect(oneLine('npm test')).toBe('npm test');
  });
});
