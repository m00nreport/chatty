import { startsTurn } from './sessionState';
import { knownCount, usableCount } from './usageCounts';

/**
 * The running estimate for the turn currently in flight.
 *
 * `nextTokens` (usage.ts) only reads a `result`, which lands once per turn -
 * so a turn that runs long (heavy tool use, a subagent fan-out) leaves the
 * bar frozen at the previous turn's number the whole time, then jumps. This
 * fills that gap from two sources already flowing through the panel for
 * other reasons:
 *
 * - `stream_event` (`message_start`/`message_delta`/`message_stop`), which
 *   `includePartialMessages: true` already turns on and which the live-typing
 *   strip already reads for text - main-loop only, the SDK does not forward
 *   these for subagents.
 * - `task_progress`, already parsed for the per-agent rows on `AgentNode` -
 *   subagent-only, keyed by `task_id`.
 *
 * Kept on the panel's own state, on top of the frozen session total, and
 * discarded (reset to `NO_LIVE_TOKENS`) the moment a `result` lands and
 * replaces that total for real - so the estimate can never double-count
 * against the authoritative figure it is standing in for.
 *
 * **It must measure what the bar measures, and the first version did not.**
 * Shipped 2026-08-26 summing all four counters and reported 5.1M for one
 * turn on a session whose own tooltip read 6,418 tokens in and out. Two
 * things were wrong and they were the same thing: the bar shows `inOut`
 * (input plus output, nothing the cache did), so adding a grand total to it
 * mixes units - and summing `cache_read_input_tokens` across the messages of
 * one turn walks straight into the quadratic re-read trap `usage.ts`
 * documents, because every request re-reads the WHOLE cached prefix. Seven
 * tool round-trips over a 72%-full 1M window is seven times 720k, which is
 * where the 5.1M came from. So only input and output are counted here.
 *
 * It sits in `src/` rather than beside the panel's other reducers because the
 * host reads it too: `planStats.ts` charges a step with the tokens that
 * settled while it ran, and a second implementation of "which usage fields
 * count" is exactly how the 5.1M above comes back on the other side.
 */
export type LiveTokens = {
  /**
   * Input plus output settled by API calls in this turn that have already
   * finished (`message_stop` seen). Never anything the cache did.
   */
  settled: number;
  /** The same, running, for the main-loop API call currently streaming. */
  current: number;
  /**
   * How much of `current` is input, remembered from this call's
   * `message_start`.
   *
   * Carried rather than re-read because the SDK types a delta's
   * `input_tokens` as `number | null` and `usableCount` turns a null into 0 -
   * so re-reading it would drop this call's whole input, and `message_stop`
   * would fold the wrong figure into `settled` where nothing can correct it.
   * Measured 2026-08-26 (`node scripts/probe-stream-usage.mjs`): the CLI does
   * send a number on every delta, so this is a guard against a shape the
   * types permit, not a bug seen on the wire.
   */
  currentInput: number;
  /**
   * Latest `total_tokens` reported per subagent task, keyed by `task_id`.
   *
   * A GRAND total, unlike the two above - the SDK offers no breakdown on
   * `task_progress.usage`, so this carries that subagent's own cache
   * re-reads inside it and cannot be added to an in-and-out figure. Reported
   * on its own through `liveSubagentTokens`, named as a total where it is
   * shown.
   */
  subagents: Record<string, number>;
};

export const NO_LIVE_TOKENS: LiveTokens = { settled: 0, current: 0, currentInput: 0, subagents: {} };

/** As much of a raw usage object as this needs - `message_start`'s and `message_delta`'s share this shape. */
type UsageLike = {
  input_tokens?: unknown;
  output_tokens?: unknown;
  cache_creation_input_tokens?: unknown;
  cache_read_input_tokens?: unknown;
};

