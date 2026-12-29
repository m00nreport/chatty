import { describe, it, expect } from 'vitest';
import type { DictationSession } from '../webview-ui/src/dictationDraft';
import {
  NO_DICTATION,
  cancelledDraft,
  closeDictation,
  dictatedDraft,
  editedDictation,
  finishedRun,
  heardInRun,
  heldSendHasWords,
  heldSendReleased,
  isNextRun,
  openDictation,
} from '../webview-ui/src/dictationDraft';

/**
 * A Send that waited for its run, as the composer does it: the host's final
 * carries the words, and the next run starts from an empty composer.
 */
function sent(session: DictationSession, words: string): DictationSession {
  return finishedRun(session, { epoch: session.epoch, text: words }, words, true)!.session;
}

/** A run that shows `words`, then a hand edit to `edited`, then the run's end. */
function edited(opened: DictationSession, words: string, edit: string): DictationSession {
  const shown = heardInRun(opened);
  const { session } = editedDictation(shown, edit);
  return finishedRun(session, { epoch: session.epoch, text: words }, edit)!.session;
}

describe('dictating into the draft', () => {
  it('puts the words in an empty composer', () => {
    const session = openDictation('');
    expect(dictatedDraft(session, 'hello there', session.epoch)).toBe('hello there');
  });

  it('follows what was already typed rather than replacing it', () => {
    const session = openDictation('look at');
    expect(dictatedDraft(session, 'this file', session.epoch)).toBe('look at this file');
  });

  it('rewrites the whole utterance, so a correction does not stack up', () => {
    // Every transcript is the whole of what has been said so far.
    const session = openDictation('');
    expect(dictatedDraft(session, 'fix the buk', session.epoch)).toBe('fix the buk');
    expect(dictatedDraft(session, 'fix the bug', session.epoch)).toBe('fix the bug');
  });

  it('does not double the space after a typed word', () => {
    expect(dictatedDraft(openDictation('note:   '), 'done', 0)).toBe('note: done');
  });

  it('puts back exactly what was typed when the dictation is cancelled', () => {
    expect(cancelledDraft(openDictation('half a sentence'))).toBe('half a sentence');
    expect(cancelledDraft(openDictation(''))).toBe('');
  });
});

describe('a transcript that arrives after the words were used', () => {
  // The bug this describes: the endpoint sends its last transcript AFTER
  // CloseStream, and `Dictation.stop()` waits up to three seconds for it. Stop
  // the microphone, press Send, and that final frame landed in the composer
  // that had just been cleared - so the message came back as a fresh draft.
  it('leaves the composer alone once the message has been sent', () => {
    const session = closeDictation(openDictation(''));
    expect(dictatedDraft(session, 'the whole sentence', session.epoch)).toBeUndefined();
  });

  it('leaves the composer alone once the dictation was cancelled', () => {
    const session = closeDictation(openDictation('typed'));
    expect(dictatedDraft(session, 'spoken', session.epoch)).toBeUndefined();
  });

  it('does not clobber what was typed after the send', () => {
    // Worse than the reported symptom, same cause: the late frame overwrites
    // whatever the user started typing next.
    const session = closeDictation(openDictation(''));
    expect(dictatedDraft(session, 'old words', session.epoch)).toBeUndefined();
  });

  it('takes words again once the microphone is opened for a new session', () => {
    const closed = closeDictation(openDictation(''));
    expect(dictatedDraft(closed, 'ignored', closed.epoch)).toBeUndefined();
    const reopened = openDictation('');
    expect(dictatedDraft(reopened, 'heard again', reopened.epoch)).toBe('heard again');
  });

  it('ignores anything said before a session was ever opened', () => {
    expect(dictatedDraft(NO_DICTATION, 'nobody asked', NO_DICTATION.epoch)).toBeUndefined();
  });
});

describe('the words are used but the microphone is still on', () => {
  // The reported bug, both halves of it. Sending a dictated message ENDED the
  // session, and the session was re-opened only when `listening` went from
  // false to true - so a microphone that kept blinking after Send never took
  // another word, and the only way out was to switch it off and on again.
  it('takes the next message without the microphone being restarted', () => {
    const opened = openDictation('');
    expect(dictatedDraft(opened, 'the first message', opened.epoch)).toBe('the first message');
    const after = sent(opened, 'the first message');
    expect(dictatedDraft(after, 'the second message', after.epoch)).toBe('the second message');
  });

  it('ignores the transcript still in flight from the message just sent', () => {
    const after = sent(openDictation(''), 'the first message');
    expect(dictatedDraft(after, 'the first message', 0)).toBeUndefined();
  });

  it('keeps taking words through several messages', () => {
    let session = openDictation('');
    for (const words of ['one', 'two', 'three']) {
      expect(dictatedDraft(session, words, session.epoch)).toBe(words);
      session = sent(session, words);
    }
  });

  it('is still ended by Escape, which stops the microphone too', () => {
    const cancelled = closeDictation(sent(openDictation(''), 'said'));
    expect(dictatedDraft(cancelled, 'anything', cancelled.epoch)).toBeUndefined();
  });
});

