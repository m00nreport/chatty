import { describe, it, expect } from 'vitest';
import {
  carriedCost,
  costTotal,
  nextCost,
  nextCostFromReading,
  nextTokens,
  rebasedCost,
  restoredTokens,
  formatTokens,
  shownTokens,
  tokensFromModelUsage,
  NO_COST,
  NO_TOKENS,
} from '../webview-ui/src/session/usage';

/**
 * The regression these guard is one that shipped: the panel added every
 * result's `total_cost_usd` to a running sum, and that field is ALREADY the
 * running sum. Measured 2026-08-25 by `scripts/probe-usage.mjs`, three turns
 * of one session: 0.5646, 0.6483, 0.6798, each matching the cumulative
 * `modelUsage` cost exactly. Added up they read $1.89 for a session that cost
 * $0.68.
 */
describe('what the session has cost', () => {
  /** The state after one result, starting from nothing. */
  const after = (previous: Parameters<typeof nextCost>[0], over: Record<string, unknown>) =>
    costTotal(nextCost(previous, { type: 'result', subtype: 'success', ...over }));
  const from = (reported: number, carried = 0) => ({ reported, carried });

  it('takes the running total the result carries, rather than adding to it', () => {
    // The measured sequence. Every step is the whole session so far, so the
    // answer after all three is the last one and not their sum.
    let cost = NO_COST;
    cost = nextCost(cost, { type: 'result', subtype: 'success', total_cost_usd: 0.564605 });
    cost = nextCost(cost, { type: 'result', subtype: 'success', total_cost_usd: 0.6482635 });
    cost = nextCost(cost, { type: 'result', subtype: 'success', total_cost_usd: 0.679807 });
    expect(costTotal(cost)).toBe(0.679807);
  });

  it('starts a session from the first result it sees', () => {
    expect(after(NO_COST, { total_cost_usd: 0.25 })).toBe(0.25);
  });

  it('ignores anything that is not a result', () => {
    expect(costTotal(nextCost(from(0.5), { type: 'assistant' }))).toBe(0.5);
    expect(
      costTotal(nextCost(from(0.5), { type: 'system', subtype: 'compact_boundary' }))
    ).toBe(0.5);
  });

  it('ignores a result that carries no cost at all', () => {
    // Older CLIs, and frames this panel has not seen. Keeping the previous
    // total is the only answer that is never wrong.
    expect(after(from(0.5), {})).toBe(0.5);
  });

  it('ignores a cost that is not a usable number', () => {
    expect(after(from(0.5), { total_cost_usd: null })).toBe(0.5);
    expect(after(from(0.5), { total_cost_usd: '0.9' })).toBe(0.5);
    expect(after(from(0.5), { total_cost_usd: Number.NaN })).toBe(0.5);
    expect(after(from(0.5), { total_cost_usd: Number.POSITIVE_INFINITY })).toBe(0.5);
    // Negative is not a cost. It would also walk the total backwards.
    expect(after(from(0.5), { total_cost_usd: -1 })).toBe(0.5);
  });

  it('follows the total down when the CLI restarts its own counter mid-session', () => {
    // A mid-session /clear resets the running total, so the next result
    // legitimately reports LESS than the one before it. Clamping to the
    // highest seen would leave the panel showing a session that no longer
    // exists - and the carry from an earlier reload goes with it, since the
    // conversation it belonged to is the one that was just cleared.
    expect(after(from(0.68, 1.2), { total_cost_usd: 0.02 })).toBe(0.02);
  });

  it('keeps the total when a crashed turn reports a zeroed one', () => {
    // The SDK's own warning: crash and startup-error results may carry zeroed
    // usage. Taking that at face value would wipe the session's cost off the
    // screen at exactly the moment something went wrong, which reads as a
    // second bug on top of the first.
    expect(
      costTotal(
        nextCost(from(0.68), {
          type: 'result',
          subtype: 'error_during_execution',
          total_cost_usd: 0,
        })
      )
    ).toBe(0.68);
    // An error that did report a cost is still the truth about the session.
    expect(
      costTotal(
        nextCost(from(0.68), {
          type: 'result',
          subtype: 'error_during_execution',
          total_cost_usd: 0.7,
        })
      )
    ).toBe(0.7);
    // A success reporting zero is a session that has genuinely spent nothing.
    expect(after(from(0.68), { total_cost_usd: 0 })).toBe(0);
  });
});

