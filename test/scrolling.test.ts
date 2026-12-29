import { describe, it, expect } from 'vitest';
import { nextScrollState, scrollToOpened } from '../webview-ui/src/scrolling';

/** A scroller 500 tall showing 500 of content: at the bottom, nothing to scroll. */
const at = (scrollTop: number, scrollHeight = 1000, clientHeight = 500) => ({
  scrollTop,
  scrollHeight,
  clientHeight,
});

const following = { following: true, lastTop: 500 };
const away = { following: false, lastTop: 100 };

describe('nextScrollState', () => {
  it('keeps following while sitting at the bottom', () => {
    expect(nextScrollState(following, at(500)).following).toBe(true);
  });

  it('stops following when the reader moves up', () => {
    expect(nextScrollState(following, at(100)).following).toBe(false);
  });

  it('does NOT stop following when the content grows underneath', () => {
    // The bug this exists for. A reply streaming in raises scrollHeight while
    // scrollTop stays put, so the distance to the bottom grows without the
    // reader moving. Read as "they scrolled away", following stops - and never
    // resumes, because every attempt to scroll down races the next chunk.
    const grown = nextScrollState(following, at(500, 2000));
    expect(grown.following).toBe(true);
  });

  it('resumes the moment the bottom is reached again', () => {
    expect(nextScrollState(away, at(500)).following).toBe(true);
  });

  it('resumes even if the last move was upward, as long as it ends at the bottom', () => {
    // Overshooting downward then settling is one gesture, not two decisions.
    expect(nextScrollState({ following: false, lastTop: 900 }, at(500)).following).toBe(true);
  });

  it('stays away while the reader is still above and not moving', () => {
    expect(nextScrollState(away, at(100)).following).toBe(false);
  });

  it('ignores a sub-pixel wobble as movement', () => {
    // Fractional scroll positions would otherwise report a scroll upward that
    // nobody performed.
    expect(nextScrollState(following, at(499.6, 2000)).following).toBe(true);
  });

  it('remembers where the scroller was, for the next comparison', () => {
    expect(nextScrollState(following, at(123, 2000)).lastTop).toBe(123);
  });

  it('follows a short conversation that cannot scroll at all', () => {
    expect(nextScrollState(away, at(0, 300, 500)).following).toBe(true);
  });
});

/**
 * What the Jump-to-bottom button is drawn from, and the one property that
 * makes drawing it cheap.
 *
 * The value lives in a `useRef` on purpose: the scroll handler runs many times
 * a frame while a wheel is turning, and a `setState` there would re-render the
 * whole transcript per frame. So `App.tsx` compares before assigning and
 * writes the state ONLY when the boolean flips. That is only worth doing if
 * flips are rare - which is what this pins.
 */
describe('how often following actually flips', () => {
  it('flips twice over a whole journey up and back, not once per event', () => {
    // A wheel dragged up over eight events, held still for three, then flung
    // back to the bottom. Twenty-two states, two changes.
    const journey = [500, 460, 400, 340, 280, 220, 160, 100, 60, 60, 60, 60, 500];
    let state = { following: true, lastTop: 500 };
    let flips = 0;
    for (const top of journey) {
      const next = nextScrollState(state, at(top));
      if (next.following !== state.following) {
        flips += 1;
      }
      state = next;
    }
    expect(flips).toBe(2);
    expect(state.following).toBe(true);
  });

  it('does not flip at all while a reply streams under a reader at the bottom', () => {
    // The case that would make the button blink on and off through an answer:
    // scrollHeight climbing while scrollTop is pinned by the follow effect.
    let state = { following: true, lastTop: 500 };
    let flips = 0;
    for (let height = 1000; height < 4000; height += 120) {
      // The follow effect keeps the scroller at the bottom as it grows.
      const next = nextScrollState(state, at(height - 500, height));
      if (next.following !== state.following) {
        flips += 1;
      }
      state = next;
    }
    expect(flips).toBe(0);
  });

  // Asked on a change of size, not only on a scroll event: a fold closed with
  // the reader at the top leaves nothing to scroll and moves nothing, and the
  // jump button stayed (reported 2026-11-30).
  it('resumes when the room to scroll goes without the reader moving', () => {
    const away = { following: false, lastTop: 0 };
    expect(nextScrollState(away, { scrollTop: 0, scrollHeight: 840, clientHeight: 840 }).following).toBe(true);
    expect(nextScrollState(away, { scrollTop: 0, scrollHeight: 973, clientHeight: 840 }).following, 'not while there is room').toBe(false);
  });
});

describe('scrollToOpened', () => {
  const view = 500;

  it('leaves a row that fits where it was pressed', () => {
    expect(scrollToOpened({ top: 300, bottom: 480, view })).toBe(0);
  });

  it('brings in the end of one that does not, and no more', () => {
    expect(scrollToOpened({ top: 450, bottom: 600, view })).toBe(108);
  });

  it('gives half the panel to what is taller than it, and the line stays in view', () => {
    expect(scrollToOpened({ top: 450, bottom: 2000, view })).toBe(200);
    expect(scrollToOpened({ top: 450, bottom: 950, view }), 'one that nearly fits').toBe(200);
  });

  it('leaves the line of a tall one alone where half the panel is under it already', () => {
    expect(scrollToOpened({ top: 200, bottom: 2000, view })).toBe(0);
    expect(scrollToOpened({ top: 0, bottom: 2000, view })).toBe(0);
  });
});