/**
 * The conversation part of one API call: what was sent uncached, plus what
 * came back.
 *
 * The two cache fields are deliberately absent, and that is the whole point
 * of this function - see the note at the top of the file. `input_tokens` is
 * already only what MISSED the cache, so this is the same quantity
 * `TokenTotals.inOut` holds, and summing it across the calls of one turn is
 * exactly the increment that turn will add to the session figure.
 */
function sumInOut(usage: UsageLike): number {
  return usableCount(usage.input_tokens) + usableCount(usage.output_tokens);
}

/**
 * What the bar adds on top of the frozen session total while a turn runs.
 *
 * Main loop only, and in the same unit as `TokenTotals.inOut`, so the sum of
 * the two is one honest number rather than two different measurements added
 * together.
 */
export function liveInOut(state: LiveTokens): number {
  return state.settled + state.current;
}

/**
 * What this turn's subagents have run through, as grand totals.
 *
 * Kept out of the bar figure on purpose - a different unit (see `subagents`
 * above) - and shown in the tooltip where there is room to say so.
 */
export function liveSubagentTokens(state: LiveTokens): number {
  return Object.values(state.subagents).reduce((sum, tokens) => sum + tokens, 0);
}

/**
 * Drop what an authoritative reading has just accounted for, and keep what it
 * has not.
 *
 * Called when the live tick brings back the CLI's own `model_usage`, which is
 * cumulative over API calls that have FINISHED. `settled` holds exactly those
 * - so keeping it would count them twice - while `current` is the call still
 * streaming, which no reading can have seen yet. Resetting both would make
 * the figure dip by the in-flight call every two seconds, which is the same
 * number moving backwards for no reason a reader could explain.
 *
 * `subagents` is untouched: it is a different unit, shown separately in the
 * tooltip, and `model_usage` folds subagents into the same totals as the main
 * loop rather than breaking them out.
 */
export function rebaseLiveTokens(state: LiveTokens): LiveTokens {
  return state.settled === 0 ? state : { ...state, settled: 0 };
}

/** As much of a stream event as this needs to tell the three kinds apart. */
type StreamEventLike = {
  type?: unknown;
  message?: { usage?: unknown };
  usage?: unknown;
};

type MessageLike = {
  type?: unknown;
  subtype?: unknown;
  event?: unknown;
  task_id?: unknown;
  usage?: unknown;
};

export function nextLiveTokens(previous: LiveTokens, message: MessageLike): LiveTokens {
  if (startsTurn(message) || message.type === 'result') {
    return previous === NO_LIVE_TOKENS ? previous : NO_LIVE_TOKENS;
  }

  if (message.type === 'stream_event') {
    const event = message.event as StreamEventLike | undefined;
    if (event?.type === 'message_start' && event.message?.usage) {
      const usage = event.message.usage as UsageLike;
      return {
        ...previous,
        currentInput: usableCount(usage.input_tokens),
        current: sumInOut(usage),
      };
    }
    if (event?.type === 'message_delta' && event.usage) {
      const usage = event.usage as UsageLike;
      // Replace, not add: the usage on a delta is cumulative for the API call,
      // verified 2026-08-26 by `scripts/probe-stream-usage.mjs` (output_tokens
      // never fell inside a call). Not `sumInOut` though - the input half is
      // taken from `message_start` when the delta does not carry one, which is
      // what `currentInput` is for.
      const input = knownCount(usage.input_tokens) ?? previous.currentInput;
      return { ...previous, currentInput: input, current: input + usableCount(usage.output_tokens) };
    }
    if (event?.type === 'message_stop') {
      return {
        ...previous,
        settled: previous.settled + previous.current,
        current: 0,
        currentInput: 0,
      };
    }
    return previous;
  }

  if (message.type === 'system' && message.subtype === 'task_progress') {
    const taskId = message.task_id;
    const usage = message.usage as { total_tokens?: unknown } | undefined;
    if (typeof taskId !== 'string' || !taskId || !usage) {
      return previous;
    }
    return {
      ...previous,
      subagents: { ...previous.subagents, [taskId]: usableCount(usage.total_tokens) },
    };
  }

  return previous;
}
