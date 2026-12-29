import { describe, expect, it } from 'vitest';
import { finishQueued, type Finishable } from '../webview-ui/src/motionOnReturn';

const animation = (endTime: unknown, refuses = false) => {
  const made = {
    finished: false,
    effect: { getComputedTiming: () => ({ endTime }) },
    finish() {
      if (refuses) {
        throw new Error('InvalidStateError');
      }
      made.finished = true;
    },
  };
  return made;
};

/**
 * VS Code draws no frames for a hidden tab, so every animation started there
 * waits and they all play in the first frame back. That frame puts them at
 * their end instead.
 */
describe('motion queued while the tab was hidden', () => {
  it('ends every animation that has an end', () => {
    const slides = [animation(240), animation(400)];
    expect(finishQueued(slides)).toBe(2);
    expect(slides.every((slide) => slide.finished)).toBe(true);
  });

  it('leaves one that runs forever, which finish() would refuse', () => {
    const spinner = animation(Infinity);
    expect(finishQueued([spinner])).toBe(0);
    expect(spinner.finished).toBe(false);
  });

  it('skips one with no effect or no numeric end', () => {
    const bare: Finishable = { effect: null, finish: () => undefined };
    expect(finishQueued([bare, animation(undefined)])).toBe(0);
  });

  it('carries on past one that refuses', () => {
    const rest = animation(240);
    expect(finishQueued([animation(240, true), rest])).toBe(1);
    expect(rest.finished).toBe(true);
  });
});
