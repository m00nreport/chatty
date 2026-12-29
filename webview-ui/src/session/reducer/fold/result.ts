/**
 * The result frame: the end of a turn.
 *
 * Its own file because it is the only fold that decides the SESSION's status
 * rather than any one item's - and the only one whose whole output is a
 * single line the panel would otherwise have nothing to mark the turn with.
 */

import { turnNote } from '../../turnNote';
import { foldPeer } from './peer';
import { bucketFor, nextId } from './state';
import type { FoldState } from './state';
import type { RawMessage } from '../../types';

export function foldResult(state: FoldState, message: RawMessage): void {
  if (message.type !== 'result') {
    return;
  }
  // A turn another session started, when the panel's own read of the
  // transcript did not get there first. The fallback rather than the main
  // path: this frame arrives only once the turn is OVER, which on a turn that
  // runs tools for a minute is a minute of showing an answer to nothing.
  // `fold/peer.ts` has the measurement and `peerMessages.ts` the read.
  foldPeer(state, message);
  state.results += 1;
  // A reply owed to a message the turn took in is not owed past its end: a
  // Stop before the answer left it set, and a turn no message starts - a
  // finished background task, a wakeup - had its first line marked a reply.
  state.awaitingReply = false;
  state.status = message.subtype === 'success' ? 'ended' : 'error';
  if (message.subtype !== 'success' && typeof message.subtype === 'string') {
    state.error = message.subtype;
  }
  // The live strip goes away with the turn, by design - it says what is
  // happening now. Without this the end of a turn was marked by nothing at
  // all, which reads as the panel losing its place. Into the main
  // conversation rather than a bucket: the turn is the session's, not any
  // subagent's.
  // The `/clear` itself is answered with a result of no turns, and a "Done"
  // there would mark a turn nobody had - under the message typed after the
  // `/clear`, when there is one, which is still waiting for its answer.
  const receipt = state.clearReceiptDue && message.num_turns === 0;
  state.clearReceiptDue = false;
  if (receipt) {
    return;
  }
  const note = turnNote(message);
  if (note) {
    bucketFor(state, undefined).push({ kind: 'note', id: nextId(state), text: note, ended: true });
  }
}
