import { describe, it, expect } from 'vitest';
import {
  afterPick,
  answered,
  nextUnanswered,
  pagerState,
  withOther,
  primaryAction,
} from '../webview-ui/src/questionPager';
import type { PagedQuestion, Picked } from '../webview-ui/src/questionPager';

const THREE: PagedQuestion[] = [
  { question: 'Trigger?' },
  { question: 'Depth?', multiSelect: true },
  { question: 'Where?' },
];

const picks = (...pairs: [string, string][]): Picked => {
  const picked: Picked = {};
  for (const [question, label] of pairs) {
    picked[question] = [...(picked[question] ?? []), label];
  }
  return picked;
};

describe('whether a question has been answered', () => {
  it('needs at least one pick, and an empty list is not one', () => {
    expect(answered(THREE[0], {})).toBe(false);
    expect(answered(THREE[0], { 'Trigger?': [] })).toBe(false);
    expect(answered(THREE[0], { 'Trigger?': ['Gesture'] })).toBe(true);
  });
});

describe('one question at a time', () => {
  it('draws no pager at all for a single question', () => {
    // "1 of 1" beside two dead arrows is chrome that says nothing.
    const state = pagerState([{ question: 'Trigger?' }], {}, 0);
    expect(state.paged).toBe(false);
    expect(state.canBack).toBe(false);
    expect(state.canNext).toBe(false);
  });

  it('opens on the first of several, with only one way to go', () => {
    const state = pagerState(THREE, {}, 0);
    expect(state).toMatchObject({ index: 0, count: 3, paged: true, canBack: false, canNext: true });
  });

  it('holds an index that has fallen out of range', () => {
    expect(pagerState(THREE, {}, 9).index).toBe(2);
    expect(pagerState(THREE, {}, -1).index).toBe(0);
    expect(pagerState(THREE, {}, Number.NaN).index).toBe(0);
    expect(pagerState(THREE, {}, 1.7).index).toBe(1);
  });

  it('survives a request with no questions in it', () => {
    const state = pagerState([], {}, 0);
    expect(state).toMatchObject({ index: 0, count: 0, paged: false, ready: false });
  });
});

describe('the one button at the bottom', () => {
  it('offers to move on while something else is still unanswered', () => {
    const state = pagerState(THREE, picks(['Trigger?', 'Gesture']), 0);
    expect(state.action).toBe('next');
    expect(state.goesTo).toBe(1);
    expect(state.ready).toBe(false);
  });

  it('stops offering to move when the missing answer is the one on screen', () => {
    // There is nowhere useful to go, so the button goes back to being the one
    // that sends - greyed out until it can.
    const answers = picks(['Trigger?', 'Gesture'], ['Depth?', 'Contrast']);
    const state = pagerState(THREE, answers, 2);
    expect(state.action).toBe('send');
    expect(state.ready).toBe(false);
    expect(state.goesTo).toBe(2);
  });

  it('sends from wherever you are once everything is answered', () => {
    // Not only from the last question: having to click through two answered
    // questions to reach the send button is a pager working against its user.
    const answers = picks(['Trigger?', 'Gesture'], ['Depth?', 'Contrast'], ['Where?', 'Panel']);
    for (const index of [0, 1, 2]) {
      const state = pagerState(THREE, answers, index);
      expect(state.action, `index ${index}`).toBe('send');
      expect(state.ready, `index ${index}`).toBe(true);
    }
  });
});

describe('finding what is still waiting', () => {
  it('searches forward first', () => {
    expect(nextUnanswered(THREE, picks(['Trigger?', 'Gesture']), 0)).toBe(1);
  });

  it('wraps rather than stranding you at the end', () => {
    // Answered the last one first: the one left behind is where to go, not a
    // disabled button with no hint which of the earlier ones is missing.
    const answers = picks(['Trigger?', 'Gesture'], ['Where?', 'Panel']);
    expect(nextUnanswered(THREE, answers, 2)).toBe(1);
  });

  it('stays put when nothing is waiting', () => {
    const answers = picks(['Trigger?', 'Gesture'], ['Depth?', 'Contrast'], ['Where?', 'Panel']);
    expect(nextUnanswered(THREE, answers, 1)).toBe(1);
  });
});