describe('editing dictated words by hand', () => {
  // Every transcript used to rewrite the WHOLE draft from an anchor fixed when
  // the microphone opened, so a word deleted by hand came straight back with
  // the next frame. The edit is what the run leaves behind now.
  it('leaves the draft empty when it was edited down to nothing', () => {
    const after = edited(openDictation(''), 'fix the bug', '');
    expect(dictatedDraft(after, 'starting over', after.epoch)).toBe('starting over');
  });

  it('does not double the space the edit left behind', () => {
    const after = edited(openDictation(''), 'half a sentence here', 'half a sentence   ');
    expect(dictatedDraft(after, 'and the rest', after.epoch)).toBe('half a sentence and the rest');
  });

  it('puts back what the edit left, not what was there when the microphone opened', () => {
    // Escape after an edit is the same promise as Escape before one: the
    // composer goes back to what is NOT dictated, and the edit is now part of
    // that.
    const { session } = editedDictation(openDictation('typed'), 'typed and edited');
    expect(cancelledDraft(session)).toBe('typed and edited');
  });
});

describe('a Send pressed before the words are complete', () => {
  /**
   * The owner sends with the microphone ON, which was the path nothing held. The
   * endpoint can keep a quiet last word back until its stream is closed - so the Send finishes the stream instead, and goes out
   * when that stream says it has nothing more.
   */
  it('is released by the run it is waiting on, and by no earlier one', () => {
    const held = { priority: undefined, epoch: 1, ifSpoken: false };
    expect(heldSendReleased(held, { epoch: 1 })).toBe(true);
    // A stream finishing from an earlier run - the one a stop was already
    // taking down - says nothing about the words this Send is waiting for.
    expect(heldSendReleased(held, { epoch: 0 })).toBe(false);
    expect(heldSendReleased(undefined, { epoch: 1 })).toBe(false);
  });

  it('is released by a later run too, because the host is never behind the composer', () => {
    // A composer that missed a run's final is behind, and the next final it
    // does see is for a later run. Waiting for the exact one would wait out
    // the ceiling for a frame that is not coming.
    expect(heldSendReleased({ priority: undefined, epoch: 1, ifSpoken: false }, { epoch: 2 })).toBe(true);
  });

  it('sends whatever is in the box for a press of Send, and only spoken words for a key let go', () => {
    const pressed = { priority: undefined, epoch: 1, ifSpoken: false };
    const letGo = { priority: undefined, epoch: 1, ifSpoken: true };
    expect(heldSendHasWords(pressed, false)).toBe(true);
    // A tap of the key over a half-typed message.
    expect(heldSendHasWords(letGo, false)).toBe(false);
    expect(heldSendHasWords(letGo, true)).toBe(true);
  });
});

describe('words from the stream that took over at Send', () => {
  /**
   * Send hands the microphone to a new stream at once, so nothing said right
   * after pressing it is lost, and that stream stamps its words with the NEXT
   * run. They can arrive before the old stream has finished and the Send has
   * gone out. They are not dropped: each frame is the whole phrase so far, so
   * the latest is kept and put in the moment the draft moves on to its run.
   */
  it('recognises a frame from the next run as one to keep', () => {
    const session = openDictation('');
    expect(isNextRun(session, session.epoch + 1)).toBe(true);
  });

  it('does not keep one from the run the draft is on, or one further ahead', () => {
    const session = openDictation('');
    expect(isNextRun(session, session.epoch)).toBe(false);
    expect(isNextRun(session, session.epoch + 2)).toBe(false);
  });

  it('keeps nothing once the dictation was cancelled', () => {
    const cancelled = closeDictation(openDictation(''));
    expect(isNextRun(cancelled, cancelled.epoch + 1)).toBe(false);
  });

  it('lands in the empty composer once the held Send has gone out', () => {
    // The whole chain, as pure steps: the words kept for the next run are
    // exactly what the draft reads once the Send has used this run's words.
    const listening = openDictation('');
    const kept = { text: 'and then the next thing', epoch: listening.epoch + 1 };
    const after = sent(listening, 'the message');
    expect(dictatedDraft(after, kept.text, kept.epoch)).toBe('and then the next thing');
  });
});

