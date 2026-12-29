/**
 * A message another Claude session sent to this one.
 *
 * Its own file because the same card is built from three different carriers,
 * and the obvious one is not among them:
 *
 * - **Replaying a stored transcript**, the peer message is a `type: 'user'`
 *   row like any other, carrying `origin` and a body wrapped in the CLI's
 *   envelope. Drawn as an ordinary bubble it put the whole wrapper on screen -
 *   the `<cross-session-message>` tag, the socket address, and the paragraph
 *   of instructions the harness appends about permission laundering - as
 *   though the user had typed it, and counted it as a turn.
 * - **Live, there is no user frame at all.** Measured 2026-08-31 with
 *   `scripts/probe-peer-message.mjs`: a session driven through the SDK is
 *   addressable (it shows in another session's `ListAgents` as `interactive`),
 *   the message is delivered and answered, and the ONLY frame on the stream
 *   carrying `origin` is the `result` that ends the turn. Everything between
 *   the `system/init` and that result is the reply. So without this the panel
 *   drew an answer to nothing.
 *
 * The two are never both present for one message: results are not written to
 * the transcript, and stored rows only arrive before the CLI is attached.
 */

import { PEER_KIND, peerKey } from '../../../../../src/peerMessages';
import { text } from '../blocks';
import { bucketFor, isRewindPoint, nextId } from './state';
import type { FoldState } from './state';
import type { RawMessage } from '../../types';

/**
 * The envelope the harness wraps the sender's text in, measured rather than
 * guessed - `origin.body` is the same text already unwrapped, and this is only
 * the fallback for a frame that does not carry one ("present only when the
 * turn is exactly one harness-formed envelope", says the SDK).
 */
const ENVELOPE = /<cross-session-message\b[^>]*>([\s\S]*?)<\/cross-session-message>/;

/** `from-name` off the envelope, for the same fallback. */
const FROM_NAME = /\bfrom-name="([^"]*)"/;

/**
 * What the card draws. `sessionId` is absent far more often than not - see
 * `openableSession`.
 */
export type PeerNote = {
  name: string;
  text: string;
  sessionId?: string;
};

type Origin = {
  kind?: unknown;
  name?: unknown;
  body?: unknown;
  fromSession?: unknown;
};

/**
 * The sender's session, when there is one this panel could actually open.
 *
 * `fromSession` is stamped by the SENDER's host, and a plain terminal CLI
 * stamps nothing: the probe's real message carried `from`, `name`, `fromMode`,
 * `msg_id` and `body`, and no `fromSession` at all. A cloud session's id
 * (`session_...`, `ses_...`) is not resumable locally either. So this answers
 * for the one case that is openable - a local session id, bare or behind the
 * desktop's `local_` prefix - and leaves the name as plain text otherwise,
 * rather than drawing a link that goes nowhere.
 */
const LOCAL_SESSION = /^(?:local_)?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

function openableSession(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const match = value.trim().match(LOCAL_SESSION);
  return match ? match[1] : undefined;
}

/**
 * The card this frame is, or nothing.
 *
 * Read from `origin` and never from the text: the envelope is sender-shaped
 * and the harness says so in as many words - `from` is "forgeable by any
 * same-user process" - so a message that merely QUOTES one must not become a
 * card. `origin` is stamped by the receiving harness and is the only handle
 * that cannot be typed by the other end.
 */
export function peerNote(message: RawMessage): PeerNote | undefined {
  const origin = message.origin as Origin | undefined;
  if (!origin || origin.kind !== PEER_KIND) {
    return undefined;
  }
  const raw = text(message.message?.content);
  const wrapped = raw.match(ENVELOPE);
  const body = text(origin.body);
  const named = text(origin.name).trim();
  const sessionId = openableSession(origin.fromSession);
  return {
    name: named || raw.match(FROM_NAME)?.[1]?.trim() || 'another session',
    text: (body || wrapped?.[1] || raw).trim(),
    ...(sessionId ? { sessionId } : {}),
  };
}

/**
 * Whether this message has already been drawn, remembering it if not.
 *
 * Three carriers reach the same card - the row the panel reads off its own
 * transcript while the turn runs, the `result` that ends that turn, and the
 * stored row on the next reload - and two of them can be in one array. The
 * `msg_id` the harness stamps is what makes that safe.
 */
function firstSighting(state: FoldState, message: RawMessage, origin: Origin): boolean {
  const key = peerKey(origin as Record<string, unknown>, text(message.message?.content));
  if (state.peerSeen.has(key)) {
    return false;
  }
  state.peerSeen.add(key);
  return true;
}

/**
 * The card, wherever the message was announced from.
 *
 * One function for all three carriers, because they only ever differed in two
 * details and both are expressed by the arguments: which bucket it belongs to,
 * and whether it counts as a turn.
 *
 * **It goes where it arrived, which for a live carrier is simply the end.** It
 * was spliced back to the start of the running turn for one round, on the
 * reasoning that a peer message is what STARTS a turn - true when the session
 * was idle, and wrong the rest of the time. Reported from a real transcript: a
 * reply that landed while this session was already working was drawn above the
 * send that asked for it. When the message DID start the turn the panel reads
 * its transcript at the init frame with nothing drawn yet, so the end is the
 * top of the turn anyway.
 *
 * The counting rule is the subtle half. `rewind.ts` builds its picker straight
 * from the stored transcript, and a message delivered while the session was
 * idle IS in it - user-role, uuid, not synthetic - so skipping the count would
 * put every later bubble's `turn` one out of step with `targetForTurn`'s index
 * fallback, the drift `foldedSends.ts` already documents. One delivered
 * mid-turn is stored as an `attachment` instead, is therefore NOT in that
 * picker, and is marked `isQueuedCommand` for exactly this reason. The card itself
 * carries no `turn` either way, so it offers no Rewind of its own.
 */
export function foldPeer(
  state: FoldState,
  message: RawMessage,
  parentId: string | null = null
): boolean {
  const note = peerNote(message);
  if (!note) {
    return false;
  }
  if (!firstSighting(state, message, message.origin as Origin)) {
    return true;
  }
  if (parentId === null && isRewindPoint(message)) {
    state.turns += 1;
  }
  bucketFor(state, parentId).push({ kind: 'peer', id: nextId(state), ...note });
  return true;
}
