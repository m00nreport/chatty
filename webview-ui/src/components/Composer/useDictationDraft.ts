/**
 * The composer's half of dictation: two refs and the effects that keep them
 * honest.
 *
 * The RULES about dictated text - what may still be written into the draft, what
 * a finished run leaves behind, what an edit does - live in `webview-ui/src/
 * dictationDraft.ts` and are pure. What is here is the part that cannot be:
 * when the session is anchored, and what redraws when a transcript lands. Its
 * own file so those are read together, since it is the pairing that is subtle
 * rather than any one of them alone.
 *
 * `cancelledDraft` and `closeDictation` stay with their caller: Escape is the
 * one moment a session ENDS, and it is the component's. Send does not end one -
 * it uses a run's words and leaves the microphone listening, which is
 * `runFinished`.
 */

import { useEffect, useRef, useState } from 'react';
import type { MutableRefObject, RefObject } from 'react';
import {
  NO_DICTATION,
  dictatedDraft,
  discardedRun,
  editedDictation,
  finishedRun,
  heardInRun,
  isNextRun,
  openDictation,
} from '../../dictationDraft';
import type { DictationSession } from '../../dictationDraft';
import { hearDraft, settledDraft } from '../../dictationWords';
import type { HeardDraft } from '../../dictationWords';
import type { DictationState, DictationText } from '../../session/panelState';

type Options = {
  /**
   * The microphone. `unavailable` draws no button at all: an offer to dictate
   * that cannot dictate is worse than no offer.
   */
  dictation: DictationState;
  /**
   * Everything heard so far, replaced rather than appended - the host sends
   * the whole transcript each time. `tick` rises even when the words do not,
   * so a correction that lands on the same string still redraws, and `epoch`
   * says which run of words they belong to.
   */
  dictationText: DictationText;
  draft: string;
  setDraft: (draft: string) => void;
  textareaRef: RefObject<HTMLTextAreaElement>;
  /**
   * Finish run `epoch` on the host and keep listening on a fresh stream. A
   * hand edit asks for it here; Send asks through the composer, because Send
   * also waits for the answer.
   */
  onFinishDictationRun: (epoch: number) => void;
};

export type DictationDraft = {
  listening: boolean;
  /**
   * The microphone is off and the last words are still owed - see the
   * `dictation` frame in `src/types.ts`.
   */
  settling: boolean;
  /** Named on the button, in the shape the tooltips splice in: ` (en-GB)`. */
  language: string;
  /**
   * The last draft the microphone wrote, and when each of its words was heard.
   * Of no use once `draft` is anything else - typed, sent or cancelled.
   */
  heard: HeardDraft;
  /**
   * The draft as it was when this run of words started. Dictated words follow
   * it rather than replacing it, so speaking into a half-typed message keeps
   * what was typed - and cancelling puts exactly that back.
   */
  dictationSession: MutableRefObject<DictationSession>;
  /**
   * The host says a run is finished. Puts the draft it leaves - or, when
   * `sending`, an empty one - into the composer with whatever the next run
   * has already said behind it, and returns the run's words so a waiting Send
   * can send exactly those. `undefined` for a run the draft has already left.
   */
  runFinished: (
    final: { epoch: number; text: string },
    currentDraft: string,
    sending: boolean
  ) => string | undefined;
  /** The run's words went out without waiting for its end: drop the rest of it. */
  discardRun: () => void;
  /**
   * The draft was edited by hand while a dictation runs. Ends the run on the
   * host if it has shown words - see `editedDictation` - and follows the edit
   * from then on.
   */
  editWords: (draft: string) => void;
};

export function useDictationDraft({
  dictation,
  dictationText,
  draft,
  setDraft,
  textareaRef,
  onFinishDictationRun,
}: Options): DictationDraft {
  const dictationSession = useRef<DictationSession>(NO_DICTATION);
  /**
   * The latest words from the run AFTER the draft's - the stream that took the
   * microphone at a pause or an edit - kept until the draft moves on to
   * that run. See `isNextRun` for why they can arrive early and why only the
   * latest counts.
   */
  const nextRun = useRef<{ text: string; epoch: number } | undefined>(undefined);

  const [heard, setHeard] = useState<HeardDraft>(() => settledDraft(''));
  /** Write the draft from what was said, which is what makes its new words fade in. */
  const say = (words: string) => {
    const now = performance.now();
    setHeard((before) => hearDraft(before.text === draft ? before : settledDraft(draft), words, now));
    setDraft(words);
  };

  const listening = dictation.state === 'listening';
  const settling = dictation.state === 'settling';
  /** Named on the button: which language it listens in is not a surprise worth having. */
  const language = dictation.language ? ` (${dictation.language})` : '';

  // Anchor the draft once, at the moment listening starts, on the run the host
  // says the microphone is on.
  useEffect(() => {
    if (listening) {
      dictationSession.current = openDictation(draft, dictation.run ?? 0);
      nextRun.current = undefined;
      textareaRef.current?.focus();
    }
    // `draft` and the run are deliberately not dependencies: this reads them
    // once, and re-running on every dictated word would re-anchor to what was
    // just said.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listening]);

  // The rule, and why a transcript can arrive too late to be wanted, are in
  // `dictationDraft.ts`.
  useEffect(() => {
    if (dictationText.tick === 0) {
      return;
    }
    const next = dictatedDraft(
      dictationSession.current,
      dictationText.text,
      dictationText.epoch
    );
    if (next !== undefined) {
      dictationSession.current = heardInRun(dictationSession.current);
      say(next);
      return;
    }
    if (isNextRun(dictationSession.current, dictationText.epoch)) {
      nextRun.current = { text: dictationText.text, epoch: dictationText.epoch };
    }
  }, [dictationText]);

  const runFinished = (
    final: { epoch: number; text: string },
    currentDraft: string,
    sending: boolean
  ): string | undefined => {
    const done = finishedRun(dictationSession.current, final, currentDraft, sending);
    if (!done) {
      return undefined;
    }
    dictationSession.current = done.session;
    const kept = nextRun.current;
    nextRun.current = undefined;
    const behind = kept
      ? dictatedDraft(dictationSession.current, kept.text, kept.epoch)
      : undefined;
    if (behind !== undefined) {
      dictationSession.current = heardInRun(dictationSession.current);
      say(behind);
    } else {
      say(sending ? '' : done.draft);
    }
    return done.draft;
  };

  const discardRun = () => {
    dictationSession.current = discardedRun(dictationSession.current);
  };

  const editWords = (edited: string) => {
    const { session, finishRun } = editedDictation(dictationSession.current, edited);
    dictationSession.current = session;
    // Asked of a stopping microphone too: the host leaves a stream that is
    // already finishing to finish, so there is no second path to keep.
    if (finishRun !== undefined) {
      onFinishDictationRun(finishRun);
    }
  };

  return {
    listening,
    settling,
    language,
    heard,
    dictationSession,
    runFinished,
    discardRun,
    editWords,
  };
}