/**
 * The counter starts over on a resume, so a reload's figure has to be CARRIED
 * rather than treated as a starting total.
 *
 * Measured 2026-08-28 by `scripts/probe-cost-resume.mjs`, twice. Two turns of
 * a fresh session reported 0.4292895 then 0.466475; the first turn after
 * resuming the SAME session reported 0.439737 - LOWER than the total before
 * it, which a running total can never be - and then went on accumulating from
 * that new baseline, 0.482748.
 *
 * The defect that made this worth fixing rather than noting: the panel already
 * restores its own figure across a reload, deliberately, and the first resumed
 * result overwrote it with the smaller one. So a reopened session showed less
 * than it had a minute earlier and under-reported for the rest of its life -
 * a wrong number, not a missing one.
 */
describe('a session that has been reopened', () => {
  it('adds what the CLI counts to what was already spent', () => {
    let cost = carriedCost(0.466475);
    expect(costTotal(cost), 'nothing lost before the first result').toBe(0.466475);

    // The measured resumed figures, in order.
    cost = nextCost(cost, { type: 'result', subtype: 'success', total_cost_usd: 0.439737 });
    expect(costTotal(cost)).toBeCloseTo(0.906212, 6);
    cost = nextCost(cost, { type: 'result', subtype: 'success', total_cost_usd: 0.482748 });
    expect(costTotal(cost)).toBeCloseTo(0.949223, 6);
  });

  it('never goes backwards on the first result, which is the reported symptom', () => {
    const before = 0.466475;
    const cost = nextCost(carriedCost(before), {
      type: 'result',
      subtype: 'success',
      total_cost_usd: 0.439737,
    });
    expect(costTotal(cost)).toBeGreaterThan(before);
  });

  it('starts from nothing when there is nothing stored', () => {
    // A fresh tab, and a stored value from a shape that predates this.
    expect(carriedCost(undefined)).toEqual(NO_COST);
    expect(carriedCost(Number.NaN)).toEqual(NO_COST);
    expect(carriedCost(-1)).toEqual(NO_COST);
  });

  it('drops the carry when the CLI clears the conversation it belonged to', () => {
    // The one case that must still behave as it did: a drop WITHIN a run is a
    // /clear, and the earlier reload's carry described the conversation that
    // was just thrown away.
    let cost = carriedCost(1.2);
    cost = nextCost(cost, { type: 'result', subtype: 'success', total_cost_usd: 0.5 });
    expect(costTotal(cost)).toBe(1.7);
    cost = nextCost(cost, { type: 'result', subtype: 'success', total_cost_usd: 0.02 });
    expect(costTotal(cost)).toBe(0.02);
  });
});

/** One model's entry, as the probe actually saw it. */
const model = (over: Record<string, number>) => ({
  inputTokens: 0,
  outputTokens: 0,
  cacheReadInputTokens: 0,
  cacheCreationInputTokens: 0,
  ...over,
});

