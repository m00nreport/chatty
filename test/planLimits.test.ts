import { describe, it, expect } from 'vitest';
import { planLimitsPill } from '../webview-ui/src/session/planLimits';

const window = (utilization: number | null, resetsAt: string | null = '2026-08-27T15:45:00Z') => ({
  utilization,
  resetsAt,
});

describe('the plan limits pill', () => {
  it('says nothing when there is nothing to report', () => {
    expect(planLimitsPill(undefined, false)).toBeUndefined();
    expect(planLimitsPill(undefined, true)).toBeUndefined();
  });

  it('says nothing for a session plan limits do not apply to', () => {
    // API key, Bedrock, Vertex - the field the CLI itself uses to say so.
    expect(
      planLimitsPill({ available: false, fiveHour: window(90), sevenDay: null }, true),
    ).toBeUndefined();
  });

  it('says nothing when neither window has anything usable', () => {
    expect(planLimitsPill({ available: true, fiveHour: null, sevenDay: null }, true)).toBeUndefined();
    expect(
      planLimitsPill(
        { available: true, fiveHour: window(null), sevenDay: window(null) },
        true,
      ),
    ).toBeUndefined();
  });

  it('shows nothing at all when the switch is off, at ANY utilization', () => {
    // Reported 2026-08-28: the owner unticked "Plan limit meters" while the
    // pill read `H 100%` and it stayed on screen. It used to self-gate - off
    // still drew it past 80% - so the checkbox did nothing in exactly the
    // situation that makes someone reach for it.
    for (const utilization of [0, 42, 79, 80, 99, 100]) {
      const limits = { available: true, fiveHour: window(utilization), sevenDay: window(10) };
      expect(planLimitsPill(limits, false)).toBeUndefined();
    }
  });

  it('shows whatever is usable when the switch is on, however little is used', () => {
    const limits = { available: true, fiveHour: window(42), sevenDay: window(10) };
    expect(planLimitsPill(limits, true)?.label).toBe('H 42% · W 10%');
  });

  it('has no threshold left to hold: the switch is the whole gate', () => {
    // This test used to pin 79-stays-away / 80-draws, which was the rule until
    // the self-gating went. Kept rather than deleted, pointed at what replaced
    // it, so nobody re-derives a threshold from the fact that one used to
    // exist.
    for (const utilization of [79, 80]) {
      const limits = { available: true, fiveHour: window(utilization), sevenDay: null };
      expect(planLimitsPill(limits, false)).toBeUndefined();
      expect(planLimitsPill(limits, true)?.label).toBe(`H ${utilization}%`);
    }
  });

  it('shows BOTH windows, not just the fuller one', () => {
    const limits = { available: true, fiveHour: window(30), sevenDay: window(91) };
    const pill = planLimitsPill(limits, true);
    expect(pill?.label).toBe('H 30% · W 91%');
  });

  it('keeps each window in a fixed position, whichever one is ahead', () => {
    // A figure that moves from one side to the other when the windows swap
    // order is a figure nobody can read at a glance.
    const fiveHourAhead = planLimitsPill(
      { available: true, fiveHour: window(90), sevenDay: window(20) },
      true,
    );
    const weeklyAhead = planLimitsPill(
      { available: true, fiveHour: window(20), sevenDay: window(90) },
      true,
    );
    expect(fiveHourAhead?.label.indexOf('H ')).toBe(0);
    expect(weeklyAhead?.label.indexOf('H ')).toBe(0);
  });

  it('shows one figure when the CLI reports only one window', () => {
    expect(
      planLimitsPill({ available: true, fiveHour: window(90), sevenDay: null }, true)?.label,
    ).toBe('H 90%');
    expect(
      planLimitsPill({ available: true, fiveHour: null, sevenDay: window(90) }, true)?.label,
    ).toBe('W 90%');
  });

  it('spells out in the tooltip what each letter on the pill stands for', () => {
    const limits = { available: true, fiveHour: window(30), sevenDay: window(91) };
    const title = planLimitsPill(limits, true)?.title ?? '';
    expect(title).toContain('30%');
    expect(title).toContain('91%');
    expect(title).toContain('5-hour');
    expect(title).toContain('weekly');
    expect(title).toContain('H: ');
    expect(title).toContain('W: ');
  });

  it('says when a window resets, and says nothing extra when it does not know', () => {
    const withReset = planLimitsPill(
      { available: true, fiveHour: window(85, '2026-08-27T15:45:00Z'), sevenDay: null },
      true,
    );
    expect(withReset?.title).toContain('resets');

    const withoutReset = planLimitsPill(
      { available: true, fiveHour: window(85, null), sevenDay: null },
      true,
    );
    expect(withoutReset?.title).not.toContain('resets');
  });

  it('treats an unparseable reset time as unknown rather than throwing', () => {
    const pill = planLimitsPill(
      { available: true, fiveHour: window(85, 'not-a-date'), sevenDay: null },
      true,
    );
    expect(pill?.title).not.toContain('resets');
  });

  it('ignores a window with an unusable utilization rather than crashing on it', () => {
    const limits = {
      available: true,
      fiveHour: { utilization: Number.NaN, resetsAt: null },
      sevenDay: window(60),
    };
    const pill = planLimitsPill(limits, true);
    expect(pill?.label).toBe('W 60%');
  });

  it('never prints above 100%, whatever the CLI reports', () => {
    // Reported 2026-08-28 with a screenshot reading `H 101%`. The typings say
    // these windows are 0-100; the wire says otherwise, which is the usual
    // order of events for an SDK field in this repo. At 101% and at 100% the
    // answer to "how much is left" is the same, and the extra point reads as a
    // bug in the panel.
    const limits = { available: true, fiveHour: window(101), sevenDay: window(137.4) };
    expect(planLimitsPill(limits, true)?.label).toBe('H 100% · W 100%');
  });

  it('still says so in the tooltip, where there is room for it', () => {
    // The clamp is about the glanceable figure, not about hiding the reading.
    const title = planLimitsPill({ available: true, fiveHour: window(101), sevenDay: null }, true)?.title ?? '';
    expect(title).toContain('100%');
  });

  it('shows a genuine zero rather than treating it as nothing to report', () => {
    const limits = { available: true, fiveHour: window(0), sevenDay: null };
    expect(planLimitsPill(limits, true)?.label).toBe('H 0%');
  });
});
