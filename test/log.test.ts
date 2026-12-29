import { describe, it, expect, afterEach } from 'vitest';
import { logError, resetLogSink, setLogSink } from '../src/log';

describe('what a swallowed failure leaves behind', () => {
  afterEach(() => resetLogSink());

  function captured(run: () => void): string[] {
    const lines: string[] = [];
    setLogSink((line) => lines.push(line));
    run();
    return lines;
  }

  it('writes what happened and what caused it', () => {
    const [line] = captured(() => logError('could not rename the session', new Error('EPERM')));
    expect(line).toContain('could not rename the session');
    expect(line).toContain('EPERM');
  });

  it('carries the stack, because a channel shows nothing a console would add', () => {
    // In devtools an Error prints its stack for free. An OutputChannel gets
    // what is written and nothing else, and "could not read the session" with
    // no cause is a sentence nobody can act on.
    const [line] = captured(() => logError('failed', new Error('boom')));
    expect(line).toMatch(/at /);
  });

  it('handles something thrown that is not an Error', () => {
    // A rejected promise can carry anything, and a logger that throws while
    // reporting a failure turns a handled problem into an unhandled one.
    const lines = captured(() => {
      logError('odd', 'just a string');
      logError('odder', undefined);
      logError('oddest', { code: 42 });
    });
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain('just a string');
    expect(lines[1]).toContain('undefined');
  });

  it('stamps each line, so two failures minutes apart are not one event', () => {
    const [line] = captured(() => logError('x', new Error('y')));
    expect(line).toMatch(/^\[\d{4}-\d{2}-\d{2}T[\d:.]+Z\]/);
  });

  it('indents the cause under its heading rather than running the two together', () => {
    const [line] = captured(() => logError('heading', new Error('cause')));
    const [first, second] = line.split('\n');
    expect(first).not.toMatch(/^\s/);
    expect(second).toMatch(/^ {4}/);
  });

  it('goes back to the console when nothing has installed a sink', () => {
    // The window before `activate` runs, and every test that does not care.
    // Silently dropping those would be worse than the console: it is where
    // they went before this file existed.
    resetLogSink();
    expect(() => logError('no sink yet', new Error('still readable'))).not.toThrow();
  });
});
