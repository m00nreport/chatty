import { describe, expect, it } from 'vitest';
import { LET_GO_MS, letGo, nextSlack, slackAfter } from '../webview-ui/src/bottomSlack';
import type { BottomSlack } from '../webview-ui/src/bottomSlack';

/**
 * The room at the transcript's foot. What it is for: `bottomSlack.ts`; that
 * it keeps the text still is `scripts/probe-bash-jump.mjs`'s to show, since
 * only a browser lays anything out.
 */
describe('nextSlack', () => {
  it('takes up a drift down: the strip below collapsed', () => {
    expect(nextSlack(0, 37, 800)).toBe(37);
  });

  it('gives room back before the text moves up: the next reply grows into it', () => {
    expect(nextSlack(37, -29, 800)).toBe(8);
  });

  it('never goes below nothing, so what is left of a rise moves the text', () => {
    expect(nextSlack(8, -47, 800)).toBe(0);
  });

  it('never keeps more than half the view', () => {
    expect(nextSlack(0, 900, 800)).toBe(400);
  });
});

/**
 * Closing the strip or the plan by hand left the room it took as a blank
 * under the text (reported 2026-11-30). For a moment after the reader's own
 * click the text follows it back down; what closes by itself is still held.
 */
describe('letting the text follow a pin the reader closed', () => {
  it('gives back all the room on a drift down for a moment after the click', () => {
    const state: BottomSlack = { px: 31 };
    letGo(state, 1000);
    expect(slackAfter(state.px, 24, 800, 1000 + LET_GO_MS - 1, state.letGoUntil)).toBe(0);
    expect(slackAfter(state.px, 24, 800, 1000 + LET_GO_MS, state.letGoUntil), 'and holds again after it').toBe(55);
  });

  it('still takes room back first when the click opens something', () => {
    expect(slackAfter(31, -40, 800, 1000, 1400)).toBe(0);
    expect(slackAfter(60, -40, 800, 1000, 1400)).toBe(20);
  });

  it('holds a drift down with no click at all', () => {
    expect(slackAfter(0, 37, 800, 1000, undefined)).toBe(37);
  });
});
