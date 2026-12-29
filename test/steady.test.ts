import { describe, expect, it } from 'vitest';
import { steadyNext } from '../webview-ui/src/session/steady';

/**
 * The live strip's heading and line, held long enough to read. Measured on a
 * recorded Code Mode burst by `scripts/probe-row-motion.mjs --replay`: the
 * heading changed every few milliseconds and its entrance never finished.
 */
describe('a steady value', () => {
  const HOLD = 400;

  it('shows the first value at once', () => {
    expect(steadyNext(undefined, 'Thinking', 1, 0, HOLD)).toEqual({ shown: { key: 'Thinking', value: 1, since: 0 } });
  });

  it('lets an update of the same thing straight through', () => {
    const { shown } = steadyNext(undefined, 'line-1', 'a thought', 0, HOLD);
    const next = steadyNext(shown, 'line-1', 'a thought growing', 10, HOLD);
    expect(next.shown).toEqual({ key: 'line-1', value: 'a thought growing', since: 0 });
    expect(next.wakeAt).toBeUndefined();
    expect(steadyNext(next.shown, 'line-1', 'a thought growing', 20, HOLD).shown, 'same object when nothing changed').toBe(next.shown);
  });

  it('holds what is shown until it has been up long enough, then shows the newest', () => {
    const { shown } = steadyNext(undefined, 'Running Bash', 'Running Bash', 0, HOLD);
    const early = steadyNext(shown, 'Thinking', 'Thinking', 30, HOLD);
    expect(early.shown).toBe(shown);
    expect(early.wakeAt).toBe(HOLD);
    // What changed again in between is skipped, not queued.
    const due = steadyNext(early.shown, 'Running Read', 'Running Read', HOLD, HOLD);
    expect(due.shown).toEqual({ key: 'Running Read', value: 'Running Read', since: HOLD });
  });

  it('never leaves a value that came back within the hold', () => {
    // Running Read, Thinking, Running Read: what a Code Mode run of calls does.
    const { shown } = steadyNext(undefined, 'Running Read', 0, 0, HOLD);
    const away = steadyNext(shown, 'Thinking', 0, 20, HOLD);
    const back = steadyNext(away.shown, 'Running Read', 0, 40, HOLD);
    expect(back.shown).toBe(shown);
    expect(back.wakeAt).toBeUndefined();
  });
});