describe('folding a typed "Other" answer into what was picked', () => {
  it('appends a typed answer as one more pick', () => {
    const merged = withOther({ 'Trigger?': ['Gesture'] }, { 'Trigger?': 'Voice' });
    expect(merged).toEqual({ 'Trigger?': ['Gesture', 'Voice'] });
  });

  it('adds an entry for a question with nothing picked yet', () => {
    const merged = withOther({}, { 'Trigger?': 'Voice' });
    expect(merged).toEqual({ 'Trigger?': ['Voice'] });
  });

  it('trims the typed text before folding it in', () => {
    const merged = withOther({}, { 'Trigger?': '  Voice  ' });
    expect(merged).toEqual({ 'Trigger?': ['Voice'] });
  });

  it('ignores a question whose typed answer is empty or only whitespace', () => {
    const merged = withOther({ 'Trigger?': ['Gesture'] }, { 'Trigger?': '   ' });
    expect(merged).toEqual({ 'Trigger?': ['Gesture'] });
  });

  it('leaves picked untouched when nothing was typed at all', () => {
    const picked = { 'Trigger?': ['Gesture'] };
    expect(withOther(picked, {})).toEqual(picked);
  });
});

describe('where a pick leaves you', () => {
  it('moves on by itself for a single choice, which is what makes it three clicks', () => {
    const answers = picks(['Trigger?', 'Gesture']);
    expect(afterPick(THREE, answers, 0, THREE[0])).toBe(1);
  });

  it('stays put for a multi-select, because picking is how the answer is built', () => {
    // Moving after the first tick would take the card away mid-answer.
    const answers = picks(['Depth?', 'Contrast']);
    expect(afterPick(THREE, answers, 1, THREE[1])).toBe(1);
  });

  it('stays on the last unanswered question rather than looping pointlessly', () => {
    const answers = picks(['Trigger?', 'Gesture'], ['Depth?', 'Contrast'], ['Where?', 'Panel']);
    expect(afterPick(THREE, answers, 2, THREE[2])).toBe(2);
  });

  it('skips over what is already answered', () => {
    // Answer three then one: two is what is left, and two is where it goes.
    const answers = picks(['Where?', 'Panel'], ['Trigger?', 'Gesture']);
    expect(afterPick(THREE, answers, 0, THREE[0])).toBe(1);
  });
});

describe('what the primary control does', () => {
  // Reported: on the last question, with every answer already picked, pressing
  // Enter did nothing. The card's key handler knew Left, Right and the digits
  // and had no arm for Enter at all - `send` was reachable only by clicking
  // the button.
  //
  // The fix is not "add Enter to the handler", it is that Enter and the button
  // are the SAME control and must not each decide for themselves what the
  // primary action is. This is that decision, in one place.
  const state = (questions: PagedQuestion[], picked: Picked, index: number) =>
    primaryAction(pagerState(questions, picked, index));

  it('sends once every question has an answer', () => {
    const all = picks(['Trigger?', 'a'], ['Depth?', 'b'], ['Where?', 'c']);
    expect(state(THREE, all, 2)).toBe('send');
    // And from anywhere, not just the last card: nothing is left to go to.
    expect(state(THREE, all, 0)).toBe('send');
  });

  it('moves on while something else is still unanswered', () => {
    expect(state(THREE, picks(['Trigger?', 'a']), 0)).toBe('next');
  });

  it('is blocked when the missing answer is the one on screen', () => {
    // The button is greyed here, so Enter has to do nothing too - the two
    // disagreeing is how a card sends half an answer.
    expect(state(THREE, picks(['Trigger?', 'a'], ['Depth?', 'b']), 2)).toBe('blocked');
  });

  it('handles the single question the same way', () => {
    const one: PagedQuestion[] = [{ question: 'Trigger?' }];
    expect(state(one, {}, 0)).toBe('blocked');
    expect(state(one, picks(['Trigger?', 'a']), 0)).toBe('send');
  });
});
