/**
 * One question on screen at a time, with a way through them.
 *
 * Three questions drawn one under another filled the panel and pushed the
 * conversation off it - and every one of them was asked at once, so there was
 * nothing to read while deciding. A card that shows one and says "1 of 3" is
 * the same information in the room it actually needs.
 *
 * All of the deciding lives here rather than in the component, because every
 * one of these rules has an edge that is easy to get subtly wrong: where a
 * pick sends you when the questions were answered out of order, and what the
 * one button at the bottom should say when the question you are looking at is
 * the last unanswered one.
 */

/** As much of a question as the paging cares about. */
export type PagedQuestion = {
  question: string;
  multiSelect?: boolean;
};

/** What has been picked, per question. The component's own state. */
export type Picked = Record<string, string[]>;

export type PagerState = {
  /** Which question is on screen, always in range. */
  index: number;
  count: number;
  /**
   * Whether the counter and the arrows belong on screen at all. One question
   * needs no way through, and "1 of 1" beside two dead arrows is chrome that
   * says nothing.
   */
  paged: boolean;
  canBack: boolean;
  canNext: boolean;
  /**
   * What the button at the bottom right does. `send` while every question is
   * answered - and also when the one on screen is the last one left, because
   * then there is nowhere useful to go and only this answer is missing.
   */
  action: 'next' | 'send';
  /** Whether that button is usable. Sending needs every answer, as before. */
  ready: boolean;
  /** Where `next` goes. Equal to `index` when there is nowhere to go. */
  goesTo: number;
};

/** A question is answered once anything at all is picked for it. */
export function answered(question: PagedQuestion, picked: Picked): boolean {
  return (picked[question.question] ?? []).length > 0;
}

/**
 * The next question still waiting for an answer, searching forward and
 * wrapping once.
 *
 * Wrapping is what makes answering out of order work: land on the last
 * question first, answer it, and the one left behind is where you go - rather
 * than being stranded at the end with a disabled button and no hint which of
 * the earlier ones is missing. Returns `from` when nothing is waiting.
 */
export function nextUnanswered(
  questions: PagedQuestion[],
  picked: Picked,
  from: number
): number {
  for (let step = 1; step <= questions.length; step += 1) {
    const candidate = (from + step) % questions.length;
    if (!answered(questions[candidate], picked)) {
      return candidate;
    }
  }
  return from;
}

/** Hold an index inside the range, whatever it was before the list changed. */
function clamp(index: number, count: number): number {
  if (!Number.isFinite(index) || index < 0) {
    return 0;
  }
  return Math.min(Math.trunc(index), Math.max(0, count - 1));
}

export function pagerState(
  questions: PagedQuestion[],
  picked: Picked,
  rawIndex: number
): PagerState {
  const count = questions.length;
  const index = clamp(rawIndex, count);
  const complete = count > 0 && questions.every((question) => answered(question, picked));
  const goesTo = count === 0 ? 0 : nextUnanswered(questions, picked, index);

  return {
    index,
    count,
    paged: count > 1,
    canBack: index > 0,
    canNext: index < count - 1,
    // Nowhere to go means the answer that is missing is the one on screen, so
    // the button stops offering to move and goes back to being the one that
    // sends - greyed out until it can.
    action: complete || goesTo === index ? 'send' : 'next',
    ready: complete,
    goesTo,
  };
}

/**
 * `picked`, with a typed "Other" answer folded in as one more pick per
 * question - so the pager and the send button see it without it ever having
 * to land in `picked` itself. Blank or whitespace-only text is not a pick.
 */
export function withOther(picked: Picked, other: Record<string, string>): Picked {
  const merged: Picked = { ...picked };
  for (const [question, text] of Object.entries(other)) {
    const trimmed = text.trim();
    if (trimmed) {
      merged[question] = [...(merged[question] ?? []), trimmed];
    }
  }
  return merged;
}

/**
 * Where a pick leaves you.
 *
 * A single-choice answer moves on by itself, which is what makes three
 * questions three clicks. A multi-select cannot: picking is how you build the
 * answer, so moving after the first one would take the card away mid-answer.
 */
export function afterPick(
  questions: PagedQuestion[],
  picked: Picked,
  index: number,
  question: PagedQuestion
): number {
  if (question.multiSelect) {
    return index;
  }
  return nextUnanswered(questions, picked, index);
}

/**
 * What the primary control does right now.
 *
 * The button at the bottom right and the Enter key are ONE control, and the
 * reason this exists is that they were two. The card's key handler knew Left,
 * Right and the digit shortcuts and had no arm for Enter at all, so on the
 * last question - every answer picked, the button lit and saying Continue -
 * Enter did nothing.
 *
 * Adding an Enter arm that called `send` would have fixed the report and left
 * the real fault: two places each deciding for themselves what the primary
 * action is, free to drift apart. `blocked` is the case that proves the point.
 * The button is greyed when an answer is missing, and Enter has to be inert
 * for exactly the same reason - a card that sends half an answer because the
 * keyboard disagreed with the button is worse than one that ignores a keypress.
 */
export type Primary = 'next' | 'send' | 'blocked';

export function primaryAction(state: PagerState): Primary {
  if (state.action === 'next') {
    return 'next';
  }
  return state.ready ? 'send' : 'blocked';
}
