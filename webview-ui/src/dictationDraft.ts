/**
 * What dictated words do to the draft.
 *
 * Pulled out of the composer because the rules are not obvious and the timing
 * is not local: transcripts arrive from the host asynchronously, and every one
 * of these rules was a shipped bug first.
 *
 * **A run is one stream on the host.** A Send pressed with the microphone on,
 * a pause in speech and a hand edit each end one, and the microphone moves to
 * a fresh stream stamped with the next run. Nothing is ever carried from one
 * run to the next, so nothing has to be subtracted - see `finishDictationRun`
 * in `src/types.ts` for what that replaced and why.
 *
 * **The host counts runs; the composer adopts them.** It opens on the run the
 * `listening` frame names and moves on only when a run's `dictationFinal`
 * arrives. Counting at both ends is how a reloaded webview and an empty-draft
 * Send each left the two a run apart for good.
 *
 * **A run's words come with its end.** The composer used to read them off its
 * own draft when the final arrived, trusting the last `dictationText` to have
 * been drawn first. React 18 puts two host messages posted in one tick into
 * one render, so it had not been: `scripts/probe-held-send.mjs` on the real
 * bundle sent "hello" for "hello world", and erased "bug." at a pause. Nothing
 * drawn is trusted now.
 */

import type { SendPriority } from '../../src/types';

/** One run of dictated words, from its stream opening to those words being used. */
export type DictationSession = {
  /**
   * The draft as it was when this run started. Dictated words follow it rather
   * than replacing it, so speaking into a half-typed message keeps what was
   * typed, and cancelling puts exactly that back.
   */
  anchor: string;
  /**
   * Whether anything is still waiting for these words. False once they have
   * been cancelled - and a late transcript is then ignored rather than written
   * to a composer that has moved on. Sending does NOT clear this: the
   * microphone may still be listening, and then the next words are wanted.
   */
  live: boolean;
  /**
   * Which run of words this is - the host's number, adopted rather than
   * counted. A frame carrying an older one was spoken into a draft that no
   * longer exists.
   */
  epoch: number;
  /**
   * Whether this run has put any words into the draft yet. A hand edit ends a
   * run that has - see `editedDictation` - and only re-anchors one that has
   * not, which is what keeps every keystroke of an edit from opening a stream.
   */
  shown: boolean;
  /**
   * Whether the rest of this run is unwanted: its words were edited by hand or
   * already sent without waiting. Its frames are ignored and its final only
   * moves the draft on - the draft as it stands is what the run leaves behind.
   */
  discard: boolean;
};

/** Before anything has been said. */
export const NO_DICTATION: DictationSession = {
  anchor: '',
  live: false,
  epoch: 0,
  shown: false,
  discard: false,
};

/**
 * Anchor the draft, once, at the moment listening starts, on the run the host
 * says the microphone is on - zero for one just switched on, and the host's
 * number for a webview reloaded under a live one.
 */
export function openDictation(draft: string, run = 0): DictationSession {
  return { anchor: anchorOn(draft), live: true, epoch: run, shown: false, discard: false };
}

/** A frame from this run has put words in the draft. */
export function heardInRun(session: DictationSession): DictationSession {
  return session.shown ? session : { ...session, shown: true };
}

/**
 * The rest of this run is unwanted. What a Send that did not wait, or one
 * that waited out its ceiling, leaves behind: the words have gone, and
 * anything the run says after that would land in the composer they left.
 */
export function discardedRun(session: DictationSession): DictationSession {
  return { ...session, anchor: '', discard: true };
}

/**
 * What a hand edit does to a running dictation, and whether it has to end the
 * run on the host.
 *
 * - A run that has shown words is ended: `finishRun` names it, and until its
 *   final arrives the rest of what it says is dropped - it was never on
 *   screen, and after the edit it would read as said there. The run number
 *   does NOT move here; it moves on the host's final, like every other time.
 * - A run already ended by an earlier keystroke is only re-anchored: one
 *   request per run, not one per letter.
 * - A run that has shown nothing is only re-anchored. Everything it will say
 *   is new relative to the edit, so there is nothing to end.
 */
export function editedDictation(
  session: DictationSession,
  draft: string
): { session: DictationSession; finishRun?: number } {
  if (!session.live) {
    return { session };
  }
  if (!session.shown || session.discard) {
    return { session: { ...session, anchor: anchorOn(draft) } };
  }
  return {
    session: { ...session, anchor: anchorOn(draft), discard: true },
    finishRun: session.epoch,
  };
}

