/**
 * The wire: the endpoint's address, the shape it is asked for a stream in, and
 * the transcript that comes back.
 *
 * Deepgram's live endpoint, on the user's own key. Every value here was run
 * against the real socket with `scripts/probe-deepgram.mjs` on 2026-10-13, so
 * they live in one place a probe can be compared against.
 * Nothing here records or plays anything.
 */

export const DEEPGRAM_URL = 'wss://api.deepgram.com/v1/listen';

/** The format both the recorder and the endpoint are pinned to. */
export const SAMPLE_RATE = 16000;

/** Every 8s, or the server closes a stream that is merely listening. */
export const KEEPALIVE_MS = 8000;

export const KEEPALIVE = JSON.stringify({ type: 'KeepAlive' });
export const CLOSE_STREAM = JSON.stringify({ type: 'CloseStream' });

/**
 * The stream's query string.
 *
 * `nova-3` because it is the model that takes `multi` and keyterms. Interim
 * results so words appear while they are said - about a second behind the
 * voice, measured - and `smart_format` for punctuation, which Deepgram
 * includes at no extra cost. `endpointing` and `utterance_end_ms` close a
 * segment after a short pause and say so after a second of quiet.
 *
 * Each keyterm is its own parameter, Deepgram's rule. Keyterms are a flat
 * add-on per minute of audio whenever any is sent, not a charge per term, so
 * the list's length costs nothing and only an empty one saves the add-on.
 *
 * `version` asks for one build of the model rather than the newest - see
 * `pinnedVersion`. Left out, Deepgram serves its latest.
 */
export function deepgramQuery(language: string, keyterms: readonly string[], version?: string): string {
  const params = new URLSearchParams({
    model: 'nova-3',
    language,
    encoding: 'linear16',
    sample_rate: String(SAMPLE_RATE),
    channels: '1',
    interim_results: 'true',
    endpointing: '300',
    utterance_end_ms: '1000',
    smart_format: 'true',
  });
  if (version) {
    params.set('version', version);
  }
  for (const term of keyterms) {
    params.append('keyterm', term);
  }
  return params.toString();
}

/**
 * Builds of `nova-3` held back from Deepgram's newest, by language.
 *
 * Russian only. On 2026-12-04 Deepgram replaced its streaming Russian model,
 * and the new one drops English words said inside a Russian sentence, often
 * whole: "check the pull request and merge to master" in Russian came back as
 * the two Russian words around them. Measured 2026-12-17 with
 * `scripts/probe-deepgram-mixed.mjs`, keyterms on, found/expected English
 * words, two-voice set: 6/17 on `2026-12-04.33697`, 14/17 on
 * `2026-08-03.26753` - the build this extension had when the keyterm fix was
 * measured at 12/17 on 2026-11-01. The Russian around them, and a wholly
 * Russian sentence, came back the same on both. `metadata.model_info` in the
 * stream confirmed which build answered.
 *
 * Deepgram lists every build with `GET /v1/models?include_outdated=true`. A
 * build it no longer serves is refused with a 400, which is why a pin is only
 * ever a first try: the stream falls back to the newest (see `Dictation`).
 * Take a language out of here once its newest build is no worse.
 */
const PINNED_VERSIONS: Readonly<Record<string, string>> = { ru: '2026-08-03.26753' };

/** The build to ask for first, for a language code as the setting resolves it. */
export function pinnedVersion(language: string): string | undefined {
  return PINNED_VERSIONS[language.split('-')[0].toLowerCase()];
}

/** The HTTP status of a refused upgrade, as `ws` puts it in the error message. */
export function refusedStatus(message: string): string | undefined {
  return /^Unexpected server response: (\d+)/.exec(message)?.[1];
}

/**
 * The headers the socket opens with: the key, and nothing else.
 *
 * This is the one place in the repository where fewer headers is the point:
 * say whose key it is, and never pass for some other client.
 */
export function deepgramHeaders(key: string): Record<string, string> {
  return { Authorization: `Token ${key}` };
}

/** The command a key is set with, as the palette shows it. */
const SET_KEY = '"Chatty: Set Deepgram Key"';

/**
 * Said when Deepgram refuses the key. Its own constant because the panel
 * answers it by forgetting the key, so the next press asks for another
 * rather than reading the rejected one again.
 */
export const KEY_REJECTED_MESSAGE = 'Deepgram did not accept the key. Press the microphone again to enter another.';

/** Said when the microphone is switched on and there is no key to open it with. */
export const MISSING_KEY_MESSAGE = `Dictation needs a Deepgram key. Set one with ${SET_KEY}.`;

/**
 * A refused connection, in the reader's terms.
 *
 * `ws` reports the HTTP status of a refused upgrade in its message, and the
 * statuses Deepgram uses were measured: 401 for a key it does not know, 400
 * for a language it does not have. 402 is Deepgram's documented answer once the
 * credit is gone.
 */
export function connectFailure(message: string): string {
  const status = refusedStatus(message);
  if (status === '401' || status === '403') {
    return KEY_REJECTED_MESSAGE;
  }
  if (status === '402') {
    return 'The Deepgram account is out of credit.';
  }
  if (status === '400') {
    return 'Deepgram does not transcribe this language. Pick another one in the dictation setting.';
  }
  return `Dictation connection failed: ${message}`;
}

/**
 * What the user has said so far, as one string.
 *
 * An interim result replaces the last one; an endpointed result is kept and
 * the next utterance appends to it. The webview is therefore always handed the
 * whole transcript rather than a delta, which is what lets it hold the draft
 * that was already in the composer and simply follow it with this.
 */
export type Transcript = { committed: string };

export function applyTranscript(state: Transcript, text: string, final: boolean): string {
  const words = text.trim();
  if (!words) {
    return state.committed;
  }
  if (final) {
    state.committed = state.committed ? `${state.committed} ${words}` : words;
    return state.committed;
  }
  return state.committed ? `${state.committed} ${words}` : words;
}
