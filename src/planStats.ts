import { NO_LIVE_TOKENS, nextLiveTokens, type LiveTokens } from './liveTokens';
import type { PlanItem } from './planTool';
import { EDIT_TOOL_NAMES } from './toolNames';

/**
 * What one plan step cost, so a finished plan reads as a receipt rather than
 * as a list of ticks.
 *
 * Everything here is measured, never apportioned. There is deliberately no
 * dollar figure: `total_cost_usd` arrives once per turn and is a running
 * total (see `usage.ts`), so splitting it across steps could only be a guess,
 * and a guessed number is indistinguishable from a measured one once it is on
 * screen.
 */
export type StepStats = {
  /** Wall clock the step spent in progress, summed over every time it was open. */
  ms: number;
  /**
   * Input plus output of the main-loop API calls that SETTLED while it ran.
   * The same quantity the token bar shows, read through `liveTokens.ts` so
   * the two can never disagree about which usage fields count.
   */
  tokens: number;
  /**
   * What subagents running under this step reported, as grand totals.
   *
   * A different unit from `tokens`: `task_progress.usage` offers no breakdown,
   * so this carries their cache re-reads inside it. Kept apart and never added
   * to `tokens` - a step that fanned out would otherwise read as almost free,
   * and adding the two would repeat the 5.1M mistake `liveTokens.ts` documents.
   */
  agentTokens: number;
  /** Files a file-editing tool touched while it ran, in the order first touched. */
  files: string[];
};

/**
 * The accumulator behind the receipt. Keyed by step TITLE, not by index:
 * `set_plan` replaces the whole list, so a step's position is not stable
 * across a re-record while its wording usually is. Two steps sharing a title
 * therefore share a row, which is the price of surviving a re-record and is
 * cheaper than losing every figure when the model inserts a step.
 */
export type PlanStats = {
  steps: Record<string, StepStats>;
  /** The step being timed, and when it opened. */
  open: { title: string; at: number } | undefined;
  /** The token state machine, borrowed whole from the panel's own. */
  tokens: LiveTokens;
  /** The last grand total seen per subagent task, so only the delta is charged. */
  agents: Record<string, number>;
};

export const NO_PLAN_STATS: PlanStats = {
  steps: {},
  open: undefined,
  tokens: NO_LIVE_TOKENS,
  agents: {},
};

const EMPTY_STEP: StepStats = { ms: 0, tokens: 0, agentTokens: 0, files: [] };

/** Tools that change a file. The same four `reducer.ts` draws a file row for. */


function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** The file a tool call changed, or undefined if it changed none. */
function filePathFrom(name: string, input: unknown): string | undefined {
  if (!EDIT_TOOL_NAMES.has(name) || typeof input !== 'object' || input === null) {
    return undefined;
  }
  const record = input as Record<string, unknown>;
  return text(record.file_path) || text(record.notebook_path) || undefined;
}

/** The step in progress, by title. Undefined between steps and once the plan is done. */
function openTitle(items: PlanItem[]): string | undefined {
  return items.find((item) => item.status === 'in_progress')?.title;
}

function stepOf(steps: Record<string, StepStats>, title: string): StepStats {
  return steps[title] ?? EMPTY_STEP;
}

/** `steps` with `change` folded into `title`. Returns the same object when nothing moved. */
function charge(
  steps: Record<string, StepStats>,
  title: string | undefined,
  change: Partial<StepStats> & { file?: string }
): Record<string, StepStats> {
  if (!title) {
    return steps;
  }
  const before = stepOf(steps, title);
  const file = change.file && !before.files.includes(change.file) ? change.file : undefined;
  const ms = change.ms ?? 0;
  const tokens = change.tokens ?? 0;
  const agentTokens = change.agentTokens ?? 0;
  if (!file && ms === 0 && tokens === 0 && agentTokens === 0 && steps[title]) {
    return steps;
  }
  return {
    ...steps,
    [title]: {
      ms: before.ms + ms,
      tokens: before.tokens + tokens,
      agentTokens: before.agentTokens + agentTokens,
      files: file ? [...before.files, file] : before.files,
    },
  };
}