describe('the tokens a session has run through', () => {
  it('takes the running totals, rather than adding them up', () => {
    // The measured pair, 2026-08-25: modelUsage rises across turns exactly as
    // the cost does, so the second result is the whole session and not the
    // second half of it.
    let tokens = NO_TOKENS;
    tokens = nextTokens(tokens, {
      type: 'result',
      subtype: 'success',
      modelUsage: {
        'claude-opus-5[1m]': model({
          inputTokens: 2,
          outputTokens: 5,
          cacheReadInputTokens: 20799,
          cacheCreationInputTokens: 37351,
        }),
      },
    });
    expect(tokens.total).toBe(58157);

    tokens = nextTokens(tokens, {
      type: 'result',
      subtype: 'success',
      modelUsage: {
        'claude-opus-5[1m]': model({
          inputTokens: 4,
          outputTokens: 10,
          cacheReadInputTokens: 78949,
          cacheCreationInputTokens: 41172,
        }),
      },
    });
    expect(tokens.total).toBe(120135);
    expect(tokens).toEqual({
      input: 4,
      output: 10,
      cacheRead: 78949,
      cacheWrite: 41172,
      // What the bar shows since 2026-08-25: the conversation alone, 4 + 10.
      // Note how far it sits below the other three - `input` counts only what
      // MISSED the cache, so 14 is not the size of this turn, it is the part a
      // reader recognises. The rest is in the tooltip.
      inOut: 14,
      // Every distinct token: everything except the re-reads.
      fresh: 41186,
      total: 120135,
    });
  });

  it('adds the models together when a turn used more than one', () => {
    // A subagent on a cheaper model is a second key, not a second result.
    const tokens = nextTokens(NO_TOKENS, {
      type: 'result',
      subtype: 'success',
      modelUsage: {
        'claude-opus-5': model({ inputTokens: 10, outputTokens: 20 }),
        'claude-haiku-4-5': model({ inputTokens: 1, outputTokens: 2, cacheReadInputTokens: 7 }),
      },
    });
    expect(tokens).toEqual({
      input: 11,
      output: 22,
      cacheRead: 7,
      cacheWrite: 0,
      // With nothing written to cache the two agree - which is the only case
      // where they do, and worth having beside the one above where they differ
      // by a factor of three thousand.
      inOut: 33,
      fresh: 33,
      total: 40,
    });
  });

  it('rebuilds totals read back from storage, including ones written before inOut existed', () => {
    // The shape a build before 36c62e1 wrote: four counters and two sums, no
    // `inOut`. Taken whole it gated the bar on `undefined > 0` and the figure
    // never came back - probe-reload-figures.mjs, case C.
    expect(
      restoredTokens({
        input: 46,
        output: 19_000,
        cacheRead: 6_100_000,
        cacheWrite: 263_000,
        fresh: 282_046,
        total: 6_382_046,
      })
    ).toEqual({
      input: 46,
      output: 19_000,
      cacheRead: 6_100_000,
      cacheWrite: 263_000,
      inOut: 19_046,
      fresh: 282_046,
      total: 6_382_046,
    });
  });

  it('refuses anything that is not a set of counters, rather than trusting it', () => {
    // Whatever is on disk is not a promise. Every one of these has to answer a
    // drawable zero, not undefined and not NaN: the bar reads these numbers
    // before any result can correct them.
    for (const junk of [undefined, null, 'nonsense', 42, [], {}]) {
      expect(restoredTokens(junk)).toEqual(NO_TOKENS);
    }
    // Present but unusable - a negative count, a string, a NaN - is the same
    // answer as absent, and must not poison the sums around it.
    expect(restoredTokens({ input: -5, output: 'lots', cacheWrite: NaN, cacheRead: 12 })).toEqual({
      ...NO_TOKENS,
      cacheRead: 12,
      total: 12,
    });
  });

  it('leaves everything the cache did out of the figure on the bar', () => {
    // The report that decided this (2026-08-25): a warm session showed 282k
    // while the conversation was 19k, because the first sending of a token is
    // recorded as a cache WRITE and only the misses land in `input`. The bar
    // now reads the small number and the tooltip carries the rest, so the two
    // must not drift into each other.
    const tokens = nextTokens(NO_TOKENS, {
      type: 'result',
      subtype: 'success',
      modelUsage: {
        'claude-opus-5': model({
          inputTokens: 46,
          outputTokens: 19_000,
          cacheCreationInputTokens: 263_000,
          cacheReadInputTokens: 6_100_000,
        }),
      },
    });
    expect(tokens.inOut).toBe(19_046);
    expect(tokens.fresh).toBe(282_046);
    expect(tokens.total).toBe(6_382_046);
    // Each layer strictly contains the one before it. If this ever inverts,
    // the tooltip is describing a different session from the bar.
    expect(tokens.inOut).toBeLessThanOrEqual(tokens.fresh);
    expect(tokens.fresh).toBeLessThanOrEqual(tokens.total);
  });

  it('ignores anything that is not a result carrying modelUsage', () => {
    const some = nextTokens(NO_TOKENS, {
      type: 'result',
      subtype: 'success',
      modelUsage: { m: model({ inputTokens: 5 }) },
    });
    expect(nextTokens(some, { type: 'assistant' })).toBe(some);
    expect(nextTokens(some, { type: 'result', subtype: 'success' })).toBe(some);
    expect(nextTokens(some, { type: 'result', subtype: 'success', modelUsage: null })).toBe(some);
    expect(nextTokens(some, { type: 'result', subtype: 'success', modelUsage: 'lots' })).toBe(some);
  });

  it('treats an unusable field as nothing rather than poisoning the total', () => {
    // One NaN used to be enough to turn the whole displayed number into NaN,
    // which is the failure this shape exists to make impossible.
    const tokens = nextTokens(NO_TOKENS, {
      type: 'result',
      subtype: 'success',
      modelUsage: {
        m: {
          inputTokens: Number.NaN,
          outputTokens: '12',
          cacheReadInputTokens: -5,
          cacheCreationInputTokens: 8,
        },
        broken: null,
      },
    });
    expect(tokens.total).toBe(8);
  });

  it('keeps the totals when a crashed turn reports them all zeroed', () => {
    const some = nextTokens(NO_TOKENS, {
      type: 'result',
      subtype: 'success',
      modelUsage: { m: model({ inputTokens: 500 }) },
    });
    expect(
      nextTokens(some, {
        type: 'result',
        subtype: 'error_during_execution',
        modelUsage: { m: model({}) },
      }),
    ).toBe(some);
  });

  it('follows the totals down when the CLI restarts its own counter', () => {
    const some = nextTokens(NO_TOKENS, {
      type: 'result',
      subtype: 'success',
      modelUsage: { m: model({ inputTokens: 120_000 }) },
    });
    // A mid-session /clear, same as with the cost.
    expect(
      nextTokens(some, {
        type: 'result',
        subtype: 'success',
        modelUsage: { m: model({ inputTokens: 900 }) },
      }).total,
    ).toBe(900);
  });
});

