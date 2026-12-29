/**
 * Whether a plan-limit warning has already been said, in this tab or any
 * other, so the panel says it once rather than in every session.
 *
 * Reported 2026-12-17 and again 2026-12-18: a warning that the overage limit
 * is nearly used sat under every message, then, once that was fixed
 * inside a session, opened every NEW session. The CLI sends the frame on each
 * request once a threshold is passed, weeks before the reset, and a frame
 * carries nothing saying it was sent before. The owner's rule: if nothing has
 * changed, nothing new appears.
 *
 * The host decides, once per frame as it arrives, and puts `LIMIT_REPEAT` on
 * a repeat; the fold then updates the line where it stands, or draws nothing
 * when this tab has none. What was said is kept per window in globalState
 * (`LIMIT_NOTICES_KEY`), because a plan limit is an account fact and a new
 * tab or a reload is not news.
 *
 * News is a new period or a higher threshold. A reached limit is never a
 * repeat: each refused send is news, and the live strip reads the newest line.
 *
 * No imports, so the panel can share the field's spelling cheaply.
 */

export const LIMIT_REPEAT = 'companion_limitRepeat';

export const LIMIT_NOTICES_KEY = 'claudeCodeCompanion.limitNotices';

/**
 * Which limit window a rate-limit frame is about, the one spelling the host's
 * record and the panel's line key share: two would let a repeat marked for one
 * window update or swallow the line of another.
 */
export function limitWindow(info: { rateLimitType?: unknown }): string {
  return typeof info.rateLimitType === 'string' ? info.rateLimitType : 'usage';
}

/** Per window: the reset of the period it was said for, and the highest threshold said. */
export type SaidLimits = Record<string, { resetsAt?: number; threshold?: number }>;

/**
 * Two resets this close name one period. Defensive rather than measured: the
 * repeating frames on the reporting account could not be read here, and an
 * hour is far shorter than the shortest window (five hours).
 */
const SAME_PERIOD_S = 3600;

function seconds(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return undefined;
  }
  return value < 1e12 ? value : value / 1000;
}

function fraction(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

/**
 * Whether `frame` repeats a warning already said, and what to keep when the
 * kept record changes (`said` is absent when it does not). `now` is in
 * seconds: a kept period whose reset has passed is over, whatever the frame
 * carries.
 */
export function sayLimit(
  kept: SaidLimits | undefined,
  frame: unknown,
  now: number
): { repeat: boolean; said?: SaidLimits } {
  if (typeof frame !== 'object' || frame === null || (frame as { type?: unknown }).type !== 'rate_limit_event') {
    return { repeat: false };
  }
  const info = (frame as { rate_limit_info?: unknown }).rate_limit_info;
  if (typeof info !== 'object' || info === null) {
    return { repeat: false };
  }
  const { status, resetsAt: rawReset, surpassedThreshold } = info as Record<string, unknown>;
  if (status !== 'allowed_warning') {
    return { repeat: false };
  }
  const window = limitWindow(info);
  const resetsAt = seconds(rawReset);
  const threshold = fraction(surpassedThreshold);
  // Own keys only: a window named `constructor` must not find Object's.
  const before = kept && Object.prototype.hasOwnProperty.call(kept, window) ? kept[window] : undefined;
  // Nothing to tell a later warning by, so it is news each time, as every
  // keyed line was before: a warning about a new window hours later must not
  // be taken for this one. Every frame measured so far carries a reset.
  if (before === undefined && resetsAt === undefined && threshold === undefined) {
    return { repeat: false };
  }

  // A reset missing on either side is no evidence of a new period; a kept
  // reset already behind us is.
  const newPeriod =
    before?.resetsAt !== undefined &&
    (before.resetsAt <= now || (resetsAt !== undefined && Math.abs(resetsAt - before.resetsAt) >= SAME_PERIOD_S));
  const higher =
    threshold !== undefined && (before?.threshold === undefined || threshold > before.threshold);
  const repeat = before !== undefined && !newPeriod && !higher;

  // Within a period the first reset stands, so a jittering one writes nothing.
  const same = newPeriod ? undefined : before;
  const nextReset = same?.resetsAt ?? resetsAt;
  const nextThreshold = Math.max(threshold ?? 0, same?.threshold ?? 0) || undefined;
  if (nextReset === undefined && nextThreshold === undefined) {
    // Nothing left to tell a later warning by: no record, as for a first one.
    const rest = { ...kept };
    delete rest[window];
    return before === undefined ? { repeat } : { repeat, said: rest };
  }
  const next = {
    ...(nextReset !== undefined ? { resetsAt: nextReset } : {}),
    ...(nextThreshold !== undefined ? { threshold: nextThreshold } : {}),
  };
  const changed = before === undefined || before.resetsAt !== next.resetsAt || before.threshold !== next.threshold;
  return changed ? { repeat, said: { ...kept, [window]: next } } : { repeat };
}
