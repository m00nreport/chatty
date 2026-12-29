import { describe, it, expect, afterEach, vi } from 'vitest';
import { nextPauseOver, waitingLine } from '../webview-ui/src/session/waiting';

const retry = (over: Record<string, unknown> = {}) => ({
  type: 'system',
  subtype: 'api_retry',
  attempt: 2,
  max_retries: 5,
  retry_delay_ms: 8000,
  error_status: 529,
  ...over,
});

const limit = (rate_limit_info: unknown) => ({ type: 'rate_limit_event', rate_limit_info });

describe('a retry, which is a pause and not a hang', () => {
  it('says which attempt this is and what went wrong', () => {
    const line = waitingLine(retry());
    expect(line?.text).toBe('Retrying after a server error, attempt 2 of 5');
    expect(line?.label).toBe('Retrying, 2 of 5');
    expect(line?.title).toContain('Trying again in 8s');
    expect(line?.tone).toBe('quiet');
  });

  it('names the statuses that mean different things to whoever is waiting', () => {
    expect(waitingLine(retry({ error_status: 429 }))?.text).toContain('after a rate limit');
    expect(waitingLine(retry({ error_status: 408 }))?.text).toContain('after a timeout');
    expect(waitingLine(retry({ error_status: 503 }))?.text).toContain('after a server error');
    // Not one of the three, so the number itself is the honest answer.
    expect(waitingLine(retry({ error_status: 418 }))?.text).toContain('after an HTTP 418');
  });

  it('warns on the last attempt, because after it the turn fails', () => {
    expect(waitingLine(retry({ attempt: 4, max_retries: 5 }))?.tone).toBe('quiet');
    expect(waitingLine(retry({ attempt: 5, max_retries: 5 }))?.tone).toBe('warn');
  });

  it('still marks the pause when the counts are missing', () => {
    const line = waitingLine(retry({ attempt: undefined, max_retries: undefined }));
    expect(line?.text).toBe('Retrying after a server error');
    const bare = waitingLine(retry({ attempt: undefined, max_retries: undefined, error_status: null }));
    expect(bare?.text).toBe('Retrying');
    expect(bare?.title).toContain('Trying again');
  });
});

describe('a rate limit, which is a wall and not an error', () => {
  it('says nothing at all while everything is allowed', () => {
    // Drawing this would put a line on screen for every turn of every session.
    expect(waitingLine(limit({ status: 'allowed', rateLimitType: 'five_hour' }))).toBeUndefined();
  });

  it('draws the one warning that arrives before anything is turned away', () => {
    const line = waitingLine(
      limit({ status: 'allowed_warning', rateLimitType: 'five_hour', utilization: 0.92 })
    );
    // The number states it; the panel no longer adds a claim of its own.
    // `allowed_warning` is a THRESHOLD crossing - the frame carries
    // `surpassedThreshold` - and the thresholds are low enough that "Close to"
    // was printed beside 25% and argued with itself.
    expect(line?.text).toContain('The 5-hour limit is 92% used');
    expect(line?.label).toBe('Usage');
    expect(line?.tone).toBe('quiet');
    expect(line?.title).toContain('Work still goes through');
  });

  it('says when a reached limit lifts, which is the only question left', () => {
    const line = waitingLine(
      limit({ status: 'rejected', rateLimitType: 'seven_day_opus', resetsAt: 1_800_000_000 })
    );
    expect(line?.text).toContain('The 7-day Opus limit is reached');
    // The day half of the phrase is optional - it is there for a reset that is
    // not today, and this stamp's distance from today moves with the calendar.
    expect(line?.text).toMatch(/it resets (on .+ )?at \d/);
    expect(line?.label).toBe('Rate limited');
    // `danger`, not `warn`, since 2026-08-28. It shared an ink with the line
    // that says the limit is merely CLOSE, and was reported as the hardest
    // thing on screen to read while being the most important one on it. Work
    // still goes through on that one; on this one nothing does.
    expect(line?.tone).toBe('danger');
  });

  it('keeps the two limit lines in different tones, which is the whole point', () => {
    const close = waitingLine(limit({ status: 'allowed_warning', utilization: 0.99 }));
    const reached = waitingLine(limit({ status: 'rejected' }));
    expect(close?.tone).not.toBe(reached?.tone);
  });

  it('reads the reset stamp in either unit', () => {
    // The typings say `resetsAt?: number` and nothing about the unit, so both
    // are accepted. Guessing wrong by a thousand would answer with 1970.
    const seconds = waitingLine(limit({ status: 'rejected', resetsAt: 1_800_000_000 }));
    const millis = waitingLine(limit({ status: 'rejected', resetsAt: 1_800_000_000_000 }));
    expect(seconds?.text).toBe(millis?.text);
  });

  it('drops the clause rather than inventing a time', () => {
    expect(waitingLine(limit({ status: 'rejected', resetsAt: 0 }))?.text).toBe(
      'The usage limit is reached'
    );
    expect(waitingLine(limit({ status: 'rejected', resetsAt: 'soon' }))?.text).toBe(
      'The usage limit is reached'
    );
  });

  it('calls the overage window what the plan calls it, not the wire name', () => {
    // Reported 2026-12-17: "overage" is the wire's word and nobody knew it.
    expect(
      waitingLine(limit({ status: 'allowed_warning', rateLimitType: 'overage', utilization: 0.98 }))?.text
    ).toBe('The usage credit limit is 98% used');
  });

  it('tells the Fable window apart from the weekly one', () => {
    // It used to read "7-day limit", the same words as `seven_day`.
    expect(
      waitingLine(limit({ status: 'rejected', rateLimitType: 'seven_day_overage_included' }))?.text
    ).toBe('The Fable limit is reached');
  });

  it('falls back to a nameless window rather than printing the wire name', () => {
    expect(waitingLine(limit({ status: 'rejected', rateLimitType: 'something_new' }))?.text).toBe(
      'The usage limit is reached'
    );
  });

  it('reads utilization as the fraction the wire sends, not as a percentage', () => {
    // 0.75 arrives when three quarters of the week is used. Read as a
    // percentage instead, that printed as "1% used".
    const line = waitingLine(
      limit({ status: 'allowed_warning', rateLimitType: 'seven_day', utilization: 0.75 })
    );
    expect(line?.text).toContain('The 7-day limit is 75% used');
  });

  it('still says close when there is no share to state', () => {
    // Without a number the status is all that is known, and "close" is what it
    // means - so the claim survives exactly where nothing contradicts it.
    const line = waitingLine(limit({ status: 'allowed_warning', rateLimitType: 'seven_day' }));
    expect(line?.text).toContain('Close to the 7-day limit');
    expect(line?.label).toBe('Near the limit');
  });

  it('never rounds up to a limit that has not been reached', () => {
    const line = waitingLine(
      limit({ status: 'allowed_warning', rateLimitType: 'five_hour', utilization: 0.999 })
    );
    expect(line?.text).toContain('99% used');
  });

  it('reports past the cap rather than pretending a window stops at 100', () => {
    // Clamping here would be a wrong number, not a tidy one.
    const line = waitingLine(
      limit({ status: 'allowed_warning', rateLimitType: 'five_hour', utilization: 1.2 })
    );
    expect(line?.text).toContain('120% used');
  });

  it('ignores a frame with no readable info at all', () => {
    expect(waitingLine(limit(undefined))).toBeUndefined();
    expect(waitingLine(limit(null))).toBeUndefined();
    expect(waitingLine(limit('rejected'))).toBeUndefined();
    expect(waitingLine(limit({}))).toBeUndefined();
  });
});

