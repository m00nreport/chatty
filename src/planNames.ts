/**
 * What the plan tools are called, with no SDK import in the way.
 *
 * The webview renders these names and cannot import `planTool.ts`: that file
 * pulls in the agent SDK, which does not belong in a browser bundle.
 */
export const PLAN_SERVER = 'companion';
export const PLAN_TOOL = 'set_plan';

/**
 * Closing one step and opening the next, with no arguments at all.
 *
 * `set_plan` replaces the whole list, so marking a single step done costs the
 * model every step's text again. That is why plans were updated in batches
 * instead of as the work happened: the cheapest correct call was an expensive
 * one. This is the same update for a few tokens.
 */
export const ADVANCE_TOOL = 'advance_plan';

/** The permission rules that let the model reach them under a deny-by-default mode. */
export const PLAN_TOOL_PERMISSION = `mcp__${PLAN_SERVER}__${PLAN_TOOL}`;
export const ADVANCE_TOOL_PERMISSION = `mcp__${PLAN_SERVER}__${ADVANCE_TOOL}`;
