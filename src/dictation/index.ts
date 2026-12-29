import WebSocket from 'ws';

import { DICTATION_FINISH_MS, DICTATION_IDLE_MS, DICTATION_MAX_MS } from '../types';
import { keyterms } from './keyterms';
import {
  CLOSE_STREAM,
  KEEPALIVE,
  KEEPALIVE_MS,
  DEEPGRAM_URL,
  MISSING_KEY_MESSAGE,
  applyTranscript,
  connectFailure,
  deepgramHeaders,
  deepgramQuery,
  pinnedVersion,
  refusedStatus,
  type Transcript,
} from './protocol';
import { hasSignal, startRecorder, type Recorder } from './recorder';
import { claimMicrophone, releaseMicrophone } from './microphone';

/**
 * Dictation: the microphone, and the words it turns into.
 *
 * All of it lives in the extension host, and that half is not a choice - the
 * webview's CSP is `default-src 'none'`, so it cannot open a socket at all.
 * The webview asks, and receives text; the recording and the stream are here.
 *
 * The recorder is PvRecorder, an open-source module that comes in the package
 * and yields raw 16 kHz mono PCM, with `rec` (sox) and `arecord` standing in on
 * a machine it has no build for - see `recorder.ts`. The words come from
 * Deepgram, on the user's own key.
 *
 * This file holds the one thing that needs both halves at once: the session
 * that owns a socket, a recorder and five timers. The pieces it is assembled
 * from are its siblings, and the surface every caller sees is re-exported at
 * the bottom.
 */

/**
 * How long a silent microphone stays open before it gives up. Silence, not
 * words: a real microphone's room noise is never all zeros, so this only
 * catches a dead one - `DICTATION_IDLE_MS` is the wait for words.
 */
const SILENCE_MS = 15000;

/** Audio held while the socket is still opening, so the first words survive. */
const MAX_BUFFERED_BYTES = 160000;

/**
 * How long the endpoint may say nothing after words before the run is
 * finished, so that it lets go of a quiet last word.
 *
 * An endpoint can hold a quiet last word back until CloseStream, and a real
 * speaker's last word is the quiet one, because intonation falls at the end of
 * a sentence.
 *
 * Counted from the last FRAME, not from the audio going quiet: no loudness
 * threshold to tune per microphone, and a frame trails the word it carries by
 * a few hundred milliseconds, so this is roughly a second of real silence. A
 * speaker pausing to think for longer than that gets a sentence break - which
 * the endpoint already puts there by itself ("Нужно как-то. Улучшить.").
 */
export const PAUSE_MS = 1200;

/**
 * Pinned builds Deepgram has refused since the extension started.
 *
 * A stream opens at every pause and every Send, so without this a build that
 * has been retired would cost each of them a refused handshake before the
 * fallback - once is enough to know.
 */
const refusedVersions = new Set<string>();

export type DictationEvents = {
  /**
   * Everything heard so far. `final` marks the end of an utterance.
   *
   * `epoch` says which run of words this is - one stream is one run. The
   * composer ignores a frame from a run whose words it has already used,
   * which is what keeps the message just sent from landing in the empty
   * draft behind it.
   */
  onText: (text: string, final: boolean, epoch: number) => void;
  onError: (message: string) => void;
  /**
   * The microphone is off and the last words are still owed.
   *
   * Fired at the top of `stop()`, before the wait for the endpoint's final
   * transcript. The panel draws the button from this; what a Send waits for
   * is `onFinal`.
   *
   * Not fired when the stream is ending because something went wrong: an
   * error has already said the dictation is over, and a "finishing" state
   * after it would be a second, contradictory answer.
   */
  onSettling: () => void;
  /**
   * This run will send no more words, and `text` is everything it said.
   *
   * Once per stream, from `finish()`, stamped with the run it closes - which
   * is the signal a held Send goes out on. It is NOT the same moment as
   * `onEnd`: a pause or an edit hands the microphone to a new stream and
   * finishes this one, so the panel is still listening when this fires and
   * `onEnd` has nothing to say to it.
   *
   * `text` is not a convenience. The composer used to read the run's words
   * off its own draft when this arrived, trusting the last `onText` to have
   * been drawn first - and React 18 puts two host messages posted in one tick
   * into one render, so it had not been, and the Send went out a word short.
   * `scripts/probe-held-send.mjs` measured it on the real bundle.
   */
  onFinal: (epoch: number, text: string) => void;
  /**
   * The endpoint said words and has now said nothing for `PAUSE_MS`: finish
   * this run so it lets go of whatever quiet word it is still holding.
   *
   * Once per stream, and never while it is already being finished. The panel
   * answers as it answers a hand edit - a new stream takes the microphone and
   * this one is closed - so the pause never switches the microphone off.
   */
  onPause: () => void;
  /** The stream has stopped on its own - silence, or the time cap. */
  onEnd: () => void;
};

