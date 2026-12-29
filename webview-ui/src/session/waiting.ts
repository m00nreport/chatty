/**
 * The two frames that say a pause is a pause.
 *
 * `api_retry` and `rate_limit_event` both arrive at moments when nothing else
 * does: the CLI is asleep between attempts, or it has been turned away. With
 * neither drawn, the strip kept showing whatever it last said and the spinner
 * kept spinning, which is indistinguishable from a hang - the one thing the
 * live strip exists to rule out.
 *
 * The overage block on a rate-limit frame is deliberately untouched. It is
 * about money and buying credits, not about this pause, and it belongs with
 * the plan-limits item rather than here.
 */

import { limitWindow } from '../../../src/limitNotice';

type FrameLike = {
  type?: unknown;
  subtype?: unknown;
  attempt?: unknown;
  max_retries?: unknown;
  retry_delay_ms?: unknown;
  error_status?: unknown;
  rate_limit_info?: unknown;
};

type RateLimitLike = {
  status?: unknown;
  rateLimitType?: unknown;
  utilization?: unknown;
  resetsAt?: unknown;
};

export type WaitingLine = {
  /** The whole sentence, for the transcript. */
  text: string;
  /** Two or three words, for the live strip's heading. */
  label: string;
  /** The detail a line has no room for. */
  title: string;
  /**
   * `quiet` is for a warning that arrived before anything went wrong, which is
   * the only kind worth having. `warn` is for a pause with a cost - a retry
   * burning its attempts. `danger` is for work being turned AWAY, which today
   * is one thing: a plan limit already reached.
   *
   * The third one was added 2026-08-28, on a report that the reached-limit line
   * was the hardest thing on screen to read while being the most important. It
   * had shared `warn` with the line that says the limit is merely close, so the
   * two looked alike and the CSS had no way to tell them apart.
   */
  tone: 'quiet' | 'warn' | 'danger';
  /**
   * What this line is ABOUT, when saying it twice in a row would say
   * nothing twice.
   *
   * The transcript keeps one line per key: a second one REPLACES the first,
   * and is drawn at the bottom unless the host marked its frame a repeat
   * (`LIMIT_REPEAT`, `src/limitNotice.ts`). Set for the rate-limit lines, because
   * Claude Code reports its usage every turn once a threshold is passed and
   * the only thing that changes is the share - reported 2026-08-30 as a
   * column of them, and again after a first fix that compared the TEXT and
   * so let `25% used` and `26% used` both through.
   *
   * Left undefined on the retry line, whose repeats are not repeats: it
   * counts the attempts, and losing one loses which attempt failed.
   */
  key?: string;
  /**
   * The CLI is working on this rather than waiting it out - a compaction in
   * progress, where a retry or a limit is time spent standing still. The live
   * strip's mascot squints for it. Stated by the line rather than read off
   * `tone`, which is a paint choice.
   */
  busy?: true;
  /**
   * Nothing goes through until this is over, so the live strip says it instead
   * of what Claude was doing. Set for a retry and for a limit that is reached.
   * A limit that is only close stops nothing: until 2026-12-29 it took the
   * strip's heading too, and "Usage" stood there while Claude thought and
   * wrote its answer.
   */
  pause?: true;
  /** How long the CLI waits before it tries again, in milliseconds. */
  retryMs?: number;
};

