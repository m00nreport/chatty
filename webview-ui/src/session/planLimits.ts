import type { PlanLimits, PlanLimitWindow } from '../../../src/types';

/**
 * The plan's rate-limit windows, turned into the one thing the bar shows.
 *
 * Shown when the "Plan limit meters" switch is on, and not otherwise. That
 * sentence is the whole of the rule since 2026-08-28, and it used to have a
 * second half.
 *
 * **It used to self-gate: off still drew the pill once a window passed 80%.**
 * The reasoning was that a filling window is worth knowing about even if you
 * never asked. What that produced was reported the day it was seen - the owner
 * unticked the switch at `H 100%`, and nothing happened. A checkbox that does
 * not do what its label says is worse than a meter nobody asked for, and the
 * label sits in a column of plain show/hide switches (Token counter, Context
 * meter, Tool call chain) that all mean exactly what they look like.
 *
 * Nothing is lost by obeying it, which is what makes this the easy call: the
 * warning that matters has its OWN channel and always has. A window filling up
 * puts "Close to the 5-hour limit, 99% used" in the transcript, and a window
 * reached puts a red "The 5-hour limit is reached" there. Those are the lines
 * that need reading; this is a meter, and a meter is something you choose to
 * have on screen.
 *
 * `contextPill` next to it still self-gates, and that is deliberate rather
 * than an oversight to sweep up: a full context window is something to ACT on
 * - the conversation has to end - and it has no second channel saying so. A
 * full rate-limit window is something to WAIT OUT, on a schedule nobody here
 * controls.
 */

export type PlanLimitsPill = {
  /** What the bar shows: one figure per window, each with the letter that names it. */
  label: string;
  /** The whole story, for anyone who hovers. */
  title: string;
};

/** A utilization the maths can use: a real, finite, non-negative percentage. Zero is genuinely usable. */
function usableUtilization(value: number | null): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/** When a window resets, as a clock a person reads - or nothing, if the CLI did not say or said something unparseable. */
function resetsAt(iso: string | null): string | undefined {
  if (!iso) {
    return undefined;
  }
  const when = new Date(iso);
  if (Number.isNaN(when.getTime())) {
    return undefined;
  }
  return when.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/**
 * A window, its full name for the tooltip, and the single letter that stands
 * in for that name on the bar.
 *
 * The letter is what makes two numbers side by side readable at all: `84% 46%`
 * says nothing about which window is which, and the clock glyph in front of
 * them only distinguishes the pair from the context pill, not one of them from
 * the other. `5h` and `7d` in its place were tried on 2026-12-29 and sent
 * back the same day.
 */
type NamedWindow = { letter: string; name: string; window: PlanLimitWindow };

/** The windows worth reporting: present, and carrying a usable utilization. */
function usableWindows(limits: PlanLimits): NamedWindow[] {
  const candidates: NamedWindow[] = [
    ...(limits.fiveHour ? [{ letter: 'H', name: '5-hour', window: limits.fiveHour }] : []),
    ...(limits.sevenDay ? [{ letter: 'W', name: 'weekly', window: limits.sevenDay }] : []),
  ];
  return candidates.filter((entry) => usableUtilization(entry.window.utilization));
}

/**
 * A window's figure, as the pill prints it: whole points, and never above 100.
 *
 * **The clamp was added on a report, and it contradicts what the typings
 * say.** `SDKControlGetUsageResponse`'s windows are documented "0-100", so
 * this used to be a bare `Math.round`. The owner sent a screenshot on
 * 2026-08-28 reading `H 101%`, which is that documentation being wrong on the
 * wire - the same lesson as every other SDK field this repo has had to
 * measure rather than read.
 *
 * Clamping is the right answer HERE specifically, and it is worth saying why,
 * because the sibling figure in `waiting.ts` deliberately does not clamp. That
 * one is a sentence about a limit the CLI has already refused work on, where
 * "past the cap" is a real state worth stating. This is a pill on a bar, read
 * at a glance, whose whole job is "how much of the window is left" - and the
 * answer at 101% and at 100% is the same answer, none, while the extra point
 * reads as a bug in the panel. It cost nothing to be honest about and it
 * confused the one person looking at it.
 */
function percentOf({ window }: NamedWindow): number {
  return Math.min(100, Math.round(window.utilization as number));
}

function describe(windows: NamedWindow[]): string {
  return windows
    .map((entry) => {
      const used = `${entry.letter}: ${entry.name} limit, ${percentOf(entry)}% used`;
      const when = resetsAt(entry.window.resetsAt);
      return when ? `${used}, resets ${when}` : used;
    })
    .join('\n');
}

/**
 * The pill, or nothing at all - when the switch is off, or when no window has
 * anything usable to report yet.
 *
 * **Both windows are shown, not the fuller of the two.** It used to print the
 * worst one alone, which is the single figure this pill was born as - and
 * users read it as the whole answer. It is not: the number that decides
 * whether to keep working can be either of them, the two refill on completely
 * different schedules, and which one the pill happened to be showing was
 * invisible without hovering. So the bar carries both, in a fixed order, each
 * behind its own letter - H for the 5-hour window, W for the weekly one - and
 * a figure never moves from one position to the other.
 */
export function planLimitsPill(
  limits: PlanLimits | undefined,
  show: boolean
): PlanLimitsPill | undefined {
  // First, and with nothing in front of it. Whatever the numbers say, a reader
  // who turned this off is not asking to be told about it.
  if (!show || !limits || !limits.available) {
    return undefined;
  }
  const windows = usableWindows(limits);
  if (windows.length === 0) {
    return undefined;
  }

  // No tone. The pill used to go amber once a window crossed 80%, which read
  // as a warning about something nobody here can act on: a rate-limit window
  // fills up as the plan is used and empties again on its own schedule, and
  // colouring it made an ordinary fact look like a fault. It states the
  // numbers; the context pill beside it is the one that warns.
  return {
    label: windows.map((entry) => `${entry.letter} ${percentOf(entry)}%`).join(' · '),
    title: describe(windows),
  };
}