/**
 * What a stream hands to the one taking over from it at a pause or an edit -
 * the things that belong to the microphone rather than to one stream.
 */
export type HandOver = {
  /** The next run. */
  epoch: number;
  /**
   * The two-minute ceiling, as a timestamp. Carried rather than restarted:
   * it is what keeps a forgotten microphone from recording forever, and a
   * stream each with its own two minutes would be no ceiling at all.
   */
  until: number;
  /**
   * The running microphone. Moved, not stopped and restarted: that would
   * reopen the device at every pause and clip the words around it.
   */
  recorder: Recorder | undefined;
  /**
   * The user's Deepgram key. Read from VS Code's secret storage, which is a
   * round trip, and a stream opens at every pause - so it is read once per
   * microphone and carried.
   */
  key: string | undefined;
};

/**
 * One dictation, from the button being pressed to the words being final.
 *
 * Deliberately not restartable: a second press makes a new one, so nothing has
 * to reason about a socket left over from the last utterance.
 */
export class Dictation {
  private socket: WebSocket | undefined;
  private recorder: Recorder | undefined;
  private keepalive: ReturnType<typeof setInterval> | undefined;
  private deadline: ReturnType<typeof setTimeout> | undefined;
  private silence: ReturnType<typeof setTimeout> | undefined;
  private readonly transcript: Transcript = { committed: '' };
  /** The wait for `PAUSE_MS` of nothing, re-armed by every word. */
  private pause: ReturnType<typeof setTimeout> | undefined;
  /** The wait for `DICTATION_IDLE_MS` without words, after which the microphone goes off. */
  private idle: ReturnType<typeof setTimeout> | undefined;
  /** Whether `onPause` has been said, because it is said once. */
  private paused = false;
  private buffered: Buffer[] = [];
  private bufferedBytes = 0;
  private open = false;
  private done = false;
  /**
   * Whether this stream is ending because something went wrong.
   *
   * Only `onSettling` reads it. `fail()` stops the stream the same way the
   * button does, so without this an error would be followed by a "finishing"
   * state that contradicts the error already on screen.
   */
  private failed = false;
  /** Whether `stop()` has already run. See the guard at the top of it. */
  private stopping = false;
  /**
   * Ends `stop()`'s wait for the endpoint to close. Called from the CURRENT
   * socket's close rather than from the one `stop()` saw: a pinned build
   * refused while connecting is replaced by a new socket, and the words a stop
   * is waiting for come on that one.
   */
  private closed: (() => void) | undefined;
  /**
   * The last interim result. An endpoint frame carries no words of its own -
   * it says the utterance ended, and what ended is whatever was last heard.
   * Committing an empty string instead loses the sentence.
   */
  private lastInterim = '';
  private heardAnything = false;
  /**
   * Which run of words this is. Not counted here but handed in at
   * construction by the panel, which counts runs the same way the composer
   * does: one per stream, and a stream per Send, pause or edit.
   */
  private readonly epoch: number;
  /** When this microphone stops at the latest - see `HandOver.until`. */
  private readonly deadlineAt: number;
  /** The key this stream opens with - see `HandOver.key`. */
  private readonly key: string | undefined;

  constructor(
    private readonly events: DictationEvents,
    private readonly options: {
      language?: string;
      /** The stream's whole keyterm list, as `keytermsFor` builds it; the house list when absent. */
      keyterms?: string[];
      /** The input to record from, by name; empty or absent for the system's own. */
      device?: string;
      /**
       * The run this stream's words belong to. The panel counts them, and a
       * stream taking over from another gets its `HandOver` instead.
       */
      epoch?: number;
    } & Partial<Omit<HandOver, 'epoch'>> = {}
  ) {
    this.epoch = options.epoch ?? 0;
    this.deadlineAt = options.until ?? Date.now() + DICTATION_MAX_MS;
    this.key = options.key;
    if (options.recorder) {
      this.recorder = options.recorder;
      options.recorder.retarget(
        (chunk) => this.audio(chunk),
        (message) => this.fail(message)
      );
    }
  }

