import { useContext } from 'react';
import { sumStats } from '../../../src/planStats';
import { displayPath, withoutBidiControls } from '../../../src/filePaths';
import { describeSpan } from '../../../src/duration';
import { formatTokens } from '../session/usage';
import type { PlanItem, StepStats } from '../session/types';
import { EditContext } from './FileEdit';

/** Two sentences, so the caveat is not read as part of the definition. */
const AGENT_TOKENS_HINT = 'Tokens used by subagents during this step, counted separately';

/**
 * A plan that finished, left where it finished.
 *
 * The pin above the composer is for the plan in flight - once every step is
 * done it has nothing left to say there. Dropping it silently loses what the
 * work turned out to be, so it lands in the conversation instead, folded away
 * like a subagent and opened the same way.
 *
 * Its own file because of the figures below it: what a step cost is the only
 * arithmetic the transcript does, and it is the half of this card that is
 * worth reading twice.
 */
export function FinishedPlan({ items, stats }: { items: PlanItem[]; stats?: StepStats[] }) {
  const { root } = useContext(EditContext);
  // Absent on a plan rebuilt from a stored transcript, which holds neither the
  // clock nor the stream events the figures are made of. The card then draws
  // exactly what it drew before there were any figures at all.
  const total = stats ? sumStats(stats) : undefined;
  return (
    <details className="fold plan-done">
      <summary>
        <span className="caret" aria-hidden="true" />
        <span className="fold-title">Plan</span>
        <span className="fold-preview">
          {items.length === 1 ? '1 step, done' : `${items.length} steps, done`}
          {total && total.ms > 0 ? ` · ${describeSpan(total.ms)}` : ''}
        </span>
      </summary>
      <div className="fold-body">
        <ol className="plan-done-list">
          {items.map((item, index) => {
            const step = stats?.[index];
            return (
              <li key={`${index}-${item.title}`}>
                <span className="plan-done-step">
                  <span className="plan-done-title">{item.title}</span>
                  <StepFigures stats={step} />
                </span>
                {step && step.files.length > 0 && (
                  <ul className="plan-done-files">
                    {step.files.map((file) => (
                      <li key={file} data-tooltip={withoutBidiControls(file)}>
                        {withoutBidiControls(displayPath(file, root))}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ol>
        {total && (
          <div className="plan-done-total">
            <span className="plan-done-title">Total</span>
            <StepFigures stats={total} showFiles />
          </div>
        )}
      </div>
    </details>
  );
}

/**
 * What a step cost, in the order it is asked about: how long, then how much.
 *
 * The two token figures are never added together and are drawn apart so that
 * is visible. `tokens` is input plus output of this session's own API calls;
 * `agentTokens` is what subagents reported, which are grand totals carrying
 * their cache re-reads inside them (see `planStats.ts`). One is a measure of
 * the conversation, the other a measure of a fan-out, and a single number
 * claiming to be both would be wrong in whichever way it was read.
 */
function StepFigures({ stats, showFiles }: { stats?: StepStats; showFiles?: boolean }) {
  if (!stats) {
    return null;
  }
  const files = showFiles ? stats.files.length : 0;
  return (
    <span className="plan-done-figures">
      {stats.ms > 0 && (
        <span data-tooltip="Time spent on this step">{describeSpan(stats.ms)}</span>
      )}
      {stats.tokens > 0 && (
        <span data-tooltip="Tokens sent and received during this step">
          {formatTokens(stats.tokens)}
        </span>
      )}
      {stats.agentTokens > 0 && (
        <span className="is-agents" data-tooltip={AGENT_TOKENS_HINT}>
          +{formatTokens(stats.agentTokens)} agents
        </span>
      )}
      {files > 0 && <span>{files === 1 ? '1 file' : `${files} files`}</span>}
    </span>
  );
}
