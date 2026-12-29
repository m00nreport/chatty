import type { CompactSource, ContextUsage } from '../../../src/types';
import { formatTokens } from './usage';
import { paragraphs } from '../paragraphs';

/**
 * How full the context window is, turned into the one thing the bar shows.
 *
 * **It is on screen from the first turn, and it used to hide below about 72%.**
 * The argument for hiding was that a number sitting at 4% all morning stops
 * being read by the time it matters, and it assumed the alternative was
 * reading nothing. It was not. The bar also carries a session token total, and
 * that number is CUMULATIVE - it comes from `modelUsage`, which counts
 * subagents, sidechains and compaction - so it sails past a million while the
 * window sits at a third. With no percentage beside it, that is the number
 * people reach for to decide whether to start a new session, and it cannot
 * answer the question: subagents have their own windows, and after a
 * compaction the window drops while the total keeps climbing. A number that
 * only ever goes up can never say "this one is nearly full".
 *
 * So the percentage is always there, and the ramp below is what carries the
 * urgency the old threshold was trying to carry.
 *
 * **It says nothing about where the conversation gets compacted.** It used to:
 * the SDK reports an `autoCompactThreshold`, measured at 967000 of a 1000000
 * window, and the tooltip turned that into "Auto-compaction at 97%". The owner
 * watched a session go past it on 2026-08-30 and fold at 100 instead, so the
 * threshold is not the moment - and a tooltip that names a percentage the
 * panel cannot stand behind is worse than one that names none. The number on
 * screen is how full the window is, which is measured rather than predicted.
 */

/**
 * Where the number stops being information and starts being a warning.
 *
 * Absolute points of the window, not a distance from any compaction point.
 * That is deliberate: how full the context is means the same thing whether the
 * CLI folds the conversation early or never, and a threshold that slid around
 * with the policy would colour the same 85% differently in two sessions.
 */
const WARN_AT = 80;
const DANGER_AT = 90;

/**
 * Rows that are not room taken up, dropped before the breakdown is drawn.
 *
 * `Free space` is the remainder rather than a thing filling the window, so
 * listing it beside the things that do fill it reads as another of them. The
 * host already drops it, and the deferred tool schemas beside it; this is the
 * second line of defence for a `contextUsage` built anywhere else.
 */
const NOT_ROOM_TAKEN = ['Free space'];

export type ContextPill = {
  /** What the bar shows: one number. */
  label: string;
  /** The whole story, for anyone who hovers. */
  title: string;
  /**
   * How loudly to say it: plain, then amber from 80, then red from 90.
   *
   * A ramp rather than the single step this used to have, because the pill
   * appears well before the number is a problem - it used to show from around
   * 72% - and everything from there to the end read the same.
   */
  tone: 'quiet' | 'warn' | 'danger';
};

