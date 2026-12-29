import { Fragment } from 'react';
import type { ContentItem } from '../session/types';

/**
 * A question Claude stopped to ask, and what it was told.
 *
 * The card that asked it lives above the composer and is taken away the
 * instant it is answered, which left no trace of a decision the rest of the
 * session then rests on - reported as the answers disappearing into nowhere.
 * So it lands here, at the point in the conversation where it was asked, in
 * the same shape a finished plan uses: one row, folded, opening to the detail.
 *
 * The answer is the summary, not the question. Someone scrolling back is
 * looking for what was decided; the question is what they open the row for.
 *
 * Its own file rather than a corner of the transcript, because `Questions.tsx`
 * beside it draws the same exchange while it is still open, and the pair are
 * read together whenever the wording of either changes.
 */
export function AnsweredQuestions({
  node,
}: {
  node: Extract<ContentItem, { kind: 'questions' }>;
}) {
  const answered = node.items.filter((item) => item.answer);
  const title = node.items.length === 1 ? 'Question' : 'Questions';
  // Three states, and the third only ever comes back from a stored session:
  // the card that would have answered it is the tool call, so reloading the
  // window ended the turn it was blocking. Said as a fact about the question
  // rather than about the reload, because an interrupt leaves the same trace.
  const preview = node.unanswered
    ? 'Left unanswered'
    : node.skipped
      ? 'Skipped, so Claude decided'
      : answered.map((item) => item.answer).join(', ');
  return (
    <details className="fold questions-done">
      <summary>
        <span className="caret" aria-hidden="true" />
        <span className="fold-title">{node.agent ? `${title} from ${node.agent}` : title}</span>
        <span className="fold-preview">{preview}</span>
      </summary>
      <div className="fold-body">
        <dl className="questions-done-list">
          {node.items.map((item, index) => (
            <Fragment key={`${index}-${item.question}`}>
              <dt>{item.question}</dt>
              {/* An unanswered question is said as such rather than left
                  blank: a missing value reads as a rendering fault, and
                  skipping is a real answer the model was told about. */}
              <dd className={item.answer ? undefined : 'is-unanswered'}>
                {item.answer || 'Not answered'}
              </dd>
            </Fragment>
          ))}
        </dl>
      </div>
    </details>
  );
}