/** A number the sentence can use: real, finite, above zero. */
function positive(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

/**
 * An HTTP status in words. The number alone is jargon, and the three that
 * actually turn up here mean quite different things to whoever is waiting.
 */
function statusReason(status: unknown): string | undefined {
  const code = positive(status);
  if (code === undefined) {
    return undefined;
  }
  if (code === 429) {
    return 'a rate limit';
  }
  if (code >= 500) {
    return 'a server error';
  }
  if (code === 408) {
    return 'a timeout';
  }
  return `an HTTP ${code}`;
}

/** Which window was hit, in the words the plan uses rather than the wire's. */
const WINDOWS: Record<string, string> = {
  five_hour: '5-hour',
  seven_day: '7-day',
  seven_day_opus: '7-day Opus',
  seven_day_sonnet: '7-day Sonnet',
  // In the words of Claude Code's own docs and changelog: "the weekly Fable
  // limit", "usage credits". "7-day" here read exactly like `seven_day`, so
  // two different limits said one thing, and "overage" is the wire's word.
  seven_day_overage_included: 'Fable',
  overage: 'usage credit',
};

/** How many calendar days from today a moment falls on - not a span in hours. */
function daysFromToday(when: Date): number {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const that = new Date(when.getFullYear(), when.getMonth(), when.getDate()).getTime();
  return Math.round((that - today) / 86_400_000);
}

/**
 * When the limit lifts, as a phrase that says which day whenever it is not
 * today - "at 05:00 AM" only ever means tonight, and a 7-day window resets
 * days away. Shown on a Wednesday, a Saturday reset read as this morning.
 *
 * Past six days the day name stops being an answer: an overage window can be
 * weeks out, and "Saturday" would then be one of several, so a date takes over.
 *
 * The typings say `resetsAt?: number` and nothing about its unit, so both are
 * accepted: anything below the year 2001 in milliseconds is read as seconds.
 * Guessing wrong by a factor of a thousand would put the answer in 1970.
 */
function resetsAt(value: unknown): string | undefined {
  const stamp = positive(value);
  if (stamp === undefined) {
    return undefined;
  }
  const ms = stamp < 1e12 ? stamp * 1000 : stamp;
  const when = new Date(ms);
  if (Number.isNaN(when.getTime())) {
    return undefined;
  }
  const clock = clockTime(when);
  const days = daysFromToday(when);
  if (days === 0) {
    return `at ${clock}`;
  }
  if (days >= 1 && days <= 6) {
    return `on ${when.toLocaleDateString([], { weekday: 'long' })} at ${clock}`;
  }
  // A stamp already behind us lands here too, where a date reads as the oddity
  // it is rather than as a day name that sounds like it is still coming.
  return `on ${when.toLocaleDateString([], { month: 'short', day: 'numeric' })} at ${clock}`;
}

/** A delay in whole seconds, for the tooltip. */
function delay(value: unknown): string | undefined {
  const ms = positive(value);
  return ms === undefined ? undefined : `${Math.max(1, Math.round(ms / 1000))}s`;
}

function retryLine(message: FrameLike): WaitingLine {
  const attempt = positive(message.attempt);
  const most = positive(message.max_retries);
  const reason = statusReason(message.error_status);

  const counted = attempt !== undefined && most !== undefined ? `attempt ${attempt} of ${most}` : undefined;
  const parts = ['Retrying'];
  if (reason) {
    parts.push(`after ${reason}`);
  }
  const text = counted ? `${parts.join(' ')}, ${counted}` : parts.join(' ');

  const waited = delay(message.retry_delay_ms);
  const title = waited
    ? `The request failed. Trying again in ${waited}.`
    : 'The request failed. Trying again.';

  return {
    text,
    label: attempt !== undefined && most !== undefined ? `Retrying, ${attempt} of ${most}` : 'Retrying',
    title,
    pause: true,
    ...(positive(message.retry_delay_ms) ? { retryMs: message.retry_delay_ms as number } : {}),
    // The last attempt is the one worth noticing: after it the turn fails.
    tone: attempt !== undefined && most !== undefined && attempt >= most ? 'warn' : 'quiet',
  };
}

function rateLimitLine(info: RateLimitLike): WaitingLine | undefined {
  const status = info.status;
  // Being allowed is the normal case and says nothing. Drawing it would put a
  // line on screen for every turn of every session.
  if (status !== 'allowed_warning' && status !== 'rejected') {
    return undefined;
  }

  const window = typeof info.rateLimitType === 'string' ? WINDOWS[info.rateLimitType] : undefined;
  const named = window ? `${window} limit` : 'usage limit';
  const when = resetsAt(info.resetsAt);
  const used = positive(info.utilization);
  // Keyed on the window rather than on the sentence, so the reached line
  // replaces the warning about the same limit instead of stacking under it.
  const key = `limit:${limitWindow(info)}`;

  if (status === 'rejected') {
    return {
      text: when ? `The ${named} is reached - it resets ${when}` : `The ${named} is reached`,
      label: 'Rate limited',
      title:
        "Your plan's usage limit, not an error. Nothing goes through until it resets.",
      // Not `warn`, which is what the line ABOVE this one uses to say the limit
      // is close. Nothing is going through at all now, and the two states read
      // identically when they share an ink.
      tone: 'danger',
      pause: true,
      key,
    };
  }

  // `utilization` is a FRACTION, not a percentage: 0.75 arrives when three
  // quarters of the week is used, and read as a percentage that printed as "1%
  // used". Floored, because 99.6% of a window is not the limit, and saying 100%
  // claims it is. Not clamped: past the cap a wrong number is worse than an
  // untidy one. Its sibling in `planLimits.ts` is the OTHER unit:
  // the /usage windows are documented "0-100" and must not be scaled.
  // **The number speaks, and "Close to" no longer does.** `allowed_warning` is
  // not "nearly out": the SDK's own frame carries `surpassedThreshold`, so the
  // status means a THRESHOLD was crossed, and the thresholds are low. Reported
  // 2026-08-30 with a screenshot reading "Close to the 7-day limit, 25% used",
  // which is a sentence arguing with itself - and the reader is right to
  // believe the number.
  //
  // So the claim is only made when there is nothing else to say. With a share
  // in hand the line states it and leaves the judgement to whoever is reading;
  // without one, the status is all that is known and "close" is what it means.
  if (used !== undefined) {
    const percent = Math.floor(used * 100);
    return {
      text: when
        ? `The ${named} is ${percent}% used - it resets ${when}`
        : `The ${named} is ${percent}% used`,
      label: 'Usage',
      title:
        'Just a heads-up. Work still goes through.',
      tone: 'quiet',
      key,
    };
  }
  return {
    text: when ? `Close to the ${named} - it resets ${when}` : `Close to the ${named}`,
    label: 'Near the limit',
    title:
      'An early warning. Work still goes through for now.',
    tone: 'quiet',
    key,
  };
}

/**
 * The line for a waiting frame, or nothing for any other message - and for a
 * rate-limit frame that reports everything is fine.
 */
export function waitingLine(message: FrameLike): WaitingLine | undefined {
  if (message.type === 'system' && message.subtype === 'api_retry') {
    return retryLine(message);
  }
  if (message.type === 'rate_limit_event') {
    const info = message.rate_limit_info;
    if (typeof info !== 'object' || info === null) {
      return undefined;
    }
    return rateLimitLine(info as RateLimitLike);
  }
  return undefined;
}

/**
 * Whether the pause drawn last is over: the CLI has a request going again.
 *
 * The strip read "Retrying" off the newest line of the transcript, and the
 * transcript hears of a reply only when a whole block of it is finished - so
 * the word stood there through the thought or the paragraph that proved the
 * retry had worked. The first event of the new request says it at once.
 *
 * Main conversation only, both ways: a subagent's request says nothing about
 * the one this session is waiting on.
 */
export function nextPauseOver(over: boolean, message: FrameLike & { event?: unknown; parent_tool_use_id?: unknown }): boolean {
  if ((message.parent_tool_use_id ?? null) !== null) {
    return over;
  }
  if (message.type === 'stream_event') {
    return (message.event as { type?: unknown } | undefined)?.type === 'message_start' ? true : over;
  }
  return waitingLine(message)?.pause ? false : over;
}

/** The hour and minute in the reader's own locale - every clock the panel prints. */
export function clockTime(when: Date): string {
  return when.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}
