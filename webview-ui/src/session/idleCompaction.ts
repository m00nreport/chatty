/**
 * When to ask for a compaction while the session sits idle - the webview's
 * half. The host decides whether (`src/idleCompaction.ts`, which also says why
 * this exists at all); this only keeps the clock.
 *
 * Only when the last request wrote its cache for an HOUR, and eight minutes
 * before that hour is up, so the compaction still reads a warm cache. A timer
 * that fires well after that - a laptop that slept through it - finds the
 * cache cold, when compacting saves nothing, so it stands down. A webview's
 * timers are throttled while hidden, so five of the eight minutes are allowed
 * for a late one, and three are left for the request itself.
 */
import { cacheTtlOfUsage, madeRequest } from '../../../src/usageCounts';
import type { CacheTtl, LastRequest } from '../../../src/usageCounts';
import type { RawMessage } from './types';

export const CACHE_HOUR_MS = 60 * 60_000;
/** How long before the cache expires to compact. */
export const IDLE_LEAD_MS = 8 * 60_000;
/** How late a timer may fire and still find the cache warm. */
export const LATE_LIMIT_MS = 5 * 60_000;

/**
 * How long the cache this frame wrote will live, read off the API's own
 * usage. Undefined for a frame that wrote nothing - a turn that only READ the
 * cache says nothing about how long it lives, so the last answer stands. The
 * rule is the host's too, which reads it off a stored transcript.
 */
export function cacheTtlOf(message: RawMessage): CacheTtl | undefined {
  if (message.type !== 'assistant') {
    return undefined;
  }
  return cacheTtlOfUsage((message.message as { usage?: unknown } | undefined)?.usage);
}

/** When to ask, for a request that ended at `requestAt`, or undefined when never. */
export function idleCompactionAt(requestAt: number | undefined, ttl: CacheTtl | undefined): number | undefined {
  if (requestAt === undefined || ttl !== '1h') {
    return undefined;
  }
  return requestAt + CACHE_HOUR_MS - IDLE_LEAD_MS;
}

/** Whether a timer due at `at`, firing at `now`, is still early enough to be worth it. */
export function stillWarm(at: number, now: number): boolean {
  return now - at <= LATE_LIMIT_MS;
}

/** What the clock has read off the stream. */
export type IdleClock = {
  /**
   * When the main thread's last request answered - the cache's own clock. A
   * subagent's request does not touch the main conversation's cache, and a
   * turn that made no request at all (`/cost`, `/context`) does not either.
   */
  requestAt?: number;
  /** The last cache lifetime any of those requests reported. */
  ttl?: CacheTtl;
  /** The plan limit's status off the last `rate_limit_event`. */
  limitStatus?: string;
  /** When to ask, set when a turn ends; undefined while there is nothing to wait for. */
  at?: number;
};

export const IDLE_CLOCK: IdleClock = {};

/**
 * The clock after `frame`, or `clock` itself when the frame changes nothing.
 *
 * A turn's end arms it from the last REQUEST, not from the end itself: before
 * that, a `/cost` half an hour later re-armed it for an hour after the
 * `/cost`, and the compaction it then asked for read a cache that had already
 * gone (found in review, 2026-11-01).
 */
export function nextIdleClock(clock: IdleClock, frame: RawMessage, now: number): IdleClock {
  if (
    frame.type === 'assistant' &&
    frame.parent_tool_use_id == null &&
    madeRequest(frame.message as { usage?: unknown; model?: unknown } | undefined)
  ) {
    return { ...clock, requestAt: now, ttl: cacheTtlOf(frame) ?? clock.ttl };
  }
  if (frame.type === 'rate_limit_event') {
    const status = (frame.rate_limit_info as { status?: unknown } | undefined)?.status;
    const limitStatus = typeof status === 'string' ? status : undefined;
    return limitStatus === clock.limitStatus ? clock : { ...clock, limitStatus };
  }
  if (frame.type === 'result') {
    const at = idleCompactionAt(clock.requestAt, clock.ttl);
    return at === clock.at ? clock : { ...clock, at };
  }
  return clock;
}

export type IdleFacts = {
  busy: boolean;
  queued: number;
  waitingOnReader: number;
  subagentsWorking: boolean;
  limitStatus: string | undefined;
};

/**
 * Whether the session is idle in every sense that matters: no turn, nothing
 * queued, nothing waiting on the reader, no subagent at work, and the plan's
 * limits not close: a compaction is a request too, so it waits unless the
 * status is `allowed`.
 */
export function idleNow(facts: IdleFacts): boolean {
  return (
    !facts.busy &&
    facts.queued === 0 &&
    facts.waitingOnReader === 0 &&
    !facts.subagentsWorking &&
    (facts.limitStatus === undefined || facts.limitStatus === 'allowed')
  );
}

/**
 * The clock a reopened conversation starts with, from what the host read off
 * its transcript (`lastRequestIn`).
 *
 * A replacement, not a merge: `history` means the panel now shows another
 * conversation, or the same one after a reload, and a timer armed for the one
 * that was on screen must not ask to compact this one. The plan limit's
 * status is the account's, so it carries over.
 *
 * A time that is already due is moved a little later. `history` is posted
 * BEFORE the resumed CLI is started, and the host turns an ask down while
 * there is no session, so a timer firing at once was dropped and never
 * re-armed (found in review, 2026-11-21). Warmth is still judged against the
 * cache's own deadline (`idleCompactionAt` of `requestAt`), not the moved
 * time, so a timer that fires late after the move stands down like any other.
 */
export function clockFromHistory(
  last: LastRequest | undefined,
  limitStatus: string | undefined,
  now: number = Date.now()
): IdleClock {
  if (!last) {
    return limitStatus === undefined ? IDLE_CLOCK : { limitStatus };
  }
  const due = idleCompactionAt(last.at, last.ttl);
  const at = due !== undefined && due <= now && stillWarm(due, now) ? now + RESUME_GRACE_MS : due;
  return { requestAt: last.at, ttl: last.ttl, limitStatus, at };
}

/** How long a reopened tab's resumed CLI is given before a due compaction is asked for. */
export const RESUME_GRACE_MS = 15_000;