  /**
   * Everything the stream taking over needs from this one, detached from it.
   *
   * The recorder leaves this stream here, so its `stop()` no longer reaches the
   * microphone - which is why the caller takes this BEFORE stopping it.
   */
  handOver(): HandOver {
    const recorder = this.recorder;
    this.recorder = undefined;
    return { epoch: this.epoch + 1, until: this.deadlineAt, recorder, key: this.key };
  }

  /**
   * Whether this stream is still the microphone's and not on its way out.
   *
   * What the panel checks before announcing `listening`: `start()` does not
   * throw when the recorder cannot open - it goes through `fail()`, which has
   * already posted the error - and announcing after that put the button back
   * on over a dead stream and wiped the error off it.
   */
  get live(): boolean {
    return !this.stopping && !this.done;
  }

  /** Which run this stream's words belong to. */
  get run(): number {
    return this.epoch;
  }

  start(): void {
    const key = this.key;
    if (!key) {
      this.fail(MISSING_KEY_MESSAGE);
      return;
    }
    const language = this.options.language ?? 'en';
    const pinned = pinnedVersion(language);
    this.connect(
      key,
      language,
      this.options.keyterms ?? keyterms(),
      pinned && !refusedVersions.has(pinned) ? pinned : undefined
    );

    // Before the recorder opens, because another tab's stream may be holding
    // it - and after everything above that can throw, which would leave this
    // stream holding the microphone without ever ending.
    claimMicrophone(this);
    if (!this.recorder) {
      try {
        this.recorder = startRecorder(
          (chunk) => this.audio(chunk),
          (message) => this.fail(message),
          { device: this.options.device }
        );
      } catch (error) {
        this.fail(error instanceof Error ? error.message : String(error));
        return;
      }
    }

    this.deadline = setTimeout(() => this.stop(), Math.max(0, this.deadlineAt - Date.now()));
    this.armSilence();
    this.armIdle();
  }

  /**
   * Open the socket, asking for `version` of the model when there is one.
   *
   * A pinned build Deepgram refuses - a 400 before the socket ever opened -
   * is retried once without it, on Deepgram's newest, rather than ending the
   * dictation: a pin is a preference, and a retired one must not cost the
   * user the microphone. Audio said meanwhile is still in `buffered`, so the
   * second socket gets it. A 400 WITHOUT a pin is a language Deepgram does not
   * have, and that still ends in `connectFailure`'s sentence.
   *
   * `refused` is the pin the socket before this one was turned away with. It
   * is written into `refusedVersions` only once THIS socket opens: a 400 for
   * some other reason refuses the unpinned query too, and blaming the pin for
   * it would take the pin away for the rest of the VS Code session.
   */
  private connect(
    key: string,
    language: string,
    terms: readonly string[],
    version: string | undefined,
    refused?: string
  ): void {
    const socket = new WebSocket(`${DEEPGRAM_URL}?${deepgramQuery(language, terms, version)}`, {
      headers: deepgramHeaders(key),
    });
    this.socket = socket;
    // Set once another socket has taken this one's place. Its error has been
    // answered by the replacement, and the close that follows it is not the
    // end of this dictation.
    let replaced = false;

    socket.on('open', () => {
      if (replaced) {
        return;
      }
      if (refused) {
        refusedVersions.add(refused);
      }
      this.open = true;
      socket.send(KEEPALIVE);
      // Whatever was said while the socket was still connecting.
      for (const chunk of this.buffered) {
        socket.send(chunk);
      }
      this.buffered = [];
      this.bufferedBytes = 0;
      // Stopped while it was still connecting, which a hand-over makes easy to
      // reach: a Send pressed within half a second of a pause stops the stream
      // the pause had only just opened. `stop()` could not send CloseStream to
      // a socket that was not open, so it goes now, after the audio - without
      // it the endpoint never finalises, the stop waits out its three seconds,
      // and a held last word never comes.
      if (this.stopping) {
        socket.send(CLOSE_STREAM);
        return;
      }
      this.keepalive = setInterval(() => {
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(KEEPALIVE);
        }
      }, KEEPALIVE_MS);
    });

