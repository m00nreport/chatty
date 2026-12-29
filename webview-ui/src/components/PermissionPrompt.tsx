import { useRef } from 'react';
import type { PermissionDecision, PermissionRequest } from '../../../src/types';
import { friendlyToolName } from '../../../src/toolNames';
import { useCardFocus } from '../cardFocus';
import { useLingering } from '../useLingering';
import { AskDetail } from './AskDetail';

type Props = {
  requests: PermissionRequest[];
  onDecide: (requestId: string, decision: PermissionDecision) => void;
};

/**
 * The tool calls waiting on an answer. The turn is stopped until one arrives,
 * so this sits directly above the composer where the eye already is - not in
 * the transcript, which may be scrolled anywhere.
 *
 * Several can wait at once: subagents ask on their own behalf, so a fan-out
 * can raise one each. They stack oldest first, each answered on its own.
 */
export function PermissionPrompt({ requests, onDecide }: Props) {
  const cardsRef = useRef<HTMLDivElement>(null);
  const allowRef = useRef<HTMLButtonElement>(null);
  const denyRef = useRef<HTMLButtonElement>(null);

  // The answer is the only thing that moves the session on, so the button is
  // where the keyboard already is. Focus follows the oldest request, which is
  // the one on top - and lands on Deny when the CLI asked that this one not
  // be approvable by a stray Enter. Never while a message is being typed.
  useCardFocus(cardsRef, () => (requests[0]?.defaultToNo ? denyRef : allowRef).current, requests[0]?.requestId);

  const shown = useLingering(requests, (request) => request.requestId);

  if (shown.length === 0) {
    return null;
  }
  const first = requests[0]?.requestId;

  return (
    <div className="asks pinned" ref={cardsRef}>
      {shown.map(({ item: request, leaving }) => (
        <div
          className={leaving ? 'ask is-leaving' : 'ask'}
          key={request.requestId}
          // Answered: it takes no click and gives the keyboard back at once.
          // Spread, because React 18 has no `inert` in its types.
          {...(leaving ? { inert: '' } : {})}
        >
          <div className="ask-head">
            <span className="ask-tool">{friendlyToolName(request.toolName)}</span>
            {request.agent && <span className="ask-agent">{request.agent}</span>}
            {request.server && (
              <span className="ask-server" data-tooltip={`MCP server: ${request.server.name}`}>
                from {request.server.from}
              </span>
            )}
          </div>

          <div className="ask-title">{request.title}</div>
          {request.also && <AskDetail text={request.also} />}
          {request.detail && <AskDetail text={request.detail} />}
          {request.description && <div className="ask-why">{request.description}</div>}
          {request.reason && <div className="ask-why">{request.reason}</div>}

          <div className="ask-actions">
            <button
              className="ask-deny"
              ref={request.requestId === first ? denyRef : undefined}
              onClick={() => onDecide(request.requestId, 'deny')}
              data-tooltip="Say no. Claude will try another way."
            >
              Deny
            </button>
            {request.canRemember && (
              <button
                className="ask-allow-session"
                onClick={() => onDecide(request.requestId, 'session')}
                // Session scope, deliberately: clicking a button in a chat
                // panel is not consent to write a rule into settings on disk.
                data-tooltip="Allow this and anything like it, until this tab closes"
              >
                Allow for session
              </button>
            )}
            <button
              className="ask-allow"
              ref={request.requestId === first ? allowRef : undefined}
              onClick={() => onDecide(request.requestId, 'once')}
            >
              Allow once
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