describe('a token count as a person reads it', () => {
  it('stays exact while the digits are the answer', () => {
    expect(formatTokens(0)).toBe('0');
    expect(formatTokens(7)).toBe('7');
    expect(formatTokens(999)).toBe('999');
  });

  it('keeps a decimal only while it is most of the number', () => {
    expect(formatTokens(1000)).toBe('1.0k');
    expect(formatTokens(1240)).toBe('1.2k');
    expect(formatTokens(9990)).toBe('10.0k');
    expect(formatTokens(10_000)).toBe('10k');
    expect(formatTokens(78_949)).toBe('79k');
    expect(formatTokens(999_400)).toBe('999k');
  });

  it('rolls over into millions, which a long session reaches', () => {
    expect(formatTokens(1_000_000)).toBe('1.0M');
    expect(formatTokens(1_240_000)).toBe('1.2M');
    expect(formatTokens(12_000_000)).toBe('12M');
  });

  it('says nothing wrong when given something that is not a count', () => {
    expect(formatTokens(Number.NaN)).toBe('0');
    expect(formatTokens(-5)).toBe('0');
    expect(formatTokens(Number.POSITIVE_INFINITY)).toBe('0');
  });
});

describe('new tokens against tokens processed', () => {
  it('leaves the re-reads out of the figure the bar shows', () => {
    // The report that produced this: a minute's work on Haiku showed 446k,
    // beside a context pill on a 1M window - so it read as most of the window
    // when the conversation was a fraction of it. 338k of that was ONE prefix
    // read back on every request.
    const tokens = nextTokens(NO_TOKENS, {
      type: 'result',
      subtype: 'success',
      modelUsage: {
        'claude-haiku-4-5': model({
          inputTokens: 76,
          outputTokens: 2_034,
          cacheReadInputTokens: 338_000,
          cacheCreationInputTokens: 106_000,
        }),
      },
    });
    expect(tokens.total).toBe(446_110);
    expect(tokens.fresh).toBe(108_110);
  });

  it('grows with the conversation rather than with the request count', () => {
    // The property that makes the figure worth showing at all. Ten requests
    // over an unchanged 50k prefix add nothing new; only the re-read total
    // climbs, and it climbs to half a million.
    let tokens = NO_TOKENS;
    for (let request = 1; request <= 10; request += 1) {
      tokens = nextTokens(tokens, {
        type: 'result',
        subtype: 'success',
        modelUsage: {
          m: model({
            cacheCreationInputTokens: 50_000,
            cacheReadInputTokens: 50_000 * (request - 1),
            outputTokens: 100 * request,
          }),
        },
      });
    }
    expect(tokens.fresh).toBe(51_000);
    expect(tokens.total).toBe(501_000);
  });

  it('counts a cache write as new, because those tokens were sent once', () => {
    // Per request the three fields are disjoint, so input plus cache writes is
    // every distinct token sent, counted at the moment it was first seen.
    const tokens = nextTokens(NO_TOKENS, {
      type: 'result',
      subtype: 'success',
      modelUsage: { m: model({ inputTokens: 10, cacheCreationInputTokens: 90, outputTokens: 5 }) },
    });
    expect(tokens.fresh).toBe(105);
  });
});

