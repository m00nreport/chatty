/**
 * The four figures at the right-hand end of the controls row: cost, tokens,
 * how full the context window is, and the plan's rate-limit windows.
 *
 * Its own file because each one is a decision about WHEN it appears at all -
 * two are behind a switch, two gate themselves - and those four rules read as
 * a set. The tones and classes here were settled on 2026-08-25 and are pinned
 * by `test/statContrast.test.ts` and `test/context.test.ts`; the pills
 * themselves are built in `session/context.ts` and `session/planLimits.ts`.
 */

import type { SessionSettings } from '../../../../src/types';
import { formatTokens, shownTokens } from '../../session/usage';
import type { TokenTotals } from '../../session/usage';
import type { ContextPill } from '../../session/context';
import type { PlanLimitsPill } from '../../session/planLimits';
import { ClockIcon, ContextIcon } from '../icons';

type Props = {
  settings: SessionSettings;
  /** What this session has cost so far, in dollars. */
  cost: number;
  /** The same session in tokens; the pill and its tooltip read sent and received. */
  tokens: TokenTotals;
  /**
   * The turn in flight's own running estimate, on top of `tokens.inOut` while
   * one is happening. Zero the rest of the time, so adding it is always safe.
   */
  liveTokens: number;
  /**
   * What this turn's subagents have run through, as grand totals - a
   * different unit, so it stays out of the figure on the bar and is named as
   * a total in the tooltip.
   */
  liveSubagentTokens: number;
  /** Undefined for most of a session, which is what keeps the pill off screen. */
  context: ContextPill | undefined;
  limits: PlanLimitsPill | undefined;
};

export function ComposerStats({
  settings,
  cost,
  tokens,
  liveTokens,
  liveSubagentTokens,
  context,
  limits,
}: Props) {
  return (
    <>
      {settings.showCost && cost > 0 && (
        <span className="composer-stat" data-tooltip="What this session has cost so far">
          ${cost < 0.01 ? cost.toFixed(4) : cost.toFixed(2)}
        </span>
      )}

      {/* What went in and came back, and nothing the cache did.
          Deliberately the SMALLEST of the four figures, chosen by the owner
          on 2026-08-25: it is the part a reader recognises, and the other
          three are the machinery. The trade is real and is written up on
          `inOut` in session/usage.ts - `input` counts only what missed the
          cache, so on a warm session this is far below the session's true
          size, and the tooltip says plainly that cached re-reads are not
          counted.

          What it is NOT is how full the context window is, and that is the
          reading it invites - it is a big number with no unit next to a
          window everyone knows the size of. It cannot be: it is cumulative,
          it counts subagents that have their own windows, and it keeps
          climbing through a compaction that empties the real one. The pill
          beside it is the answer to that question, which is why that one is
          no longer allowed to hide. */}
      {settings.showTokens && shownTokens(tokens, liveTokens) > 0 && (
        <span
          className="composer-stat"
          data-tooltip={
            // First line says what this is NOT, because that is the mistake it
            // invites: it is cumulative and counts subagents, so it passes a
            // million while the window beside it sits at a third, and it only
            // ever goes up - after a compaction the window drops and this does
            // not. The percentage beside it is the one that answers "is this
            // conversation nearly full".
            'Tokens sent and received this session, subagents included, not counting cached re-reads. ' +
            'For how full the conversation is, see the % beside it.\n\n' +
            `${formatTokens(tokens.input)} sent, ${formatTokens(tokens.output)} received.` +
            (liveTokens > 0 ? `\n+${formatTokens(liveTokens)} so far in the current reply.` : '') +
            // A line of its own rather than added to the figure above: the
            // SDK gives no breakdown per subagent, so this one includes their
            // cache re-reads and is not the same measurement.
            (liveSubagentTokens > 0
              ? `\nSubagents in the current reply: ${formatTokens(liveSubagentTokens)}.`
              : '')
          }
        >
          {formatTokens(shownTokens(tokens, liveTokens))}
        </span>
      )}

      {/* How full the window is, and it is on screen from the first turn.
          It used to hide below about 72%, on the argument that a number
          sitting at 4% all morning stops being read - which assumed the
          alternative was reading nothing. It was not: the tokens figure to
          its left is CUMULATIVE and counts subagents, so it passes a million
          while the window sits at a third, and with no percentage beside it
          that is the number people used to decide whether to start a new
          session. It cannot answer that, and after a compaction it never
          will.

          The "Context" switch pins it visible and is ON by default. Off does
          not hide it outright - `contextPill` then self-gates at the warn
          threshold, the way the plan-limits pill below always has. Someone who
          turned this off months ago should not be the person who silently
          fills a window. */}
      {context && (
        <span
          className={`composer-stat with-glyph${context.tone === 'quiet' ? '' : ` is-${context.tone}`}`}
          data-tooltip={context.title}
        >
          <ContextIcon />
          {context.label}
        </span>
      )}

      {/* The plan's rate-limit windows, drawn when the switch is on and never
          otherwise. It self-gated at 80% until 2026-08-28, which meant
          unticking the switch at 100% did nothing at all - reported the day it
          was seen. The context pill beside it still self-gates, and that stays:
          a full context window has to be acted on and nothing else says so,
          while a limit reached already has its own red line in the
          conversation.

          The clock says which of the two percentages this is. It is the one
          honest distinction between them: this figure refills on a schedule,
          the one to its left refills only when the conversation ends.

          It carries BOTH windows - `H 84% - W 46%` - rather than the fuller
          of the two, which is what it used to print. One figure read as the
          whole answer while silently being whichever window happened to be
          ahead, and users reported it as showing only one limit. The letters
          are what make two numbers side by side legible; the tooltip spells
          them out. */}
      {limits && (
        <span className="composer-stat with-glyph" data-tooltip={limits.title}>
          <ClockIcon />
          {limits.label}
        </span>
      )}
    </>
  );
}
