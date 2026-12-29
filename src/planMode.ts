/**
 * The card shown when the model has finished planning and wants to start.
 *
 * Plan mode ends with `ExitPlanMode`, which is a tool, so the ask arrives at
 * `canUseTool`. Left to the permission dialog it reads "Claude wants to run
 * ExitPlanMode" with Deny and Allow once - a prompt about the wrong thing, and
 * the plan it is asking about is nowhere on screen. Measured 2026-08-24
 * (`scripts/probe-planmode.mjs`): the bridge sends no title, description or
 * suggestions for it either, so there is nothing better to fall back to.
 *
 * The plan itself is the whole of the tool's input.
 *
 * Nothing here imports `vscode` or the SDK.
 */

export const PLAN_MODE_TOOL = 'ExitPlanMode';

/** A plan waiting to be agreed. */
export type PlanProposal = {
  /** The SDK's request id; the answer has to echo it. */
  requestId: string;
  /** The plan, as Markdown. */
  plan: string;
  /** Which subagent proposed it, when it was not the main thread. */
  agent?: string;
};

/**
 * The plan in an `ExitPlanMode` call, or undefined if there is none to show.
 *
 * Undefined sends the call back to the ordinary permission dialog rather than
 * showing an empty card: a call with no plan in it is still one worth being
 * able to refuse.
 */
export function planFrom(input: unknown): string | undefined {
  if (typeof input !== 'object' || input === null) {
    return undefined;
  }
  const plan = (input as { plan?: unknown }).plan;
  return typeof plan === 'string' && plan.trim() ? plan.trim() : undefined;
}

/**
 * What the model is told when the plan is not agreed yet.
 *
 * Measured: denying the call does keep the session in plan mode and the model
 * does try again - but left to itself it revises on its own guesses and asks a
 * second time within the same turn. Since the button means "I have something to
 * say about this", it is told to wait rather than to improvise.
 */
export const KEEP_PLANNING_MESSAGE =
  'Not approved yet. Do not start the work, and do not revise the plan on your own - stop and wait for what the user says next.';