/**
 * The mid-turn readings, which is what makes the bar move while work happens.
 *
 * Measured 2026-08-28 by `scripts/probe-live-figures.mjs`: over one turn the
 * usage control request answered sixteen ticks out of sixteen and its
 * `session.total_cost_usd` climbed $0.1052 -> $0.1133 -> $0.1197 -> $0.1262,
 * landing on exactly the $0.1324 the `result` then reported. So these two
 * folds and the `result` folds above are reading ONE counter at different
 * moments, and the tests below are mostly about the moments where the two
 * rules must differ.
 */
describe('a figure read while the turn is still running', () => {
  const from = (reported: number, carried = 0) => ({ reported, carried });

  it('takes the running total, exactly as a result does', () => {
    expect(costTotal(nextCostFromReading(NO_COST, 0.1052))).toBeCloseTo(0.1052);
    expect(costTotal(nextCostFromReading(from(0.1052), 0.1324))).toBeCloseTo(0.1324);
  });

  it('keeps a reload carry underneath it', () => {
    // The carry is what a reopened tab is showing; a mid-turn reading counts
    // this run only and must not be mistaken for the whole session.
    expect(costTotal(nextCostFromReading(carriedCost(2), 0.5))).toBeCloseTo(2.5);
  });

  it('IGNORES a drop, where a result treats one as a mid-session /clear', () => {
    // The difference this file exists to pin. A result lands on a turn
    // boundary, so a fall there means the conversation was cleared and the
    // carry goes with it. A poll lands at an arbitrary moment, so a fall is
    // far more likely to be a momentary reading - and acting on it would throw
    // away money the session has genuinely spent, then put it back one result
    // later: a figure that dips and recovers while nobody touched anything.
    const spent = from(0.9, 2);
    expect(nextCostFromReading(spent, 0.4)).toBe(spent);
    expect(nextCost(spent, { type: 'result', subtype: 'success', total_cost_usd: 0.4 })).toEqual({
      reported: 0.4,
      carried: 0,
    });
  });

  it('leaves the total alone when there is nothing usable to read', () => {
    const spent = from(0.9);
    for (const reading of [undefined, null, Number.NaN, -1, 'lots']) {
      expect(nextCostFromReading(spent, reading)).toBe(spent);
    }
  });

  it('reads model_usage the same way a result is read, because it is the same field', () => {
    const models = {
      'claude-opus-5[1m]': {
        inputTokens: 4,
        outputTokens: 10,
        cacheReadInputTokens: 78949,
        cacheCreationInputTokens: 41172,
      },
    };
    const polled = tokensFromModelUsage(NO_TOKENS, models);
    const settled = nextTokens(NO_TOKENS, { type: 'result', subtype: 'success', modelUsage: models });
    expect(polled).toEqual(settled);
    expect(polled.inOut).toBe(14);
    expect(polled.total).toBe(120135);
  });

  it('refuses a zeroed reading rather than blanking a session that has spent', () => {
    const grown = tokensFromModelUsage(NO_TOKENS, {
      a: { inputTokens: 10, outputTokens: 20, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 },
    });
    expect(tokensFromModelUsage(grown, { a: {} })).toBe(grown);
    expect(tokensFromModelUsage(grown, undefined)).toBe(grown);
  });
});

/**
 * The rule that keeps a reading from making the figure go backwards.
 *
 * Two ways a reading can be smaller than what is on screen, and they are the
 * two findings a review raised on the first version of this tick: an API call
 * that finished between the snapshot and its delivery, and a reading still in
 * flight when the turn ended and the `result` wrote the real totals. The
 * comparison itself lives at the decision in `App.tsx`; what is testable here
 * is that the two sides are the same figure and that a late reading really is
 * the smaller one.
 */
