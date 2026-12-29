/**
 * How long, said the way a person says it.
 *
 * Its own module because both halves of the extension say it and the webview
 * cannot import anything that reaches for `vscode` or the agent SDK. This file
 * imports nothing at all, which is what keeps it borrowable;
 * `test/webviewBundleBoundary.test.ts` is what holds that line.
 *
 * It replaces three separate answers to the same question that had drifted
 * apart: the session list called ninety seconds "2m ago" while the turn note
 * called the same span "1m 30s", and a command that had been up for an hour
 * and a half was reported to the model as "2h".
 *
 * The rule that removes that whole class of disagreement: every number printed
 * here is rounded ONCE, straight from milliseconds. The old code divided by
 * sixty and rounded, then divided the rounded value by sixty and rounded
 * again, so a half at the lower rung was carried up and rounded a second time.
 * That is how thirty five and a half hours read as "2d ago" for half an hour
 * of every day, and how a command running 1h29m30s was reported as "2h".
 */

type Unit = 's' | 'm' | 'h' | 'd';

const MS: Record<Unit, number> = {
  s: 1_000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
};

/**
 * A span worth printing, or `undefined` for anything that is not one.
 *
 * A negative span means two clocks disagree rather than that time ran
 * backwards, and NaN means a timestamp did not parse. Neither is a duration,
 * so neither gets a number: before this guard existed, a session file with an
 * unreadable mtime put the literal string "NaNd ago" in the history list.
 */
function span(ms: number): number | undefined {
  return Number.isFinite(ms) && ms >= 0 ? ms : undefined;
}

/**
 * The largest rung whose count is worth printing, and that count.
 *
 * The promotion test is on the ROUNDED count rather than on the raw span, and
 * that is what makes "60m" and "24h" unreachable: a span that rounds up to
 * sixty minutes has already fallen through to the hour rung before anything is
 * printed. The ratio it compares against is derived from the two rungs rather
 * than written as 60 and 24, so a rung added to a ladder needs no second edit.
 */
function largest(ms: number, ladder: Unit[]): { unit: Unit; count: number } {
  for (let index = 0; index < ladder.length - 1; index += 1) {
    const unit = ladder[index];
    const count = Math.round(ms / MS[unit]);
    if (count < MS[ladder[index + 1]] / MS[unit]) {
      return { unit, count };
    }
  }
  const top = ladder[ladder.length - 1];
  return { unit: top, count: Math.round(ms / MS[top]) };
}

/**
 * "45s", "1m 14s", "1h 30m", "1d 6h" - a span for someone reading it.
 *
 * Two units, never three: the second one is what stops "1h" from covering
 * anything up to an hour and a half, and a third adds a precision nobody is
 * asking a turn note for. The seconds are rounded once and everything above
 * them is floored, because a unit with a remainder printed after it is not
 * approximating anything - the remainder is the rest of the answer.
 *
 * Empty for a span that is not one, so a caller with nothing to say prints
 * nothing rather than a zero.
 */
export function describeSpan(ms: number): string {
  const value = span(ms);
  if (value === undefined) {
    return '';
  }
  if (value < MS.s) {
    // Rounding this to "0s" would make the fastest turns look broken.
    return '<1s';
  }
  const seconds = Math.round(value / MS.s);
  if (seconds < 60) {
    return `${seconds}s`;
  }
  const minutes = Math.floor(seconds / 60);
  const restSeconds = seconds % 60;
  if (minutes < 60) {
    return restSeconds === 0 ? `${minutes}m` : `${minutes}m ${restSeconds}s`;
  }
  const hours = Math.floor(minutes / 60);
  const restMinutes = minutes % 60;
  if (hours < 24) {
    return restMinutes === 0 ? `${hours}h` : `${hours}h ${restMinutes}m`;
  }
  const days = Math.floor(hours / 24);
  const restHours = hours % 24;
  return restHours === 0 ? `${days}d` : `${days}d ${restHours}h`;
}

/**
 * How long ago a session was touched, roughly.
 *
 * One unit, not two, because the only question being asked of this list is
 * "is this the one I was just in" and a second unit answers a question nobody
 * asked while making every row longer.
 *
 * The first rung is a rounded minute rather than a whole one, so something
 * touched forty seconds ago still reads "1m ago". That is where the rung has
 * always been and moving it would change every list without correcting
 * anything.
 */
export function describeAge(at: number, now = Date.now()): string {
  const ms = span(now - at);
  if (ms === undefined || Math.round(ms / MS.m) < 1) {
    // Includes a clock that has drifted ahead: a session written a few seconds
    // in the future is not "-1m ago", it is now.
    return 'just now';
  }
  const { unit, count } = largest(ms, ['m', 'h', 'd']);
  return `${count}${unit} ago`;
}

/**
 * The right-hand line of a session row: how old it is, and where it came from.
 *
 * Here rather than in either list, because there are two lists and they have
 * to agree - the Session History quick pick in `extension.ts` and the opening
 * screen's `SessionHistory.tsx`, one per half of the extension. The host
 * comment used to say the quick pick said it "in the same words the panel's
 * own list uses", which is a coupling held by hand across a boundary nothing
 * type-checks. Both halves already import from this file.
 *
 * Primitives rather than a `SessionSummary`, so `duration.ts` keeps the
 * property that makes it importable from both sides: it imports nothing.
 *
 * "Remote" rather than "From your phone" is deliberate and is the part most
 * likely to be rewritten: what is known is that a person typed into a session
 * this window did not start, and whether that was a phone or claude.ai in a
 * browser is not in the transcript. `startedElsewhere` in
 * `sessionEntrypoint.ts` carries the rest of that reasoning.
 */
export function describeSessionAge(
  at: number,
  startedRemotely?: boolean,
  now = Date.now()
): string {
  const age = describeAge(at, now);
  return startedRemotely ? `Remote · ${age}` : age;
}