describe('when a limit lifts, said in a way that survives a week', () => {
  // A 7-day window resets days away, and a bare clock time reads as today:
  // "it resets at 05:00 AM" on a Wednesday, for a Saturday reset.
  const dayName = (date: Date) => date.toLocaleDateString([], { weekday: 'long' });
  const wednesday = new Date(2026, 7, 26, 12, 0, 0);
  const at = (date: Date) => date.getTime();

  afterEach(() => {
    vi.useRealTimers();
  });

  const freeze = () => {
    vi.useFakeTimers();
    vi.setSystemTime(wednesday);
  };

  it('names the day when the reset is not today', () => {
    freeze();
    const saturday = new Date(2026, 7, 29, 5, 0, 0);
    const line = waitingLine(
      limit({ status: 'allowed_warning', rateLimitType: 'seven_day', utilization: 0.75, resetsAt: at(saturday) })
    );
    expect(dayName(saturday)).not.toBe(dayName(wednesday));
    expect(line?.text).toContain(`it resets on ${dayName(saturday)} at `);
  });

  it('says only the clock when the reset is today, where a day name is noise', () => {
    freeze();
    const tonight = new Date(2026, 7, 26, 23, 30, 0);
    const line = waitingLine(
      limit({ status: 'rejected', rateLimitType: 'five_hour', resetsAt: at(tonight) })
    );
    expect(line?.text).toContain('it resets at ');
    expect(line?.text).not.toContain(' on ');
  });

  it('falls back to a date once a weekday would be ambiguous', () => {
    freeze();
    // An overage window can be weeks out, and "Saturday" then means one of
    // several - so past six days the answer is a date, not a day name.
    const farOff = new Date(2026, 8, 20, 5, 0, 0);
    const line = waitingLine(
      limit({ status: 'rejected', rateLimitType: 'overage', resetsAt: at(farOff) })
    );
    expect(line?.text).toContain('it resets on ');
    expect(line?.text).not.toContain(dayName(farOff));
  });
});

describe('a pause, and the end of it', () => {
  const starts = { type: 'stream_event', event: { type: 'message_start' } };

  it('is a retry or a limit that is reached, not a limit that is close', () => {
    expect(waitingLine(retry())).toMatchObject({ pause: true, retryMs: 8000 });
    expect(waitingLine(limit({ status: 'rejected' }))?.pause).toBe(true);
    expect(waitingLine(limit({ status: 'allowed_warning', utilization: 0.27 }))?.pause).toBeUndefined();
  });

  it('is over once the next request begins, and not before', () => {
    let over = nextPauseOver(false, retry());
    expect(over).toBe(false);
    over = nextPauseOver(over, { type: 'system', subtype: 'status' });
    expect(over).toBe(false);
    over = nextPauseOver(over, starts);
    expect(over).toBe(true);
    // And the next one starts again.
    expect(nextPauseOver(over, retry({ attempt: 3 }))).toBe(false);
  });

  it('is not ended or begun by a subagent', () => {
    expect(nextPauseOver(false, { ...starts, parent_tool_use_id: 'a1' })).toBe(false);
    expect(nextPauseOver(true, { ...retry(), parent_tool_use_id: 'a1' })).toBe(true);
  });

  it('is left alone by a warning that stops nothing', () => {
    expect(nextPauseOver(true, limit({ status: 'allowed_warning', utilization: 0.9 }))).toBe(true);
  });
});

describe('everything else', () => {
  it('produces no line', () => {
    expect(waitingLine({ type: 'assistant' })).toBeUndefined();
    expect(waitingLine({ type: 'system', subtype: 'init' })).toBeUndefined();
    expect(waitingLine({ type: 'result', subtype: 'success' })).toBeUndefined();
    // The right subtype on the wrong frame type is not a retry.
    expect(waitingLine({ type: 'user', subtype: 'api_retry' })).toBeUndefined();
  });
});
