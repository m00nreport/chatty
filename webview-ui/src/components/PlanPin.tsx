import { useEffect, useRef, useState } from 'react';
import type { PlanItem } from '../../../src/types';
import { freshSince, lingerUntil, nextPlanSeen, planKey, type PlanSeen } from '../session/planMotion';

/**
 * The plan the model is working to, pinned above the composer: a count while
 * collapsed, the steps when opened, with finished ones struck through. It is
 * driven by a tool this panel supplies, so the states are exact rather than
 * read out of prose.
 *
 * A step that has just changed is marked for a moment - its check draws
 * itself, the step taking over glows and fades, in the list and in the
 * collapsed row. Which ones count as just changed: `session/planMotion.ts`.
 */
export function PlanPin({ items, onDismiss }: { items: PlanItem[]; onDismiss: () => void }) {
  const seen = useRef<PlanSeen>(new Map());
  const now = performance.now();
  // Written during render, which is safe only because it is idempotent: the
  // same items give back the same entries, however many times React renders.
  seen.current = nextPlanSeen(seen.current, items, now);
  const linger = lingerUntil(seen.current, items, now);
  // One render after the linger ends, so the finished pin actually goes.
  const [, wake] = useState(0);
  useEffect(() => {
    if (linger === undefined) {
      return;
    }
    const timer = setTimeout(() => wake((n) => n + 1), Math.max(0, linger - performance.now()) + 20);
    return () => clearTimeout(timer);
  }, [linger]);

  const done = items.filter((item) => item.status === 'completed').length;
  // Gone once there is nothing left to watch. The pin answers "where has this
  // got to", and a finished plan has no answer to give - after a moment, so
  // the last step's check is seen to land.
  const visible = items.length > 0 && (done < items.length || linger !== undefined);
  const currentIndex = items.findIndex((item) => item.status === 'in_progress');
  const current = currentIndex === -1 ? undefined : items[currentIndex];
  const currentFresh =
    current && freshSince(seen.current, planKey(current, currentIndex), 'in_progress', now) !== undefined;
  // The number of the step being worked on, not the number finished. It read
  // as the step number either way - "2 of 5" beside a struck-through second
  // line and a spinner on the third is the count disagreeing with the list -
  // so it now says which step that is. With nothing in flight there is no
  // step to number, and the finished count is the only thing left to report.
  const position = current ? `Step ${currentIndex + 1} of ${items.length}` : `${done} of ${items.length}`;

  return (
    <details className={`plan${visible ? ' is-visible' : ''}`} open={false}>
      <summary>
        <span className="plan-label">
          Plan - {position}
        </span>
        {current && (
          // Keyed by its words, so the next step is a new element and rises in.
          <span key={current.title} className="plan-current">
            {/* The glow goes on the words, not the row's own box, whose
                leading dot would otherwise sit inside it. */}
            <span className={`plan-current-words${currentFresh ? ' is-fresh' : ''}`}>{current.title}</span>
          </span>
        )}
        {/* The pin's only other exit was every step finishing, so a plan the
            conversation walked away from sat here with a spinner on a step
            nobody was doing. Asked for 2026-08-27.

            Inside the <summary> and stopping its own click: a summary toggles
            the <details> on any click inside it, so without this the plan
            would expand on its way out. */}
        <button
          type="button"
          className="plan-dismiss"
          data-tooltip="Dismiss this plan"
          aria-label="Dismiss this plan"
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onDismiss();
          }}
        >
          ×
        </button>
        <span className="caret expand-caret" aria-hidden="true" />
      </summary>
      <ol className="plan-list">
        {items.map((item, index) => {
          const key = planKey(item, index);
          const ticked = freshSince(seen.current, key, 'completed', now) !== undefined;
          const started = freshSince(seen.current, key, 'in_progress', now);
          return (
            <li key={key} className={`plan-item ${item.status}`}>
              {/* Keyed by when the step started, so a step started twice
                  glows twice. */}
              {started !== undefined && <span key={started} className="plan-glow" aria-hidden="true" />}
              <span className={`plan-mark${ticked ? ' is-drawn' : ''}`} aria-hidden="true">
                {item.status === 'completed' ? (
                  '✓'
                ) : item.status === 'in_progress' ? (
                  // A spinner means one thing in the panel, in progress, rather
                  // than a blue glyph that only coincidentally shared the accent
                  // colour with it. Not the live strip's mascot: this marks one
                  // step in a list, which is what a small mark is for.
                  <span className="spinner" />
                ) : (
                  '○'
                )}
              </span>
              <span className="plan-title">{item.title}</span>
            </li>
          );
        })}
      </ol>
    </details>
  );
}
