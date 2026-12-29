import { describe, expect, it } from 'vitest';
import { sayLimit } from '../src/limitNotice';
import type { SaidLimits } from '../src/limitNotice';

/** Before every reset below, so no kept period has run out unless a test says so. */
const NOW = 1_797_000_000;

const frame = (info: Record<string, unknown>) => ({ type: 'rate_limit_event', rate_limit_info: info });
const warning = (over: Record<string, unknown> = {}) =>
  frame({ status: 'allowed_warning', rateLimitType: 'overage', utilization: 0.98, resetsAt: 1_798_761_600, ...over });

/** Feed frames in order, the way the host does, and say which were repeats. */
function run(frames: unknown[], kept?: SaidLimits): boolean[] {
  let said = kept;
  return frames.map((one) => {
    const answer = sayLimit(said, one, NOW);
    said = answer.said ?? said;
    return answer.repeat;
  });
}

describe('a plan-limit warning, said once', () => {
  it('says the first one and keeps what it said', () => {
    const answer = sayLimit(undefined, warning(), NOW);
    expect(answer.repeat).toBe(false);
    expect(answer.said).toEqual({ overage: { resetsAt: 1_798_761_600 } });
  });

  it('calls the same warning again a repeat, whatever the share says', () => {
    // The reported case: every request, weeks before the reset.
    expect(run([warning(), warning({ utilization: 0.99 }), warning()])).toEqual([false, true, true]);
  });

  it('remembers across sessions, which is the point of keeping it', () => {
    const kept: SaidLimits = { overage: { resetsAt: 1_798_761_600 } };
    expect(sayLimit(kept, warning(), NOW)).toEqual({ repeat: true });
  });

  it('says it again for a new period', () => {
    expect(run([warning(), warning({ resetsAt: 1_798_761_600 + 5 * 3600 })])).toEqual([false, false]);
  });

  it('does not take a reset that moved by seconds for a new period', () => {
    expect(run([warning(), warning({ resetsAt: 1_798_761_600 + 59 })])).toEqual([false, true]);
  });

  it('does not take a reset missing on one frame for a new period', () => {
    expect(run([warning(), warning({ resetsAt: undefined }), warning()])).toEqual([false, true, true]);
  });

  it('says it again when a higher threshold is crossed, and not when a lower one is reported', () => {
    expect(
      run([
        warning({ surpassedThreshold: 0.5 }),
        warning({ surpassedThreshold: 0.75 }),
        warning({ surpassedThreshold: 0.5 }),
        warning({ surpassedThreshold: 0.75 }),
      ])
    ).toEqual([false, false, true, true]);
  });

  it('keeps nothing for a warning that names neither a reset nor a threshold', () => {
    const bare = warning({ resetsAt: undefined });
    expect(sayLimit(undefined, bare, NOW)).toEqual({ repeat: false });
    expect(run([bare, bare])).toEqual([false, false]);
  });

  it('keeps each window apart', () => {
    expect(run([warning(), warning({ rateLimitType: 'seven_day', resetsAt: 1_797_681_600 })])).toEqual([false, false]);
  });

  it('reads a reset in milliseconds as the same moment', () => {
    expect(run([warning(), warning({ resetsAt: 1_798_761_600_000 })])).toEqual([false, true]);
  });

  it('never calls a reached limit a repeat, and keeps nothing for it', () => {
    const reached = frame({ status: 'rejected', rateLimitType: 'five_hour', resetsAt: 1_800_000_000 });
    expect(sayLimit({ five_hour: { resetsAt: 1_800_000_000 } }, reached, NOW)).toEqual({ repeat: false });
  });

  it('leaves every other frame alone', () => {
    expect(sayLimit(undefined, frame({ status: 'allowed', rateLimitType: 'seven_day' }), NOW)).toEqual({ repeat: false });
    expect(sayLimit(undefined, { type: 'assistant' }, NOW)).toEqual({ repeat: false });
    expect(sayLimit(undefined, { type: 'rate_limit_event' }, NOW)).toEqual({ repeat: false });
    expect(sayLimit(undefined, null, NOW)).toEqual({ repeat: false });
  });

  it('takes a kept period whose reset has passed for over, even when the frame names none', () => {
    // Found in the 0.8.12 review: without the clock, a later period's frames
    // that left the reset out counted as repeats for good.
    const kept: SaidLimits = { overage: { resetsAt: NOW - 60 } };
    const answer = sayLimit(kept, warning({ resetsAt: undefined }), NOW);
    expect(answer.repeat).toBe(false);
    expect(answer.said).toEqual({});
  });

  it('does not take a window named like an Object method for one already said', () => {
    expect(sayLimit({}, warning({ rateLimitType: 'constructor' }), NOW).repeat).toBe(false);
  });
});
