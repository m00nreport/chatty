/**
 * The live plan and what it has cost, and the one fold that moves both.
 *
 * Its own file because the two halves are only ever advanced together, by one
 * message at a time, in an order that matters: the tokens on a message belong
 * to whichever step is open AFTER the message has been allowed to move the
 * plan. Reading them apart is how a step ends up charged for the work that
 * closed it.
 *
 * The state is mutated in place rather than replaced, so a session that
 * restores or clears the plan does not have to hand a new object to everything
 * already holding the old one.
 */

import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { closeFinalStep, planFromMessage } from '../planTool';
import type { PlanItem } from '../planTool';
import { NO_PLAN_STATS, nextPlanStats, retimeSteps, statsFor } from '../planStats';
import type { PlanStats, StepStats } from '../planStats';

export type PlanState = {
  /**
   * The plan as the MAIN thread last reported it. Held here rather than in the
   * tool handler because `advance_plan` takes no arguments - it needs a list to
   * move - and because a subagent's own plan must never become this one.
   */
  items: PlanItem[];
  /**
   * The reader took this plan off the screen by hand.
   *
   * Not the same as having no plan, and that difference is the whole reason
   * the flag exists: with an empty list `advance_plan` answers "no plan
   * recorded yet - call set_plan first", which reads to the model as an
   * oversight and is answered by recording the same plan again. The pin comes
   * straight back, and nothing has told anyone why.
   *
   * Cleared the moment the model records a real plan, which is the reader
   * getting a plan they did want rather than the dismissed one returning.
   */
  dismissed: boolean;
  /**
   * What each step of that plan has cost so far - time, tokens, files.
   *
   * Accumulated here rather than in the panel for one reason: the figures are
   * built from `stream_event` frames and from a clock, and neither survives
   * into the stored transcript. A panel rebuilding its own copy after a reload
   * would have nothing to rebuild it from.
   */
  stats: PlanStats;
};

/** No plan, nothing spent. What a session starts on and what close() puts back. */
export function emptyPlan(): PlanState {
  return { items: [], stats: NO_PLAN_STATS, dismissed: false };
}

/**
 * Move the plan on by one message, calling `onPlan` for each version of it the
 * panel should be shown. Called for EVERY message, not only the ones that move
 * the plan.
 */
export function foldPlan(
  state: PlanState,
  message: SDKMessage,
  onPlan: (items: PlanItem[], stats: StepStats[]) => void,
  now: () => number = Date.now
): void {
  // `/clear`, or a plan approved with a fresh context: the conversation this
  // plan belonged to is gone. Left standing, `advance_plan` in the next one
  // moved a plan the model no longer has, and the drift reminder kept asking
  // after it. A dismissal goes too - it was a judgement on that conversation's
  // plan, and the next one has not had one yet.
  if (message.type === 'conversation_reset') {
    Object.assign(state, emptyPlan());
    onPlan([], []);
    return;
  }
  // The plan is read from the stream, not from the tool handler: only the
  // message says whether a SUBAGENT made the call, and a subagent
  // replacing the list with its own steps looks exactly like the main
  // thread skipping several.
  const plan = planFromMessage(message, state.items);
  if (plan) {
    state.items = plan;
    // A plan on screen again, so the dismissal is spent. Guarded on there
    // being steps: `advanceItems` over an empty list is also a `plan`, and
    // clearing the flag on that would let a stray `advance_plan` after a
    // dismissal undo it without anything being recorded.
    if (plan.length > 0) {
      state.dismissed = false;
    }
  }
  // Folded on EVERY message, not only the ones that move the plan: the
  // tokens and the files belong to whichever step happened to be open
  // when they went past. Given the plan as it stands AFTER this message,
  // so a step that just opened owns the work that opened it.
  state.stats = nextPlanStats(state.stats, message, state.items, now());
  if (plan) {
    onPlan(plan, statsFor(state.stats, plan));
  }
  // A turn that ended has nothing in progress. The model closes each step
  // as it goes and then routinely leaves the last one open, because there
  // is no next step for advance_plan to start - so the plan sits at
  // "3 of 4" under a reply saying the work is done.
  if (message.type === 'result' && message.subtype === 'success') {
    const closed = closeFinalStep(state.items);
    if (closed) {
      state.items = closed;
      // `retimeSteps`, not another `nextPlanStats`: the same message was
      // already folded above, and folding it twice would charge its
      // tokens twice. All that is left is to stop the clock.
      state.stats = retimeSteps(state.stats, closed, now());
      onPlan(closed, statsFor(state.stats, closed));
    }
  }
}
