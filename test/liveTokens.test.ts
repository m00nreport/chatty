import { describe, it, expect } from 'vitest';
import {
  NO_LIVE_TOKENS,
  nextLiveTokens,
  liveInOut,
  liveSubagentTokens,
  rebaseLiveTokens,
} from '../src/liveTokens';

/**
 * The gap this closes: `nextTokens` (usage.ts) only reads a `result`, which
 * lands once per turn - so a turn that runs long (heavy tool use, a subagent
 * fan-out) leaves the bar frozen at the previous turn's number the whole
 * time, then jumps. This is the running estimate for the CURRENT turn,
 * summed on top of the frozen total while one is in flight, and discarded
 * the moment a `result` replaces it with the real figure.
 */

const usage = (over: Record<string, number | null> = {}) => ({
  input_tokens: 0,
  output_tokens: 0,
  cache_creation_input_tokens: 0,
  cache_read_input_tokens: 0,
  ...over,
});

const messageStart = (over: Record<string, number | null> = {}) => ({
  type: 'stream_event',
  event: { type: 'message_start', message: { usage: usage(over) } },
});

const messageDelta = (over: Record<string, number | null> = {}) => ({
  type: 'stream_event',
  event: { type: 'message_delta', usage: usage(over) },
});

const messageStop = () => ({ type: 'stream_event', event: { type: 'message_stop' } });

const taskProgress = (taskId: string, totalTokens: number) => ({
  type: 'system',
  subtype: 'task_progress',
  task_id: taskId,
  usage: { total_tokens: totalTokens, tool_uses: 1, duration_ms: 100 },
});

const turnStarts = () => ({ type: 'system', subtype: 'init' });
const result = () => ({ type: 'result', subtype: 'success' });

describe('the live estimate for the turn in flight', () => {
  it('starts at zero', () => {
    expect(liveInOut(NO_LIVE_TOKENS)).toBe(0);
  });

  it('grows as the main loop message streams in', () => {
    let state = NO_LIVE_TOKENS;
    // The cache re-read rides along on every one of these and is counted in
    // none of them - see the second describe block for why that matters.
    state = nextLiveTokens(state, messageStart({ input_tokens: 500, cache_read_input_tokens: 2000 }));
    expect(liveInOut(state)).toBe(500);

    state = nextLiveTokens(state, messageDelta({ input_tokens: 500, cache_read_input_tokens: 2000, output_tokens: 50 }));
    expect(liveInOut(state)).toBe(550);

    // A later delta REPLACES the message's running total, same as nextTokens
    // replaces the session total - it does not add another 120 on top.
    state = nextLiveTokens(state, messageDelta({ input_tokens: 500, cache_read_input_tokens: 2000, output_tokens: 120 }));
    expect(liveInOut(state)).toBe(620);
  });

  it('settles a finished message and keeps counting the next one in the same turn', () => {
    let state = NO_LIVE_TOKENS;
    state = nextLiveTokens(state, messageStart({ input_tokens: 100 }));
    state = nextLiveTokens(state, messageDelta({ input_tokens: 100, output_tokens: 2500 }));
    state = nextLiveTokens(state, messageStop());
    expect(liveInOut(state)).toBe(2600);

    // A tool round-trip inside the same turn opens a second message.
    state = nextLiveTokens(state, messageStart({ input_tokens: 2650 }));
    expect(liveInOut(state)).toBe(2600 + 2650);
  });

  it('tracks subagent contributions, replacing per task rather than summing repeats', () => {
    let state = NO_LIVE_TOKENS;
    state = nextLiveTokens(state, taskProgress('agent-a', 1000));
    expect(liveSubagentTokens(state)).toBe(1000);

    state = nextLiveTokens(state, taskProgress('agent-a', 1500));
    expect(liveSubagentTokens(state)).toBe(1500);

    state = nextLiveTokens(state, taskProgress('agent-b', 300));
    expect(liveSubagentTokens(state)).toBe(1800);
  });

  it('keeps the main loop and the subagents apart, since they are not one unit', () => {
    let state = NO_LIVE_TOKENS;
    state = nextLiveTokens(state, messageStart({ input_tokens: 400 }));
    state = nextLiveTokens(state, taskProgress('agent-a', 900));
    expect(liveInOut(state)).toBe(400);
    expect(liveSubagentTokens(state)).toBe(900);
  });

  it('resets when a new turn begins', () => {
    let state = NO_LIVE_TOKENS;
    state = nextLiveTokens(state, messageStart({ input_tokens: 5000 }));
    state = nextLiveTokens(state, taskProgress('agent-a', 900));
    expect(liveInOut(state)).toBeGreaterThan(0);

    state = nextLiveTokens(state, turnStarts());
    expect(state).toBe(NO_LIVE_TOKENS);
  });

  it('resets when the authoritative result lands, so the real total is never doubled', () => {
    let state = NO_LIVE_TOKENS;
    state = nextLiveTokens(state, messageStart({ input_tokens: 5000 }));
    state = nextLiveTokens(state, result());
    expect(state).toBe(NO_LIVE_TOKENS);
  });

  it('ignores anything that carries no usage signal', () => {
    const some = nextLiveTokens(NO_LIVE_TOKENS, messageStart({ input_tokens: 40 }));
    expect(nextLiveTokens(some, { type: 'assistant' })).toBe(some);
    expect(nextLiveTokens(some, { type: 'stream_event', event: { type: 'content_block_delta' } })).toBe(some);
    expect(nextLiveTokens(some, { type: 'system', subtype: 'thinking_tokens' })).toBe(some);
  });

  it('treats an unusable number as zero rather than poisoning the total', () => {
    const state = nextLiveTokens(
      NO_LIVE_TOKENS,
      messageStart({ input_tokens: Number.NaN, output_tokens: -5 }),
    );
    expect(liveInOut(state)).toBe(0);

    const withAgent = nextLiveTokens(state, {
      type: 'system',
      subtype: 'task_progress',
      task_id: 'x',
      usage: { total_tokens: 'lots', tool_uses: 1, duration_ms: 1 },
    });
    expect(liveSubagentTokens(withAgent)).toBe(0);
  });

  it('ignores a task_progress frame with no task id', () => {
    const state = nextLiveTokens(NO_LIVE_TOKENS, {
      type: 'system',
      subtype: 'task_progress',
      usage: { total_tokens: 500, tool_uses: 1, duration_ms: 1 },
    });
    expect(state).toBe(NO_LIVE_TOKENS);
  });
});

