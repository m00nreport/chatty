import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createStreamBuffer } from '../webview-ui/src/session/streamBuffer';
import { FADE_MS } from '../webview-ui/src/session/fade';
import { revealLimit } from '../webview-ui/src/session/revealLimit';

/**
 * The streamed text, run rather than read.
 *
 * The pacing itself belongs to `test/typewriter.test.ts`; what is checked here
 * is the part that moved out of React - that a reveal notifies subscribers,
 * that `read()` is stable between reveals (or `useSyncExternalStore` loops),
 * and that a reset with nothing to clear wakes nobody. That last one matters
 * because `App.tsx` resets the thinking buffer on EVERY reply delta.
 *
 * `vi.runOnlyPendingTimers` rather than a hand-built clock: it runs what is
 * currently due and not what those runs schedule, which is exactly one reveal
 * per call. The buffer then needs no injected timer seam of its own.
 */
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

/** Reveal everything, one paced step at a time. */
function drain() {
  let guard = 0;
  while (vi.getTimerCount() > 0 && guard < 200) {
    vi.runOnlyPendingTimers();
    guard += 1;
  }
}

describe('createStreamBuffer', () => {
  it('reveals nothing until the timer runs', () => {
    const out = createStreamBuffer();
    out.push('hello');
    expect(out.read()).toBe('');
    vi.runOnlyPendingTimers();
    // Three characters, not five: `releaseCount` has a floor of 3 and 'hello'
    // is above the go-straight-out threshold. The pacing is typewriter.test.ts's.
    expect(out.read()).toBe('hel');
  });

  it('returns the same string between reveals', () => {
    const out = createStreamBuffer();
    out.push('abc');
    vi.runOnlyPendingTimers();
    expect(out.read()).toBe(out.read());
  });

  it('tells subscribers once per reveal', () => {
    const out = createStreamBuffer();
    let woken = 0;
    out.subscribe(() => {
      woken += 1;
    });
    out.push('abc');
    expect(woken).toBe(0);
    vi.runOnlyPendingTimers();
    expect(woken).toBe(1);
  });

  it('drains a burst over several reveals rather than in one', () => {
    const out = createStreamBuffer();
    out.push('x'.repeat(60));
    vi.runOnlyPendingTimers();
    const first = out.read().length;
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(60);
    drain();
    expect(out.read()).toBe('x'.repeat(60));
  });

  it('keeps text pushed while a reveal is already scheduled', () => {
    const out = createStreamBuffer();
    out.push('one ');
    out.push('two ');
    out.push('three');
    drain();
    expect(out.read()).toBe('one two three');
  });

  it('reset clears what is shown and what is still waiting', () => {
    const out = createStreamBuffer();
    out.push('x'.repeat(60));
    vi.runOnlyPendingTimers();
    out.reset();
    expect(out.read()).toBe('');
    drain();
    // Nothing left to reveal, so the discarded remainder never appears.
    expect(out.read()).toBe('');
  });

  it('reset wakes subscribers when it cleared something', () => {
    const out = createStreamBuffer();
    let woken = 0;
    out.push('abc');
    vi.runOnlyPendingTimers();
    out.subscribe(() => {
      woken += 1;
    });
    out.reset();
    expect(woken).toBe(1);
  });

  it('reset wakes nobody when there was nothing to clear', () => {
    const out = createStreamBuffer();
    let woken = 0;
    out.subscribe(() => {
      woken += 1;
    });
    out.reset();
    out.reset();
    expect(woken).toBe(0);
  });

  it('a dropped subscriber is not called again', () => {
    const out = createStreamBuffer();
    let woken = 0;
    const drop = out.subscribe(() => {
      woken += 1;
    });
    drop();
    out.push('abc');
    vi.runOnlyPendingTimers();
    expect(woken).toBe(0);
  });

  it('dispose stops the pending reveal', () => {
    const out = createStreamBuffer();
    out.push('x'.repeat(60));
    vi.runOnlyPendingTimers();
    out.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('starts a new reveal after a reset, from empty', () => {
    const out = createStreamBuffer();
    out.push('first');
    vi.runOnlyPendingTimers();
    out.reset();
    out.push('second');
    drain();
    expect(out.read()).toBe('second');
  });
});

/**
 * Where and when each reveal landed, which the fade on new text is drawn from
 * (`session/fade.ts`), and the handover to the finished reply. The clock is
 * passed in, so the times are the test's own.
 */
describe('fading and handOff', () => {
  it('records where each reveal began and when', () => {
    let clock = 100;
    const out = createStreamBuffer(() => clock);
    out.push('x'.repeat(30));
    vi.runOnlyPendingTimers();
    clock = 120;
    vi.runOnlyPendingTimers();
    const shownFirst = out.fading()[1]!.from;
    expect(out.fading()).toEqual([
      { from: 0, since: 100 },
      { from: shownFirst, since: 120 },
    ]);
    expect(shownFirst).toBeGreaterThan(0);
  });

  it('forgets reveals once they are two fades old', () => {
    let clock = 0;
    const out = createStreamBuffer(() => clock);
    out.push('x'.repeat(60));
    vi.runOnlyPendingTimers();
    clock = 2 * FADE_MS + 1;
    vi.runOnlyPendingTimers();
    expect(out.fading().map((reveal) => reveal.since)).toEqual([2 * FADE_MS + 1]);
  });

  it('hands over what was shown, and nothing once reset', () => {
    let clock = 10;
    const out = createStreamBuffer(() => clock);
    expect(out.handOff()).toBeUndefined();
    out.push('hello there');
    vi.runOnlyPendingTimers();
    clock = 50;
    const handoff = out.handOff()!;
    expect(handoff.shown).toBe(out.read());
    expect(handoff.reveals).toEqual([{ from: 0, since: 10 }]);
    expect(handoff.at).toBe(50);
    out.reset();
    expect(out.fading()).toEqual([]);
    expect(out.handOff()).toBeUndefined();
    // The handoff is a snapshot: the reset did not empty it.
    expect(handoff.reveals).toEqual([{ from: 0, since: 10 }]);
  });
});

/**
 * A buffer given a limit reveals up to it and waits there. The reply's limit
 * is `revealLimit` (its own tests); a plain one shows the mechanism.
 */
describe('a limit', () => {
  /** Reveals up to the last space: whole words only. */
  const words = (text: string) => text.lastIndexOf(' ') + 1;

  it('reveals up to it and no further', () => {
    const out = createStreamBuffer(undefined, words);
    out.push('one two thr');
    drain();
    expect(out.read()).toBe('one two ');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('lets the held text out on the push that completes it', () => {
    const out = createStreamBuffer(undefined, words);
    out.push('one two thr');
    drain();
    out.push('ee ');
    drain();
    expect(out.read()).toBe('one two three ');
  });

  it('never shows a half-written bold, fed a word at a time like a real reply', () => {
    const out = createStreamBuffer(undefined, revealLimit);
    const seen: string[] = [];
    out.subscribe(() => seen.push(out.read()));
    for (const word of 'Here is **the answer**, arriving a few characters at a time.'.split(' ')) {
      out.push(seen.length === 0 && word === 'Here' ? word : ' ' + word);
      vi.runOnlyPendingTimers();
    }
    drain();
    expect(seen.filter((text) => (text.match(/\*\*/g) ?? []).length % 2 === 1)).toEqual([]);
    expect(seen.at(-1)).toBe('Here is **the answer**, arriving a few characters at a ');
  });

  it('hands over only what was shown', () => {
    const out = createStreamBuffer(() => 0, words);
    out.push('one tw');
    drain();
    expect(out.handOff()?.shown).toBe('one ');
  });
});

/**
 * The boolean the live strip reads instead of the reply's text, so that a
 * revealed character does not re-render it. Whitespace does not count - that
 * rule used to live in `liveHeading`, which asked `reply.trim().length > 0`.
 */
describe('hasText', () => {
  it('is false before anything is revealed, even once pushed', () => {
    const out = createStreamBuffer();
    expect(out.hasText()).toBe(false);
    out.push('the answer');
    expect(out.hasText()).toBe(false);
  });

  it('becomes true once a non-space character is on screen', () => {
    const out = createStreamBuffer();
    out.push('the answer');
    vi.runOnlyPendingTimers();
    expect(out.hasText()).toBe(true);
  });

  it('stays false for whitespace alone', () => {
    const out = createStreamBuffer();
    out.push('  \n\t  \n   ');
    drain();
    expect(out.read().length).toBeGreaterThan(0);
    expect(out.hasText()).toBe(false);
  });

  it('turns true when real text follows the whitespace', () => {
    const out = createStreamBuffer();
    out.push('   ');
    drain();
    expect(out.hasText()).toBe(false);
    out.push('now something');
    drain();
    expect(out.hasText()).toBe(true);
  });

  it('goes back to false on reset', () => {
    const out = createStreamBuffer();
    out.push('the answer');
    drain();
    expect(out.hasText()).toBe(true);
    out.reset();
    expect(out.hasText()).toBe(false);
  });

  it('stays the same reference-free answer between reveals', () => {
    // `useSyncExternalStore` calls this as its snapshot, so it must not change
    // between reveals that added nothing.
    const out = createStreamBuffer();
    out.push('a');
    drain();
    expect(out.hasText()).toBe(out.hasText());
  });
});
