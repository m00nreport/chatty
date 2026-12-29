import { useRef } from 'react';
import type { PlanProposal } from '../../../src/types';
import { useCardFocus } from '../cardFocus';
import { useLingering } from '../useLingering';
import { Markdown } from './Markdown';

type Props = {
  proposals: PlanProposal[];
  onDecide: (requestId: string, approved: boolean) => void;
};

/**
 * The plan the model wants to start on.
 *
 * Above the composer with the other blocking cards, and for the same reason -
 * the turn is stopped until it is answered. The plan is rendered rather than
 * summarised: this is the one moment where reading the whole thing is the point.
 */
export function PlanProposals({ proposals, onDecide }: Props) {
  const cards = useRef<HTMLDivElement>(null);
  const start = useRef<HTMLButtonElement>(null);
  useCardFocus(cards, () => start.current, proposals[0]?.requestId);

  const shown = useLingering(proposals, (proposal) => proposal.requestId);

  if (shown.length === 0) {
    return null;
  }
  const first = proposals[0]?.requestId;

  return (
    <div className="asks pinned" ref={cards}>
      {shown.map(({ item: proposal, leaving }) => (
        <div
          className={leaving ? 'ask plan-proposal is-leaving' : 'ask plan-proposal'}
          key={proposal.requestId}
          {...(leaving ? { inert: '' } : {})}
        >
          <div className="ask-head">
            <span className="ask-tool">Plan</span>
            {proposal.agent && <span className="ask-agent">{proposal.agent}</span>}
          </div>

          <div className="plan-proposal-body">
            <Markdown text={proposal.plan} />
          </div>

          <div className="ask-actions">
            <button
              className="ask-deny"
              onClick={() => onDecide(proposal.requestId, false)}
              // Not "Deny": nothing is being refused. The work has not been
              // agreed yet, and saying so is what sends the model back to it.
              data-tooltip="Stay in plan mode and tell Claude what to change"
            >
              Keep planning
            </button>
            <button
              className="ask-allow"
              ref={proposal.requestId === first ? start : undefined}
              onClick={() => onDecide(proposal.requestId, true)}
              data-tooltip="Leave plan mode and start the work"
            >
              Start building
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