/**
 * The bug this shipped with, reported the same day with a screenshot: the bar
 * read **5.1M** on a session whose own tooltip said 6,418 tokens in and out
 * and 1.7M processed counting every re-read. A single turn cannot have run
 * through three times what the whole session did.
 *
 * Two mistakes, one cause - the live figure was measuring a different
 * quantity from the number it was being added to:
 *
 * - It summed all four counters, while the bar shows `inOut` (input plus
 *   output, nothing the cache did). So a "total" was being added to an
 *   "in and out".
 * - Summing `cache_read_input_tokens` across the messages of one turn is the
 *   quadratic re-read trap `usage.ts` documents at length: every request
 *   re-reads the WHOLE cached prefix, so seven tool round-trips over a 72%
 *   full 1M window add seven times 720k and land at 5.04M - which is exactly
 *   the reported figure.
 */
describe('the live estimate measures what the bar measures', () => {
  it('does not report millions for a turn that re-read one cached prefix', () => {
    // The reported session, rebuilt: a 720k prefix (72% of a 1M window) read
    // back on each of seven tool round-trips, with the small real traffic
    // that tooltip actually described - 10 sent across the session, a few
    // thousand answered.
    const PREFIX = 720_000;
    let state = NO_LIVE_TOKENS;
    for (let round = 0; round < 7; round += 1) {
      state = nextLiveTokens(
        state,
        messageStart({ input_tokens: 2, cache_read_input_tokens: PREFIX }),
      );
      state = nextLiveTokens(
        state,
        messageDelta({ input_tokens: 2, cache_read_input_tokens: PREFIX, output_tokens: 300 }),
      );
      state = nextLiveTokens(state, messageStop());
    }

    // 7 x (2 + 300). The re-reads are not the conversation and are not here.
    expect(liveInOut(state)).toBe(2114);
    // The number that shipped. Pinned so the trap cannot come back quietly.
    expect(liveInOut(state)).toBeLessThan(10_000);
  });

  it('leaves cache writes out too, exactly as inOut does', () => {
    // A cache WRITE is a real token sent once, so it belongs in `fresh` - but
    // the bar does not show `fresh`, it shows `inOut`, and this rides on the
    // bar.
    const state = nextLiveTokens(
      NO_LIVE_TOKENS,
      messageStart({ input_tokens: 40, cache_creation_input_tokens: 263_000 }),
    );
    expect(liveInOut(state)).toBe(40);
  });

  it('keeps a subagent total out of the bar figure, because it is not the same unit', () => {
    // `task_progress.usage.total_tokens` is a grand total - the SDK offers no
    // breakdown - so it carries that subagent's own cache re-reads inside it.
    // Adding it to an in-and-out figure is the same category error in
    // miniature, so it is reported separately and named as a total.
    let state = nextLiveTokens(NO_LIVE_TOKENS, messageStart({ input_tokens: 5, output_tokens: 95 }));
    state = nextLiveTokens(state, taskProgress('agent-a', 900_000));

    expect(liveInOut(state)).toBe(100);
    expect(liveSubagentTokens(state)).toBe(900_000);
  });

  it('still replaces per subagent rather than summing every repeat', () => {
    let state = nextLiveTokens(NO_LIVE_TOKENS, taskProgress('agent-a', 1000));
    state = nextLiveTokens(state, taskProgress('agent-a', 1500));
    state = nextLiveTokens(state, taskProgress('agent-b', 300));
    expect(liveSubagentTokens(state)).toBe(1800);
  });

  it('clears both halves when the turn ends', () => {
    let state = nextLiveTokens(NO_LIVE_TOKENS, messageStart({ input_tokens: 500 }));
    state = nextLiveTokens(state, taskProgress('agent-a', 900));
    state = nextLiveTokens(state, result());
    expect(liveInOut(state)).toBe(0);
    expect(liveSubagentTokens(state)).toBe(0);
  });
});