/** A number the maths can use: real, finite and above zero. */
function positive(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

/**
 * What sits inside a row that the CLI's own name for it does not say.
 *
 * One case so far, and it is ours: the auto-memory this panel appends to the
 * preset lands inside `System prompt`, so that row reads as Anthropic's when
 * a measurable part of it is the panel's doing. Measured 2026-08-28 with
 * `scripts/probe-context-fresh.mjs` - a session with no append reports 6907
 * tokens of system prompt where the panel reports about 16k.
 *
 * "About" is not hedging for its own sake. The CLI does not break the row
 * down, so the figure is this panel's own `estimateTokens` over the text it
 * appended, and saying so is cheaper than being asked why two numbers near
 * each other disagree by a few hundred.
 */
function aside(
  category: { name: string; tokens: number },
  memory: number | undefined
): string {
  if (category.name !== 'System prompt' || memory === undefined || memory <= 0) {
    return '';
  }
  return `, about ${formatTokens(memory)} of it this panel's auto-memory`;
}

/**
 * Who set the window, said under the figure. The window is often not the
 * model's limit - Auto is the CLI's own per-account size, see
 * `COMPACT_WINDOWS` - and a bare number read as the model's context having
 * shrunk (reported 2026-12-03). This names who chose the window, not the
 * moment it folds - the point the note above gives up on predicting.
 *
 * `auto` says nothing, as the CLI's own `/context` does: it is what the CLI
 * answers with auto-compaction switched off (measured 2026-12-03, beside a
 * `compact_buffer` row in place of `autocompact_buffer`), when there is no
 * auto-compact window to name. `settings` is any settings layer - the panel's
 * own choice, the user's file, or a project's committed one - so it does not
 * say whose.
 */
const AUTO = 'Auto, chosen by Claude Code for this model';
const WINDOW_SET_BY: Record<CompactSource, string | undefined> = {
  env: 'set by CLAUDE_CODE_AUTO_COMPACT_WINDOW',
  settings: 'set in Settings or a Claude Code settings file',
  experiment: AUTO,
  'model-default': AUTO,
  'unknown-model': 'Auto, the default for a model Claude Code does not know',
  auto: undefined,
};

/** The tooltip: the numbers behind the one on screen, then where the room went. */
function describe(
  usage: ContextUsage,
  percent: number,
  excluded: readonly string[]
): string {
  const max = positive(usage.max);
  const room =
    max === undefined
      ? `${formatTokens(usage.used)} tokens in the conversation`
      : `The conversation is ${percent}% full: ${formatTokens(usage.used)} of ${formatTokens(max)} tokens`;

  // EVERY row, not the biggest three. It named three until 2026-08-28, on the
  // argument that a pill is not a dashboard - and the three it named could not
  // answer the question people bring to it. The owner asked why a brand-new
  // session, one word in, was already 23% full; the three rows on screen came
  // to 38k of a 45k total, so the tooltip showed him a number and then failed
  // to account for 7k of it. The hidden rows were Memory files, Skills and
  // Custom agents, measured with `scripts/probe-context-fresh.mjs`.
  //
  // The list stays short by construction: the CLI reports a handful of named
  // rows, so this is a few lines rather than a card.
  const rows = usage.categories
    .filter((category) => positive(category.tokens) !== undefined)
    .filter((category) => !NOT_ROOM_TAKEN.includes(category.name))
    .map((category) => `  ${category.name} ${formatTokens(category.tokens)}${aside(category, usage.memoryTokens)}`);

  // Paragraphs, not one run of prose - see `paragraphs`. This is read at a
  // glance rather than start to finish, which wants a headline number and then
  // the list under its own heading.
  const setBy = max === undefined || usage.source === undefined ? undefined : WINDOW_SET_BY[usage.source];
  const lines = [setBy ? `${room}.${String.fromCharCode(10)}Auto-compact window: ${setBy}.` : `${room}.`];
  if (rows.length > 0) {
    lines.push(['What takes up the room:', ...rows].join(String.fromCharCode(10)));
  }
  // Only when something IS excluded. A line saying nothing is excluded would
  // sit on screen for every user forever to serve the few who set one.
  //
  // It belongs in this tooltip rather than anywhere louder because it explains
  // a number already in it: an instruction file dropped by a setting makes the
  // context smaller than the project would lead anyone to expect. And the
  // setting is easy to forget - it is window-scoped, so it can have been saved
  // from a different folder months ago and still be in force here.
  if (excluded.length > 0) {
    lines.push(`Skipped by your settings: ${excluded.join(', ')}.`);
  }
  return paragraphs(...lines);
}

/**
 * The pill, or nothing at all when there is nothing worth saying yet.
 *
 * Nothing is the answer for most of a session, and deliberately so: a number
 * that is always there is a number nobody reads by the time it matters.
 */
export function contextPill(
  usage: ContextUsage | undefined,
  alwaysShow = true,
  /**
   * Instruction files this session was told to skip, as the host actually
   * APPLIED them - never as the setting was typed. The two differ: an
   * exclusion aimed at the open folder's own CLAUDE.md is dropped rather than
   * obeyed, so a tooltip built from the setting would report a file missing
   * that was loaded.
   */
  excluded: readonly string[] = []
): ContextPill | undefined {
  if (!usage) {
    return undefined;
  }
  const max = positive(usage.max);
  // Without a window there is no fullness to report, only a raw token count -
  // which is what the figure beside it already is.
  if (max === undefined) {
    return undefined;
  }

  // The CLI's own rounding is preferred, because the pill should agree with
  // what `/context` says. Computed only when it did not answer.
  const reported = typeof usage.percentage === 'number' && Number.isFinite(usage.percentage);
  const percent = reported ? Math.round(usage.percentage) : Math.round((usage.used / max) * 100);
  if (!Number.isFinite(percent) || percent < 0) {
    return undefined;
  }

  // Off, the pill is not gone - it goes back to showing itself once the number
  // is worth acting on, which is the arrangement `planLimitsPill` already has.
  // A hard off would let someone who turned this off months ago be the person
  // who silently fills a window, and that is the failure the always-on default
  // exists to prevent.
  if (!alwaysShow && percent < WARN_AT) {
    return undefined;
  }

  return {
    label: `${percent}%`,
    title: describe(usage, percent, excluded),
    tone: percent >= DANGER_AT ? 'danger' : percent >= WARN_AT ? 'warn' : 'quiet',
  };
}