/**
 * Close whatever step was being timed and open the one in progress now.
 *
 * Split out from `nextPlanStats` because the plan also moves when no message
 * moved it: `closeFinalStep` finishes the last step off a `result` frame, and
 * folding that message twice would charge its tokens twice.
 */
export function retimeSteps(previous: PlanStats, items: PlanItem[], now: number): PlanStats {
  const title = openTitle(items);
  if (previous.open?.title === title) {
    return previous;
  }
  const elapsed = previous.open ? now - previous.open.at : 0;
  const steps = charge(previous.steps, previous.open?.title, {
    // A clock that went backwards - a resumed session, a machine that slept -
    // charges nothing rather than a negative.
    ms: elapsed > 0 ? elapsed : 0,
  });
  return {
    ...previous,
    // Recorded even when it earns nothing yet, so the receipt lists every step
    // that ran rather than only the ones that happened to spend something.
    steps: title && !steps[title] ? { ...steps, [title]: EMPTY_STEP } : steps,
    open: title ? { title, at: now } : undefined,
  };
}

/**
 * Fold one message into the receipt.
 *
 * `items` is the plan AFTER this message was applied to it, which is what the
 * host already computed with `planFromMessage`. So a message that both closes
 * a step and calls a tool charges the tool to the newly opened step - the
 * shape barely occurs, because the CLI emits one assistant message per content
 * block while a response streams.
 */
export function nextPlanStats(
  previous: PlanStats,
  message: unknown,
  items: PlanItem[],
  now: number
): PlanStats {
  const state = retimeSteps(previous, items, now);
  const record = (typeof message === 'object' && message !== null ? message : {}) as {
    type?: unknown;
    message?: { content?: unknown };
  };
  const title = state.open?.title;

  // The panel's own state machine, so "which usage fields count" has one
  // answer. Only what SETTLED is charged: `current` belongs to a call still
  // streaming, and a turn boundary resets the pair, which reads here as a
  // negative delta and charges nothing.
  const tokens = nextLiveTokens(state.tokens, record as never);
  const settled = tokens.settled - state.tokens.settled;

  // Subagent totals arrive as running grand totals per task, so only the rise
  // since the last frame belongs to the step in progress now.
  let agents = state.agents;
  let agentTokens = 0;
  for (const [taskId, total] of Object.entries(tokens.subagents)) {
    const seen = agents[taskId] ?? 0;
    if (total > seen) {
      agentTokens += total - seen;
      agents = { ...agents, [taskId]: total };
    }
  }

  let steps = charge(state.steps, title, {
    tokens: settled > 0 ? settled : 0,
    agentTokens,
  });

  if (record.type === 'assistant' && Array.isArray(record.message?.content)) {
    for (const block of record.message.content as { type?: unknown; name?: unknown; input?: unknown }[]) {
      if (block?.type !== 'tool_use') {
        continue;
      }
      // Not filtered by `parent_tool_use_id`: a subagent's edit is work done
      // under the step that spawned it, and leaving it out would show a step
      // that delegated everything as having touched no files at all.
      const file = filePathFrom(text(block.name), block.input);
      if (file) {
        steps = charge(steps, title, { file });
      }
    }
  }

  return { ...state, steps, tokens, agents };
}

/**
 * The figures for a plan, one entry per step, in the plan's own order.
 *
 * `now` fills in the step still running, so a receipt read mid-plan does not
 * report the current step as having taken no time at all.
 */
export function statsFor(state: PlanStats, items: PlanItem[], now?: number): StepStats[] {
  return items.map((item) => {
    const stats = stepOf(state.steps, item.title);
    const running =
      now !== undefined && state.open?.title === item.title ? now - state.open.at : 0;
    return running > 0 ? { ...stats, ms: stats.ms + running } : stats;
  });
}

/** Every step added up, for the line under the receipt. Files are counted once. */
export function sumStats(list: StepStats[]): StepStats {
  const files: string[] = [];
  let ms = 0;
  let tokens = 0;
  let agentTokens = 0;
  for (const stats of list) {
    ms += stats.ms;
    tokens += stats.tokens;
    agentTokens += stats.agentTokens;
    for (const file of stats.files) {
      if (!files.includes(file)) {
        files.push(file);
      }
    }
  }
  return { ms, tokens, agentTokens, files };
}