/**
 * The SDK types `MessageDeltaUsage.input_tokens` as `number | null`, and
 * `usableCount` turns a null into 0 - so a replace that re-reads the input off
 * every delta would drop this call's whole input contribution, and
 * `message_stop` would then fold the wrong figure permanently into `settled`.
 *
 * Measured 2026-08-26 with `node scripts/probe-stream-usage.mjs`: the CLI
 * carries a numeric `input_tokens` on every delta it actually sends, so this
 * is a guard against a shape the types permit rather than one seen on the
 * wire. It is here because the SDK is pinned exact for a reason - a breaking
 * change there does not bump the major - and because the failure is silent.
 */
describe('a delta that omits the input it was told at the start', () => {
  it('keeps the input rather than counting it as nothing', () => {
    let state = nextLiveTokens(NO_LIVE_TOKENS, messageStart({ input_tokens: 4000, output_tokens: 1 }));
    expect(liveInOut(state)).toBe(4001);

    state = nextLiveTokens(state, messageDelta({ input_tokens: null, output_tokens: 900 }));
    expect(liveInOut(state)).toBe(4900);
  });

  it('does not carry it into what message_stop settles either', () => {
    let state = nextLiveTokens(NO_LIVE_TOKENS, messageStart({ input_tokens: 4000, output_tokens: 1 }));
    state = nextLiveTokens(state, messageDelta({ input_tokens: null, output_tokens: 900 }));
    state = nextLiveTokens(state, messageStop());
    expect(liveInOut(state)).toBe(4900);
  });

  it('still takes a real input_tokens over the remembered one', () => {
    let state = nextLiveTokens(NO_LIVE_TOKENS, messageStart({ input_tokens: 4000, output_tokens: 1 }));
    // Cumulative, verified by the same probe: a later figure replaces rather
    // than adds, so a delta reporting more input than the start is the truth.
    state = nextLiveTokens(state, messageDelta({ input_tokens: 4200, output_tokens: 900 }));
    expect(liveInOut(state)).toBe(5100);
  });
});

/**
 * What happens when the authoritative figure catches up mid-turn.
 *
 * Since 2026-08-28 the host asks the CLI for `model_usage` every two seconds
 * while a turn runs, so the estimate is no longer standing in for the whole
 * turn - only for the part of it the CLI has not counted yet.
 */
describe('re-basing the estimate on a reading that has just landed', () => {
  const stream = (event: unknown) => ({ type: 'stream_event', event });
  const start = (input: number, output = 0) =>
    stream({ type: 'message_start', message: { usage: { input_tokens: input, output_tokens: output } } });
  const stop = () => stream({ type: 'message_stop' });

  it('drops the finished calls, which the reading already counts', () => {
    let live = nextLiveTokens(NO_LIVE_TOKENS, start(100, 40));
    live = nextLiveTokens(live, stop());
    expect(liveInOut(live)).toBe(140);
    expect(liveInOut(rebaseLiveTokens(live))).toBe(0);
  });

  it('KEEPS the call still streaming, which no reading can have seen', () => {
    // Zeroing this too is the version that looks tidier and makes the figure
    // dip by the in-flight call every two seconds - a number moving backwards
    // for no reason a reader could explain.
    let live = nextLiveTokens(NO_LIVE_TOKENS, start(100, 40));
    live = nextLiveTokens(live, stop());
    live = nextLiveTokens(live, start(70, 5));
    expect(liveInOut(live)).toBe(215);
    expect(liveInOut(rebaseLiveTokens(live))).toBe(75);
  });

  it('leaves the subagent totals alone - a different unit, shown separately', () => {
    const live = nextLiveTokens(NO_LIVE_TOKENS, {
      type: 'system',
      subtype: 'task_progress',
      task_id: 'a',
      usage: { total_tokens: 9000 },
    });
    expect(liveSubagentTokens(rebaseLiveTokens(live))).toBe(9000);
  });

  it('returns the same object when there is nothing settled to drop', () => {
    // So a tick on an idle panel cannot cause a render on its own.
    expect(rebaseLiveTokens(NO_LIVE_TOKENS)).toBe(NO_LIVE_TOKENS);
  });
});
