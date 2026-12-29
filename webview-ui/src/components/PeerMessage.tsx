import { useContext } from 'react';
import { describeSender } from '../../../src/peerMessages';
import { getVsCodeApi } from '../vscodeApi';
import { EditContext } from './FileEdit';
import type { ContentItem } from '../session/types';

type PeerNode = Extract<ContentItem, { kind: 'peer' }>;

/**
 * A message that crossed between this session and another Claude session.
 *
 * Neither side of the conversation, and drawn as neither: not the user's
 * bubble, because the user did not say it, and not plain prose, because Claude
 * did not either. A named card is the only thing that answers the question a
 * reader actually has, which is who it came from - or went to.
 *
 * **Folded shut, like Thinking.** These are conversations BETWEEN agents and
 * they run long - the first real one to reach the screen was six lines of
 * somebody else's reasoning about a repository the reader was not looking at.
 * Shut, one line says who and roughly what; open, all of it. Same `details`,
 * same caret, same preview as every other fold here, so it needs no learning.
 *
 * The name is the other session's own word for itself and is drawn as reported
 * speech: the harness is explicit that a peer's identity is forgeable by any
 * process running as the same user, so nothing here is an assertion about who
 * really sent it. It is a label, not a signature.
 *
 * Mirrored for a send: same card, `to` instead of `from`, sitting where the
 * user's own messages sit.
 */
export function PeerMessage({ node }: { node: PeerNode }) {
  const { root } = useContext(EditContext);
  const { sessionId } = node;
  // `claude-code-companion-a8` says nothing to a reader, and every session
  // working in this folder is called it. See `describeSender`.
  const label = describeSender(node.name, root);
  const outgoing = node.out === true;
  return (
    <details className={`fold peer-message${outgoing ? ' is-out' : ''}`}>
      <summary>
        <span className="caret" aria-hidden="true" />
        {/* The same 7px dot a tool row wears, in Claude's own colour and with
            none of the animation: a message crossing between sessions is one
            fact, already settled, so there is nothing for a pulse to say. */}
        <span className="dot peer-dot" aria-hidden="true" />
        <span className="peer-label">{outgoing ? 'to' : 'from'}</span>
        {sessionId ? (
          <button
            type="button"
            className="peer-name is-link"
            data-tooltip="Open that conversation in a new tab"
            onClick={(event) => {
              // Inside a summary, so without this the click would open the
              // conversation AND fold the card at the same time.
              event.preventDefault();
              event.stopPropagation();
              getVsCodeApi().postMessage({ type: 'openPeerSession', sessionId });
            }}
          >
            {label}
          </button>
        ) : (
          // No link rather than a dead one: whether the sender says which
          // conversation it is is the sender's choice, and a local terminal
          // session says nothing. See `reducer/fold/peer.ts`. No tooltip
          // either - it held the raw name, which is the same string for every
          // session working in one folder and reads as nothing to anyone.
          <span className="peer-name">{label}</span>
        )}
        {/* Only ever said when it is bad news. A send that worked needs no
            word for it - the card being there is the word - but a card that
            sits there looking sent when the call was refused would be a lie. */}
        {node.status === 'error' && <span className="peer-failed">not delivered</span>}
        <span className="fold-preview">{node.text.replace(/\s+/g, ' ').trim()}</span>
      </summary>
      <div className="peer-body">{node.text}</div>
    </details>
  );
}