/**
 * A run the host says is finished: the draft it leaves, and the session that
 * moves on to the next run. `undefined` for a run the draft has already left,
 * and for a dictation that was cancelled.
 *
 * `sending` is a Send that was waiting for this run: the words leave with the
 * message, so the next run starts from an empty composer rather than after
 * them. Without it this is a pause, and the next run follows the words.
 *
 * The words are the final's own, not the draft's - see the note at the top.
 * The draft as it stands is used only where it IS the truth: a run whose rest
 * was discarded, a run that said nothing, and a composer that is behind.
 *
 * Behind means a final went by unseen - the host never is, because the
 * composer only moves on a final. What was drawn of that run stays, and the
 * run the host just finished follows it.
 */
export function finishedRun(
  session: DictationSession,
  final: { epoch: number; text: string },
  currentDraft: string,
  sending = false
): { draft: string; session: DictationSession } | undefined {
  if (!session.live || final.epoch < session.epoch) {
    return undefined;
  }
  const words = final.text.trim();
  let draft: string;
  if (!words) {
    draft = currentDraft;
  } else if (final.epoch > session.epoch) {
    draft = anchorOn(currentDraft) + words;
  } else if (session.discard) {
    draft = currentDraft;
  } else {
    draft = session.anchor + words;
  }
  return { draft, session: openDictation(sending ? '' : draft, final.epoch + 1) };
}

/**
 * Nothing is waiting for these words any more. Stopping the microphone does
 * NOT do this: stopping is how a dictation finishes normally, and the words it
 * produced are still wanted. Cancelling does.
 */
export function closeDictation(session: DictationSession): DictationSession {
  return { ...session, live: false };
}

/**
 * The draft a transcript produces, or `undefined` to leave the draft alone.
 *
 * Each transcript is the whole of what has been said in ITS run, so this is the
 * anchor plus that - never an append, which is what makes a correction inside
 * an utterance rewrite cleanly instead of stacking up.
 */
export function dictatedDraft(
  session: DictationSession,
  text: string,
  epoch: number
): string | undefined {
  if (!session.live || session.discard || epoch !== session.epoch) {
    return undefined;
  }
  return session.anchor + text;
}

/** What the draft goes back to when a dictation is cancelled. */
export function cancelledDraft(session: DictationSession): string {
  return session.anchor.trimEnd();
}

/**
 * Where dictated words start. One space after what is already there and none
 * at all after nothing, so neither an empty composer nor a typed word ends up
 * with a stray gap in front of the first word spoken.
 */
function anchorOn(draft: string): string {
  return draft.trim() ? `${draft.trimEnd()} ` : '';
}

/** A Send waiting for one run of words to be complete. */
export type HeldSend = {
  priority: SendPriority;
  epoch: number;
  /**
   * Send only if something was said. A dictation key let go is not a press of
   * Send: a tap of it, or a hold with nothing heard, must not send whatever
   * was typed in the box before.
   */
  ifSpoken: boolean;
};

/**
 * Whether a released Send has something to send. `spoken` is whether any words
 * came since the microphone went on, over however many runs the pauses made of
 * it.
 */
export function heldSendHasWords(held: HeldSend, spoken: boolean): boolean {
  return !held.ifSpoken || spoken;
}

/**
 * Whether this word from the host - run `final.epoch` is complete - lets the
 * Send go.
 *
 * Its own run or a later one. A later one because the composer can be behind
 * but the host cannot, so a final for a later run means the one being waited
 * on has gone by unseen - waiting for it exactly would wait out the ceiling
 * for a frame not coming. Run numbers never repeat within a panel - the host
 * counts them up from wherever the last microphone left off - so a leftover
 * final from an earlier microphone cannot name a run a new Send waits on.
 */
export function heldSendReleased(
  held: HeldSend | undefined,
  final: { epoch: number }
): held is HeldSend {
  return held !== undefined && final.epoch >= held.epoch;
}

/**
 * Whether a frame belongs to the run AFTER the one the draft is on.
 *
 * A Send, a pause or an edit hands the microphone to a new stream at once,
 * stamped with the next run, so nothing said straight after is lost - and that
 * stream's first words can arrive before the old run's final. They are kept
 * rather than dropped. Only the latest is worth keeping, because each frame is
 * the whole phrase so far.
 */
export function isNextRun(session: DictationSession, epoch: number): boolean {
  return session.live && epoch === session.epoch + 1;
}
