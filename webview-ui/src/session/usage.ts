import { usableCount } from '../../../src/usageCounts';
/**
 * What the session has spent, as the CLI reports it.
 *
 * The one fact this module exists to hold: **`total_cost_usd` is a running
 * total, not the price of its own turn.** The panel used to add it up, which
 * charged every turn again for everything before it.
 *
 * Measured 2026-08-25 by `scripts/probe-usage.mjs`, three turns of one
 * session: 0.5646, 0.6483, 0.6798, each equal to the cumulative `modelUsage`
 * cost of the same result. Added up they read $1.89 for a session that cost
 * $0.68, and the error grows with the square of the session length - the
 * longer the session, the worse the number, which is exactly when someone
 * looks at it.
 *
 * So a result REPLACES the total rather than adding to it, and everything
 * below is about the cases where replacing would be wrong.
 */

/** As much of a result as this needs. Anything else is ignored. */
type ResultLike = {
  type?: unknown;
  subtype?: unknown;
  total_cost_usd?: unknown;
  modelUsage?: unknown;
};

/** A cost the panel can show: a real, finite, non-negative number. */
function usableCost(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/**
 * What the session has spent, held in TWO parts.
 *
 * Because a resumed session's counter starts over. Measured 2026-08-28 by
 * `scripts/probe-cost-resume.mjs`: two turns of a fresh session reported
 * 0.4292895 then 0.466475, and the first turn after resuming the SAME session
 * reported 0.439737 - lower than the total before it, which a running total
 * can never be, and it then went on accumulating from that new baseline
 * (0.482748). The SDK's own note says as much in prose ("resumed sessions
 * start fresh") and this repo has been wrong before about a field the types
 * describe, so it was measured.
 *
 * That was true until Claude Code 2.1.277, which made a resumed counter carry
 * on from the total the transcript saved - see `rebasedCost`, which is how the
 * carry learns how much of itself the CLI already counts.
 *
 * The consequence was a live defect rather than a curiosity. A reload restores
 * the panel's own figure on purpose - see `App.tsx` - and the first resumed
 * result then OVERWROTE it with a smaller one, so a reopened session showed
 * less than it had a minute earlier and under-reported for the rest of its
 * life. A wrong number, not a missing one.
 *
 * So `carried` is everything spent before this run of the CLI, and `reported`
 * is what the CLI's own counter says now. The bar shows the sum.
 */
export type CostState = {
  /** The CLI's own running total for THIS run. Replaced, never added to. */
  reported: number;
  /** What was already spent before this run - a reload's carry. */
  carried: number;
};

export const NO_COST: CostState = { reported: 0, carried: 0 };

/** What the bar shows. */
export function costTotal(state: CostState): number {
  return state.carried + state.reported;
}

/**
 * The token figure the bar shows: the session total plus however far the
 * turn in flight has got.
 *
 * The twin of `costTotal`, and it exists for the same reason - the sum was
 * spelled out at three call sites, one of which decides whether a mid-turn
 * reading is worth taking at all. Two of the three agreeing is not enough
 * there: the comparison is only meaningful if both sides are the same figure.
 *
 * `live` is already in `TokenTotals.inOut`'s unit - `liveInOut`, input plus
 * output and nothing the cache did - which is the invariant this signature
 * cannot enforce and `src/liveTokens.ts` explains at length.
 */
export function shownTokens(totals: TokenTotals, live: number): number {
  return totals.inOut + live;
}

/**
 * Pick up where a reload left off.
 *
 * The stored figure is a plain number - the TOTAL, which is what was on screen
 * - so it becomes the carry and the CLI is left to count this run by itself.
 */
export function carriedCost(total: number | undefined): CostState {
  return { reported: 0, carried: usableCost(total) ?? 0 };
}

/**
 * The session total after this message, given the state before it.
 *
 * Anything that is not a result carrying a usable cost leaves the total where
 * it was: a panel that keeps the last number it was sure of is right until the
 * next result, and a panel that blanks or NaNs is wrong immediately.
 */
export function nextCost(previous: CostState, message: ResultLike): CostState {
  const reported = usableCost(message.total_cost_usd);
  if (message.type !== 'result' || reported === undefined) {
    return previous;
  }

  // A crashed or failed-to-start turn may report zeroed usage - the SDK says
  // so itself. Believing it would wipe the session's cost off the screen at
  // the exact moment something went wrong. A zero from a turn that SUCCEEDED
  // is a session that has genuinely spent nothing, so only the error case is
  // refused.
  if (reported === 0 && message.subtype !== 'success' && costTotal(previous) > 0) {
    return previous;
  }

  // A drop WITHIN one run is a mid-session /clear: the CLI reset its own
  // counter, the conversation it was counting no longer exists, and the carry
  // goes with it. Clamping to the highest seen would leave the panel reporting
  // a session nobody is in any more. The panel zeroes on the
  // `conversation_reset` frame first (`App.tsx`), so this is the backstop for
  // a CLI that sends none.
  //
  // A drop ACROSS a resume looks identical here and is not one - which is why
  // it never reaches this line: `carriedCost` starts the run at `reported: 0`,
  // or `rebasedCost` at the resumed CLI's own starting point, so the first
  // resumed result is a rise from there and the carry survives.
  if (reported < previous.reported) {
    return { reported, carried: 0 };
  }
  return { reported, carried: previous.carried };
}

/**
 * The same total, read from the CLI mid-turn instead of folded out of a
 * `result`.
 *
 * `session.total_cost_usd` on the usage control request is the same counter a
 * `result` reports - measured 2026-08-28 by `scripts/probe-live-figures.mjs`,
 * where the last mid-turn reading was $0.1324 and the `result` that followed
 * said $0.1324 - so this shares `CostState` with `nextCost` above and the
 * carry keeps working across a reload untouched.
 *
 * **One rule differs, deliberately: a DROP is ignored here.** In `nextCost` a
 * fall within one run means a mid-session `/clear` and takes the carry with
 * it. A poll cannot mean that: it lands at an arbitrary moment rather than at
 * a turn boundary, so a momentary low reading would throw away money the
 * session has genuinely spent, and the next `result` would put it back - a
 * figure that dips and recovers while nobody touched anything. The `/clear`
 * case still lands, one result later, through `nextCost`.
 */
export function nextCostFromReading(previous: CostState, reading: unknown): CostState {
  const reported = usableCost(reading);
  // `<=` rather than `<`: a cost settles every five to fifteen seconds and the
  // tick is every four, so most readings repeat the last one, and handing back
  // an equal-but-new object would re-render the panel for a number that has
  // not moved.
  if (reported === undefined || reported <= previous.reported) {
    return previous;
  }
  return { reported, carried: previous.carried };
}

/**
 * Where a CLI run that has just resumed this conversation starts counting.
 *
 * Since Claude Code 2.1.277 a resumed counter CONTINUES from the total the
 * transcript saved (a `cost-state` row, written when the CLI exits cleanly)
 * rather than starting at zero, so the first result after a reload already
 * holds everything the carry holds. Measured 2026-09-22 with
 * `scripts/probe-cost-resume.mjs` against 2.1.280: $0.92 before the resume,
 * $1.35 on the first result after it, which the bar showed as $2.27.
 *
 * Not decided by version: the save is only as fresh as the last CLEAN exit,
 * and a process killed mid-session saves nothing, so a resumed run counts on
 * from the previous save or from zero. The CLI says which before any turn -
 * `session.total_cost_usd` on the usage request, read straight after the
 * resume: 0.9207782 for a session that had saved, 0 for one that was killed,
 * measured the same day. So the carry keeps exactly the part the CLI does not
 * know about.
 *
 * `reported` jumps to the baseline so the bar does not dip while the first
 * turn runs. Once per run: the host sends it from `resume()` only, and a
 * second application would take the baseline off the carry twice.
 */
export function rebasedCost(previous: CostState, baseline: unknown): CostState {
  const start = usableCost(baseline);
  if (start === undefined || start === 0) {
    return previous;
  }
  return {
    reported: Math.max(previous.reported, start),
    carried: Math.max(0, previous.carried - start),
  };
}

/**
 * The tokens a session has run through, split the way the CLI reports them.
 *
 * Read from `modelUsage`, not from `usage`, and the difference is not
 * cosmetic. Measured 2026-08-25 by the same probe: `usage` is per-turn but
 * covers the MAIN LOOP ONLY, so a turn that fanned out to ten subagents
 * reports what the controller alone did. `modelUsage` is cumulative and
 * covers subagents, sidechains and compaction - the whole of what the session
 * actually spent. Its own typings say so, and they say to read the newest one
 * rather than to add them up.
 */
export type TokenTotals = {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  /**
   * The conversation itself: what was sent uncached, plus what came back.
   *
   * **This is what the bar shows**, by the owner's decision on 2026-08-25, and
   * the trade it makes is worth knowing rather than rediscovering. `input`
   * counts only what MISSED the cache - on a warm session it is nearly nothing
   * (46 against 263k written, in the report that prompted this), because the
   * first sending of a token is recorded as a cache write. So this figure is
   * not "the size of the session"; `fresh` below is. It is the part a reader
   * recognises - what they typed and what came back. The tooltip says it
   * leaves cached re-reads out; the cache figures are not shown anywhere.
   */
  inOut: number;
  /**
   * Every distinct token this session sent or received: input, output and what
   * was WRITTEN to cache. The bar showed this until 2026-08-25; nothing draws
   * it now, and `total` is derived from it.
   *
   * Not the grand total, and the reason is the whole point of this field. A
   * cache read is a RE-read: every request re-reads the entire cached prefix,
   * so the running sum grows with the square of the number of requests while
   * the conversation grows linearly. A one-minute session on Haiku reported
   * 446k tokens of which 338k were the same prefix read back eight times -
   * which then reads as most of a context window, and is nothing of the kind.
   *
   * Per request the three are disjoint, so summing input plus cache writes
   * counts every distinct token sent exactly once, at the moment it was first
   * seen. It grows with the conversation, which is what a session figure is
   * expected to do. (A cache entry that expires and is written again is
   * counted twice - far rarer, and far smaller, than counting every re-read.)
   */
  fresh: number;
  /** All four, re-reads included. Read by the reset check, not drawn. */
  total: number;
};

export const NO_TOKENS: TokenTotals = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  inOut: 0,
  fresh: 0,
  total: 0,
};