describe('a reading that arrived too late to be worth taking', () => {
  const model = (input: number, output: number, read: number, write: number) => ({
    a: {
      inputTokens: input,
      outputTokens: output,
      cacheReadInputTokens: read,
      cacheCreationInputTokens: write,
    },
  });

  it('measures the bar in one place, for the session total and the live part alike', () => {
    const totals = tokensFromModelUsage(NO_TOKENS, model(4, 10, 78_949, 41_172));
    expect(shownTokens(totals, 0)).toBe(14);
    expect(shownTokens(totals, 1_840)).toBe(1_854);
    expect(shownTokens(NO_TOKENS, 0)).toBe(0);
  });

  it('is smaller than the result it would undo, which is what the guard reads', () => {
    // The concrete case: the turn's result settles 120,135 tokens, a reading
    // taken a second earlier arrives after it, and without the guard it would
    // stand until the next turn.
    const settled = nextTokens(NO_TOKENS, {
      type: 'result',
      subtype: 'success',
      modelUsage: model(4, 10, 78_949, 41_172),
    });
    const late = tokensFromModelUsage(settled, model(2, 5, 20_799, 37_351));
    expect(shownTokens(late, 0)).toBeLessThan(shownTokens(settled, 0));
  });

  it('hands back the SAME object when nothing moved, so no render is caused', () => {
    // The tick reads several times a minute now. An equal-but-new object is a
    // re-render of the whole panel to redraw the number already on it.
    const totals = tokensFromModelUsage(NO_TOKENS, model(4, 10, 78_949, 41_172));
    expect(tokensFromModelUsage(totals, model(4, 10, 78_949, 41_172))).toBe(totals);
    expect(tokensFromModelUsage(totals, model(5, 10, 78_949, 41_172))).not.toBe(totals);
  });

  it('does the same for a cost that has not moved since the last reading', () => {
    const spent = { reported: 0.1052, carried: 0 };
    expect(nextCostFromReading(spent, 0.1052)).toBe(spent);
    expect(nextCostFromReading(spent, 0.1053)).not.toBe(spent);
  });
});

/**
 * Claude Code 2.1.277 changed what a resumed counter does: it continues from
 * the total the transcript saved on the last clean exit. Measured 2026-09-22
 * with `scripts/probe-cost-resume.mjs` against 2.1.280: 0.9207782 before the
 * resume, 1.3533704 and 1.8096866 after it. The CLI reports where it starts
 * before any turn, and that reading is what these are fed.
 */
describe('a reopened session whose CLI remembers what it cost', () => {
  it('shows the saved total once, not twice', () => {
    let cost = rebasedCost(carriedCost(0.9207782), 0.9207782);
    expect(costTotal(cost), 'the bar does not move on the rebase').toBeCloseTo(0.9207782, 7);
    cost = nextCost(cost, { type: 'result', subtype: 'success', total_cost_usd: 1.3533704 });
    expect(costTotal(cost)).toBeCloseTo(1.3533704, 7);
    cost = nextCost(cost, { type: 'result', subtype: 'success', total_cost_usd: 1.8096866 });
    expect(costTotal(cost)).toBeCloseTo(1.8096866, 7);
  });

  it('a run that resumes from an older save keeps the difference', () => {
    // Spent 1.81 on screen, but the last CLEAN exit saved 0.92: the process
    // that spent the rest was killed and saved nothing.
    let cost = rebasedCost(carriedCost(1.8096866), 0.9207782);
    expect(costTotal(cost)).toBeCloseTo(1.8096866, 7);
    cost = nextCost(cost, { type: 'result', subtype: 'success', total_cost_usd: 1.3533704 });
    expect(costTotal(cost)).toBeCloseTo(1.8096866 - 0.9207782 + 1.3533704, 7);
  });

  it('changes nothing when the CLI starts from zero, as before 2.1.277', () => {
    const carried = carriedCost(1.2);
    expect(rebasedCost(carried, 0)).toBe(carried);
    expect(rebasedCost(carried, undefined)).toBe(carried);
    expect(rebasedCost(carried, Number.NaN)).toBe(carried);
  });

  it('shows what a session cost when it is opened from the history list', () => {
    // `startsFresh` has just cleared the figure; the CLI knows the real one.
    expect(costTotal(rebasedCost(NO_COST, 0.9207782))).toBeCloseTo(0.9207782, 7);
  });

  it('a reading that landed first is not counted twice', () => {
    // The live tick got there before the baseline: its reading already
    // includes what the carry holds.
    const doubled = nextCostFromReading(carriedCost(0.92), 0.95);
    expect(costTotal(rebasedCost(doubled, 0.92))).toBeCloseTo(0.95, 7);
  });

  it('still drops the carry on a /clear after the rebase', () => {
    let cost = rebasedCost(carriedCost(1.42), 0.92);
    cost = nextCost(cost, { type: 'result', subtype: 'success', total_cost_usd: 0.02 });
    expect(costTotal(cost)).toBe(0.02);
  });
});