    socket.on('message', (data) => {
      if (!replaced) {
        this.receive(String(data));
      }
    });

    socket.on('error', (error: Error) => {
      if (replaced) {
        return;
      }
      // Not after a failure: its sentence is on screen and stop() is only
      // waiting for this socket, so a second handshake would be for nothing.
      if (version && !this.open && !this.done && !this.failed && refusedStatus(error.message) === '400') {
        replaced = true;
        this.connect(key, language, terms, undefined, version);
        return;
      }
      this.fail(connectFailure(error.message));
    });

    socket.on('close', () => {
      if (replaced) {
        return;
      }
      this.finish();
      this.closed?.();
    });
  }

  /**
   * One frame from the endpoint, as the socket delivers it.
   *
   * Public so the unit suite can drive a stream without a socket - the pause
   * is a timer over these frames, and nothing about it needs a network.
   *
   * Every stream is ONE run of words, so a frame never carries words the
   * composer has already used and nothing is cut off its front - see
   * `finishDictationRun` in `src/types.ts` for why that replaced subtraction.
   */
  receive(data: string): void {
    let frame: {
      type?: string;
      is_final?: boolean;
      channel?: { alternatives?: { transcript?: string }[] };
      description?: string;
      message?: string;
    };
    try {
      frame = JSON.parse(data);
    } catch {
      return;
    }
    switch (frame.type) {
      // Interim results grow while a segment is spoken; the one with
      // `is_final` closes it, and the next segment starts from nothing. The
      // empty transcripts Deepgram sends between segments say nothing.
      case 'Results': {
        const text = frame.channel?.alternatives?.[0]?.transcript ?? '';
        if (!text) {
          break;
        }
        this.heard();
        this.armPause();
        this.armIdle();
        this.lastInterim = text;
        if (frame.is_final) {
          this.commitInterim();
        } else {
          this.events.onText(applyTranscript(this.transcript, text, false), false, this.epoch);
        }
        break;
      }
      // A second of quiet after words. A segment still interim by then is kept.
      case 'UtteranceEnd':
        this.heard();
        this.commitInterim();
        break;
      case 'Error':
        this.fail(frame.description ?? frame.message ?? 'The transcription service reported an error.');
        break;
    }
  }

  /**
   * The microphone is off and the endpoint's last words are still owed.
   *
   * The same window `onSettling` announces, asked rather than remembered: a
   * panel that re-posts the dictation state for its own reasons - a language
   * setting changed mid-dictation - has to be able to say which of the two
   * live states it is in, and deriving it from "is there a Dictation" gets
   * `listening` for the whole of this window.
   */
  get settling(): boolean {
    return this.stopping && !this.done;
  }

  /** Stop listening and let whatever is in flight land. */
  async stop(): Promise<void> {
    // A second stop is a no-op rather than a second CloseStream and a second
    // three-second wait. Its callers are the button, a Send, the silence and
    // idle timeouts, the hard cap and `fail()` - and Escape during the wait makes
    // the button one of them a second time, which is the case that made this
    // worth guarding rather than leaving to be tidy.
    if (this.stopping) {
      return;
    }
    this.stopping = true;
    // Before anything else, and before the wait below: the microphone is off
    // from here on, and the composer has to be able to tell that window apart
    // from a live microphone. See `onSettling`.
    if (!this.done && !this.failed) {
      this.events.onSettling();
    }
    this.clearTimers();
    this.recorder?.stop();
    this.recorder = undefined;
    const socket = this.socket;
    if (!socket || socket.readyState === WebSocket.CLOSED) {
      this.finish();
      return;
    }
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(CLOSE_STREAM);
    }
    await new Promise<void>((resolve) => {
      // The server sends the last endpoint after CloseStream. Waiting for it is
      // the difference between a finished sentence and a truncated one, but it
      // cannot be waited on forever.
      const giveUp = setTimeout(() => {
        this.socket?.close();
        resolve();
      }, DICTATION_FINISH_MS);
      this.closed = () => {
        clearTimeout(giveUp);
        resolve();
      };
    });
    this.finish();
  }

  /**
   * Stop and throw the run away: audio still waiting for the socket is not
   * sent, and nothing the endpoint owes is waited for. For a cancel, and for a
   * held key that turned out to be a shortcut - the right Ctrl and C is not
   * speech, and what the room was saying meanwhile is nobody's business.
   */
  discard(): void {
    if (this.done) {
      return;
    }
    const socket = this.socket;
    this.stopping = true;
    this.buffered = [];
    this.bufferedBytes = 0;
    this.lastInterim = '';
    this.transcript.committed = '';
    // Before the socket goes: one still connecting answers with an error, and
    // a run that is done has nothing to say about it.
    this.finish();
    socket?.terminate();
  }

  private audio(chunk: Buffer): void {
    if (this.done) {
      return;
    }
    if (hasSignal(chunk)) {
      this.heard();
    }
    if (this.open && this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(chunk);
      return;
    }
    if (this.bufferedBytes + chunk.length <= MAX_BUFFERED_BYTES) {
      this.buffered.push(chunk);
      this.bufferedBytes += chunk.length;
    }
  }

  private heard(): void {
    this.heardAnything = true;
    this.armSilence();
  }

  private armSilence(): void {
    clearTimeout(this.silence);
    this.silence = setTimeout(() => {
      if (!this.heardAnything) {
        this.fail(
          'No audio from the microphone. Check the input device, and that VS Code may use it.'
        );
        return;
      }
      void this.stop();
    }, SILENCE_MS);
  }

  /** Wait `PAUSE_MS` from this word; a word before then starts it again. */
  private armPause(): void {
    clearTimeout(this.pause);
    this.pause = setTimeout(() => {
      // Armed only by a word, so there is always something to let go of.
      if (!this.paused && !this.stopping && !this.done) {
        this.paused = true;
        this.events.onPause();
      }
    }, PAUSE_MS);
  }

  /** Wait `DICTATION_IDLE_MS` from this word, or from the start; then switch off. */
  private armIdle(): void {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => void this.stop(), DICTATION_IDLE_MS);
  }

  private clearTimers(): void {
    clearInterval(this.keepalive);
    clearTimeout(this.deadline);
    clearTimeout(this.silence);
    clearTimeout(this.pause);
    clearTimeout(this.idle);
    this.keepalive = undefined;
    this.deadline = undefined;
    this.silence = undefined;
    this.pause = undefined;
    this.idle = undefined;
  }

  private fail(message: string): void {
    if (this.done) {
      return;
    }
    // Set before `stop()`, which reads it: the error frame is the last word on
    // this dictation, and a `settling` after it would put the button back into
    // a state that says the words are still coming.
    this.failed = true;
    this.events.onError(message);
    void this.stop();
  }

  /** Turn whatever was last heard into words that stay. */
  private commitInterim(): void {
    if (!this.lastInterim) {
      return;
    }
    const text = this.lastInterim;
    this.lastInterim = '';
    this.events.onText(applyTranscript(this.transcript, text, true), true, this.epoch);
  }

  private finish(): void {
    if (this.done) {
      return;
    }
    this.done = true;
    // A stream cut off mid-sentence still said something.
    this.commitInterim();
    // After the last word, and before anything else: a Send is waiting on it.
    // Everything committed by now, the last interim included - so the
    // transcript IS what the run said.
    this.events.onFinal(this.epoch, this.transcript.committed);
    this.clearTimers();
    this.recorder?.stop();
    this.recorder = undefined;
    this.socket = undefined;
    releaseMicrophone(this);
    this.events.onEnd();
  }
}

// The surface `./dictation` had before it became a directory, named one by one
// rather than star-exported: what the siblings share with each other is wider
// than what the rest of the extension may see.
export {
  SAMPLE_RATE,
  deepgramQuery,
  pinnedVersion,
  deepgramHeaders,
  connectFailure,
  MISSING_KEY_MESSAGE,
  KEY_REJECTED_MESSAGE,
  applyTranscript,
  type Transcript,
} from './protocol';
export { keyterms, keytermsFor } from './keyterms';
export { LANGUAGES, customLanguage, resolveLanguage, type LanguageChoice } from './language';
export { dictationAvailable, hasSignal, listMicrophones } from './recorder';