/**
 * Totals read back from storage, made whole again.
 *
 * The panel keeps these on its own webview state so a window reload does not
 * blank the bar - the money is not in the stored transcript, so remembering is
 * the only route. Stored state outlives the shape that wrote it, though, and
 * the failure is silent: a `tokens` object written before `inOut` existed left
 * the bar gated on `undefined > 0`, so the figure never came back for the rest
 * of that session (measured by `scripts/probe-reload-figures.mjs`, case C).
 *
 * Only the four counters are data. The three sums are derived, so they are
 * recomputed rather than trusted - which fixes an old object for free and
 * means the next field added to this type needs nothing done here.
 */
export function restoredTokens(stored: unknown): TokenTotals {
  if (typeof stored !== 'object' || stored === null) {
    return NO_TOKENS;
  }
  const raw = stored as Record<string, unknown>;
  const next = {
    ...NO_TOKENS,
    input: usableCount(raw.input),
    output: usableCount(raw.output),
    cacheRead: usableCount(raw.cacheRead),
    cacheWrite: usableCount(raw.cacheWrite),
  };
  next.inOut = next.input + next.output;
  next.fresh = next.inOut + next.cacheWrite;
  next.total = next.fresh + next.cacheRead;
  return next;
}

/** One model's entry, as much of it as this needs. */
type ModelUsageLike = {
  inputTokens?: unknown;
  outputTokens?: unknown;
  cacheReadInputTokens?: unknown;
  cacheCreationInputTokens?: unknown;
};