describe('a run the host says is finished', () => {
  /**
   * The final carries the run's words, and the composer takes them from THERE.
   *
   * It used to read them off its own draft in the render the final arrived
   * in, on the assumption that the run's last `dictationText` had been drawn
   * by then - two host messages, two events, two renders. React 18 puts two
   * messages queued back to back into ONE render. `scripts/probe-held-send.mjs`
   * on the real bundle, the same two frames posted apart and then together:
   *
   *     apart      sent "hello world"
   *     together   sent "hello"            - the last word lost
   *     pause      left "fix the and more" - "bug." erased at a pause
   *
   * Nothing drawn is trusted now: the run's words come with its end.
   */
  const final = (epoch: number, text: string, tick = 1) => ({ epoch, text, tick });

  it("takes the run's words from the final, not from what was drawn", () => {
    const session = heardInRun(openDictation('', 0));
    const done = finishedRun(session, final(0, 'hello world'), 'hello');
    expect(done?.draft).toBe('hello world');
    expect(done?.session.epoch).toBe(1);
  });

  it('keeps what was typed before the microphone opened', () => {
    const session = openDictation('typed', 0);
    expect(finishedRun(session, final(0, 'and said'), 'typed')?.draft).toBe('typed and said');
  });

  it('follows the finished run with the next one, rather than replacing it', () => {
    const done = finishedRun(heardInRun(openDictation('', 0)), final(0, 'Fix the bug.'), 'fix the');
    expect(dictatedDraft(done!.session, 'and more', 1)).toBe('Fix the bug. and more');
  });

  it('moves on even when the run said nothing, so the two ends stay in step', () => {
    // Enter on an empty draft with the microphone on used to leave the
    // composer a run behind the host for good - every word after it went to
    // the wrong run and was never drawn.
    const done = finishedRun(openDictation('', 0), final(0, ''), '');
    expect(done?.draft).toBe('');
    expect(done?.session.epoch).toBe(1);
  });

  it('ignores a final from a run the draft has already left', () => {
    const later = finishedRun(openDictation('', 0), final(0, 'one'), '')!.session;
    expect(finishedRun(later, final(0, 'one'), 'one')).toBeUndefined();
  });

  it('catches up when it has missed a run, keeping what is on screen', () => {
    // Behind means a final went by unseen. What was drawn of that run stays,
    // and the run the host just finished follows it.
    const behind = heardInRun(openDictation('', 0));
    const done = finishedRun(behind, final(1, 'second run'), 'first run');
    expect(done?.draft).toBe('first run second run');
    expect(done?.session.epoch).toBe(2);
  });

  it('leaves a cancelled dictation alone', () => {
    expect(finishedRun(closeDictation(openDictation('', 0)), final(0, 'x'), '')).toBeUndefined();
  });
});

describe('the run a microphone opens on', () => {
  it('is the one the host says, not zero', () => {
    // A webview reloaded under a live microphone came back counting from 0
    // while the host was several runs on, and every word after that went to
    // a run the composer was not drafting.
    expect(openDictation('', 3).epoch).toBe(3);
  });
});

describe('a hand edit while the microphone is on', () => {
  /**
   * The subtraction this replaced kept one stream across the edit and cut the
   * words already shown off the front of every later frame. The endpoint
   * rewrites what it has said - punctuation, capitals, "VS-код" into two
   * words - and a rewrite that changed the word count put a deleted word back
   * or swallowed a new one. So an edit ends the run instead, the same way a
   * Send and a pause do, and there is nothing left to subtract.
   *
   * The run number does NOT move here. It moves only on the host's final, so
   * the two ends count the same thing and cannot drift apart.
   */
  const final = (epoch: number, text: string) => ({ epoch, text, tick: 1 });

  it('ends a run that has shown words, and the edit is what the run leaves behind', () => {
    const shown = heardInRun(openDictation('', 0));
    const { session, finishRun } = editedDictation(shown, 'Я перезагрузил VS-код а');
    expect(finishRun).toBe(0);
    expect(session.epoch).toBe(0);
    const done = finishedRun(session, final(0, 'Я перезагрузил VS код и'), 'Я перезагрузил VS-код а');
    expect(done?.draft).toBe('Я перезагрузил VS-код а');
    expect(dictatedDraft(done!.session, 'дальше', 1)).toBe('Я перезагрузил VS-код а дальше');
  });

  it("drops the finished run's remaining frames, because the edit is what was kept", () => {
    // The endpoint may still hold a quiet word from before the edit. It was
    // never on screen, and landing after the edit it would read as said there.
    const shown = heardInRun(openDictation('', 0));
    const { session } = editedDictation(shown, 'исправленный текст');
    expect(dictatedDraft(session, 'исходный текст и тихое слово', 0)).toBeUndefined();
  });

  it('asks the host once per run, not once per keystroke', () => {
    const shown = heardInRun(openDictation('', 0));
    const first = editedDictation(shown, 'abc');
    expect(first.finishRun).toBe(0);
    expect(editedDictation(first.session, 'abcd').finishRun).toBeUndefined();
  });

  it('only re-anchors a run that has shown nothing yet - there is nothing to end', () => {
    const quiet = openDictation('', 0);
    const { session, finishRun } = editedDictation(quiet, 'typed');
    expect(finishRun).toBeUndefined();
    expect(dictatedDraft(session, 'and spoken', 0)).toBe('typed and spoken');
  });

  it('leaves a dictation that is not running alone', () => {
    const { session, finishRun } = editedDictation(NO_DICTATION, 'typed');
    expect(finishRun).toBeUndefined();
    expect(session).toBe(NO_DICTATION);
  });
});