/**
 * The session totals after this message, given the totals before it.
 *
 * Same shape as the cost above and for the same reason: a result carries the
 * running total, so it replaces rather than adds, and anything unreadable
 * leaves the previous answer standing.
 */
export function nextTokens(previous: TokenTotals, message: ResultLike): TokenTotals {
  if (message.type !== 'result') {
    return previous;
  }
  return tokensFromModelUsage(previous, message.modelUsage);
}

/**
 * The session totals held in a `modelUsage` record, whichever side it arrived
 * from.
 *
 * ONE implementation on purpose. The field is identical on a `result` and on
 * the usage control request the live tick makes - same keys, same cumulative
 * meaning - and this repo has already paid for the alternative: two copies of
 * "which counters count" is how the 5.1M live-token figure documented in
 * `src/liveTokens.ts` came back after being fixed.
 */
export function tokensFromModelUsage(previous: TokenTotals, models: unknown): TokenTotals {
  if (typeof models !== 'object' || models === null) {
    return previous;
  }

  const next = { ...NO_TOKENS };
  for (const entry of Object.values(models as Record<string, ModelUsageLike>)) {
    if (typeof entry !== 'object' || entry === null) {
      continue;
    }
    next.input += usableCount(entry.inputTokens);
    next.output += usableCount(entry.outputTokens);
    next.cacheRead += usableCount(entry.cacheReadInputTokens);
    next.cacheWrite += usableCount(entry.cacheCreationInputTokens);
  }
  next.inOut = next.input + next.output;
  next.fresh = next.inOut + next.cacheWrite;
  next.total = next.fresh + next.cacheRead;

  // A crashed turn may report zeroed usage, exactly as with the cost. Showing
  // a session that has run for an hour as having used nothing is worse than
  // showing a number that is one turn out of date.
  if (next.total === 0 && previous.total > 0) {
    return previous;
  }
  // Unchanged counters give back the object that was already there. Read once
  // a turn this was academic; read every few seconds it is a render per tick
  // for a figure that has not moved.
  return next.input === previous.input &&
    next.output === previous.output &&
    next.cacheRead === previous.cacheRead &&
    next.cacheWrite === previous.cacheWrite
    ? previous
    : next;
}

/**
 * A token count as a person reads it. Exact below a thousand, because at that
 * size the digits are the answer; rounded above it, because at 78,949 nobody
 * is reading the 49.
 */
export function formatTokens(count: number): string {
  if (!Number.isFinite(count) || count < 0) {
    return '0';
  }
  if (count < 1000) {
    return String(Math.round(count));
  }
  if (count < 1_000_000) {
    const thousands = count / 1000;
    // 1.2k reads better than 1k when the difference is most of the number;
    // past ten thousand the decimal is noise.
    return thousands < 10 ? `${thousands.toFixed(1)}k` : `${Math.round(thousands)}k`;
  }
  return `${(count / 1_000_000).toFixed(count < 10_000_000 ? 1 : 0)}M`;
}
