import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import {
  LANGUAGES,
  applyTranscript,
  hasSignal,
  Dictation,
  PAUSE_MS,
  keyterms,
  keytermsFor,
  customLanguage,
  resolveLanguage,
  connectFailure,
  KEY_REJECTED_MESSAGE,
  deepgramHeaders,
  deepgramQuery,
} from '../src/dictation';
import { claimMicrophone } from '../src/dictation/microphone';
import { DICTATION_IDLE_MS } from '../src/types';

describe('the transcript as it is built', () => {
  it('replaces an interim result rather than appending it', () => {
    const state = { committed: '' };
    expect(applyTranscript(state, 'run the', false)).toBe('run the');
    expect(applyTranscript(state, 'run the tests', false)).toBe('run the tests');
    expect(state.committed).toBe('');
  });

  it('keeps a final one, and the next utterance follows it', () => {
    const state = { committed: '' };
    applyTranscript(state, 'run the tests', false);
    expect(applyTranscript(state, 'run the tests', true)).toBe('run the tests');
    expect(applyTranscript(state, 'then commit', false)).toBe('run the tests then commit');
    expect(applyTranscript(state, 'then commit', true)).toBe('run the tests then commit');
  });

  it('adds no space for words that are not there', () => {
    // An endpoint frame carries no text of its own, and a stray space in the
    // composer is the visible half of committing one.
    const state = { committed: 'already said' };
    expect(applyTranscript(state, '', true)).toBe('already said');
    expect(applyTranscript(state, '   ', true)).toBe('already said');
    expect(state.committed).toBe('already said');
  });

  it('trims the padding the recogniser leaves on', () => {
    const state = { committed: '' };
    expect(applyTranscript(state, '  hello  ', true)).toBe('hello');
  });

  it('starts from nothing without a leading space', () => {
    expect(applyTranscript({ committed: '' }, 'first words', false)).toBe('first words');
  });
});

describe('the keyterms a stream opens with', () => {
  it('carries the developer vocabulary, whatever the language', () => {
    // It used to go only with English, and a Russian speaker's English words
    // had nothing to land on - see `scripts/probe-deepgram-mixed.mjs`.
    const terms = keyterms();
    expect(terms).toContain('MCP');
    expect(terms).toContain('subagent');
    expect(terms).toContain('pull request');
  });

  it('puts the caller’s own words first, so the budget cuts the built-in list before them', () => {
    expect(keyterms(['m00nreport', 'Deepgram']).slice(0, 2)).toEqual(['m00nreport', 'Deepgram']);
  });

  it('never lets a term split itself in two', () => {
    // Deepgram reads a comma inside a term as two terms - one of them nonsense.
    expect(keyterms(['claude, code'])).toContain('claude code');
  });

  it('keeps the accent off a Latin letter, and the gap a tab was', () => {
    expect(keyterms(['naïve  spacing\ttest'])).toContain('naive spacing test');
    expect(keyterms(['Café'])).toContain('Cafe');
  });

  it('says each term once', () => {
    expect(keyterms(['MCP', 'MCP', 'MCP']).filter((term) => term === 'MCP')).toHaveLength(1);
  });

  it('drops a term it cannot write instead of mangling it', () => {
    // "й" decomposes to "и" plus a breve and "ё" to "е" plus a diaeresis, so
    // stripping marks everywhere would hand the decoder a different word.
    expect(keyterms(['мой-проект', 'ёлка'])).toEqual(keyterms());
    expect(keyterms(['ёлка', 'm00nreport'])).toEqual(keyterms(['m00nreport']));
  });

  it('stops at the budget instead of sending a truncated term', () => {
    const terms = keyterms(Array.from({ length: 400 }, (_, index) => `term${index}`));
    expect(terms.join(',').length).toBeLessThanOrEqual(1024);
    // Whatever survived is whole: nothing was cut mid-word.
    for (const term of terms) {
      expect(term).toMatch(/^[\x20-\x7E]+$/);
      expect(term.trim()).toBe(term);
    }
  });

  it('drops empties', () => {
    expect(keyterms(['', '   '])).toEqual(keyterms());
  });
});

describe('where a stream’s keyterms come from', () => {
  it('takes the user’s words, then the project’s name, then the built-in list', () => {
    expect(keytermsFor({ configured: ['Deepgram'], project: 'm00nreport' }).slice(0, 3)).toEqual([
      'Deepgram',
      'm00nreport',
      'VS Code',
    ]);
  });

  it('reads a hand-edited setting that is not a list of words as nothing', () => {
    // VS Code does not hold settings.json to its schema.
    expect(keytermsFor({ configured: 'Deepgram' })).toEqual(keyterms());
    expect(keytermsFor({ configured: ['Deepgram', 42, null] }).slice(0, 2)).toEqual(['Deepgram', 'VS Code']);
    expect(keytermsFor({})).toEqual(keyterms());
  });
});

describe('which language it listens in', () => {
  it('takes the one that was chosen', () => {
    expect(resolveLanguage({ configured: 'ru' })).toBe('ru');
    expect(resolveLanguage({ configured: 'multi' })).toBe('multi');
    expect(resolveLanguage({ configured: '  RU  ' })).toBe('ru');
  });

  it('follows the editor when nothing was chosen', () => {
    // The accessibility setting first, and then the language VS Code itself is
    // in.
    expect(resolveLanguage({ configured: 'auto', editorSpeech: 'ru-RU', editorLanguage: 'en' })).toBe('ru');
    expect(resolveLanguage({ configured: 'auto', editorLanguage: 'uk' })).toBe('uk');
    expect(resolveLanguage({ editorLanguage: 'ja' })).toBe('ja');
  });

  it('does not let the editor overrule a choice that was made', () => {
    expect(resolveLanguage({ configured: 'ru', editorSpeech: 'en-US', editorLanguage: 'en' })).toBe('ru');
  });

  it('keeps only the language half of a locale', () => {
    expect(resolveLanguage({ configured: 'en-GB' })).toBe('en');
    expect(resolveLanguage({ configured: 'pt-BR' })).toBe('pt');
  });

  it('lands on English rather than on a socket that will be closed', () => {
    // Deepgram refuses a language it does not have, so an unknown one falls
    // back to English here.
    expect(resolveLanguage({ configured: 'klingon' })).toBe('en');
    expect(resolveLanguage({ configured: 'auto', editorSpeech: 'klingon', editorLanguage: 'zz' })).toBe('en');
    expect(resolveLanguage({ configured: 'auto' })).toBe('en');
    expect(resolveLanguage({ configured: '' })).toBe('en');
    expect(resolveLanguage({})).toBe('en');
  });

  it('offers every language the endpoint was measured to take', () => {
    expect(LANGUAGES).toContain('ru');
    expect(LANGUAGES).toContain('uk');
    expect(LANGUAGES).toContain('multi');
    expect(new Set(LANGUAGES).size).toBe(LANGUAGES.length);
    for (const code of LANGUAGES) {
      expect(resolveLanguage({ configured: code })).toBe(code);
    }
  });

  it('knows a language by the other codes VS Code and its speech setting use', () => {
    const auto = (editorSpeech: string) => resolveLanguage({ configured: 'auto', editorSpeech });
    expect(auto('zh-CN')).toBe('zh');
    expect(auto('zh-tw')).toBe('zh-TW');
    expect(auto('zh-Hant-HK')).toBe('zh-TW');
    expect(auto('zh-HK')).toBe('zh-HK');
    expect(auto('nb-NO')).toBe('no');
    expect(auto('fil-PH')).toBe('tl');
    expect(auto('hu-HU')).toBe('hu');
  });
});

describe('a language code the list does not name', () => {
  it('sends what was typed, not the nearest thing on the list', () => {
    expect(resolveLanguage({ configured: 'custom', custom: 'xh' })).toBe('xh');
    expect(resolveLanguage({ configured: 'custom', custom: '  XH  ' })).toBe('xh');
    expect(resolveLanguage({ configured: 'custom', custom: 'xh', editorLanguage: 'de' })).toBe('xh');
  });

  it('keeps a region the list would have thrown away', () => {
    // The list reduces `pt-BR` to `pt`, because a name picked off it means the
    // language. A code typed by hand means exactly what it says.
    expect(resolveLanguage({ configured: 'custom', custom: 'pt-br' })).toBe('pt-BR');
    expect(resolveLanguage({ configured: 'custom', custom: 'zh-TW' })).toBe('zh-TW');
    expect(customLanguage('PT-br')).toBe('pt-BR');
  });

  it('is ignored unless the list says to read it', () => {
    expect(resolveLanguage({ configured: 'ru', custom: 'sr' })).toBe('ru');
    expect(resolveLanguage({ configured: 'auto', custom: 'sr', editorLanguage: 'de' })).toBe('de');
  });

  it('falls back to the editor when the box is empty or malformed', () => {
    // Not a socket opened on "": an empty box is nothing chosen, so it does
    // what `auto` does.
    expect(resolveLanguage({ configured: 'custom', custom: '', editorLanguage: 'de' })).toBe('de');
    expect(resolveLanguage({ configured: 'custom', editorLanguage: 'de' })).toBe('de');
    expect(resolveLanguage({ configured: 'custom', custom: 'klingon', editorLanguage: 'de' })).toBe('de');
    expect(resolveLanguage({ configured: 'custom', custom: 'sr', editorLanguage: 'de' })).toBe('sr');
  });

  it('takes only what the endpoint would take the shape of', () => {
    // Whether the code is a language is Deepgram's to say: it refuses `zz`, and
    // the microphone passes that on. The box only stops what is no code at all.
    expect(customLanguage('en')).toBe('en');
    expect(customLanguage('fil')).toBe('fil');
    expect(customLanguage('pt-BR')).toBe('pt-BR');
    expect(customLanguage('klingon')).toBeUndefined();
    expect(customLanguage('e')).toBeUndefined();
    expect(customLanguage('en_US')).toBeUndefined();
    expect(customLanguage('')).toBeUndefined();
    expect(customLanguage(undefined)).toBeUndefined();
  });
});

describe('the dropdown the setting draws', () => {
  // `contributes.configuration` is a LIST of blocks here, not one object -
  // this extension contributes two, and the microphone lives in the first.
  const setting = (name: string) =>
    JSON.parse(readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'))
      .contributes.configuration.map(
        (block: { properties: Record<string, Record<string, unknown>> }) =>
          block.properties[`claudeCodeCompanion.${name}`]
      )
      .find(Boolean);

  it('offers every code the panel knows, and nothing it does not', () => {
    // The enum is a second copy of LANGUAGES, and a copy is a thing that
    // drifts: a code added to one and not to the other is either a dropdown
    // entry that quietly resolves to English, or a language the panel takes
    // and nobody can pick.
    const offered: string[] = setting('dictationLanguage').enum;
    expect(offered.slice(0, 3)).toEqual(['auto', 'multi', 'custom']);
    expect(offered.filter((code) => code !== 'auto' && code !== 'custom').sort()).toEqual([...LANGUAGES].sort());
  });

  it('names each of them, so a bare code is not the only thing on offer', () => {
    // `uk` on its own reads as United Kingdom, which is how this was reported.
    const { enum: offered, enumItemLabels, enumDescriptions } = setting('dictationLanguage');
    expect(enumItemLabels).toHaveLength(offered.length);
    expect(enumDescriptions).toHaveLength(offered.length);
    expect(enumItemLabels[offered.indexOf('uk')]).toBe('Ukrainian (uk)');
    expect(enumDescriptions[offered.indexOf('uk')]).toBe('Українська');
    for (const label of enumItemLabels as string[]) {
      expect(label.trim()).toBe(label);
      expect(label.length).toBeGreaterThan(0);
    }
  });

  it('takes in the typed box exactly what the panel would send', () => {
    const { pattern, default: empty } = setting('dictationLanguageCode');
    expect(empty).toBe('');
    const allowed = new RegExp(pattern);
    for (const code of ['', 'sr', 'fil', 'pt-BR', 'zh-tw']) {
      expect(allowed.test(code)).toBe(true);
      expect(code === '' || customLanguage(code)).toBeTruthy();
    }
    for (const code of ['klingon', 'e', 'en_US']) {
      expect(allowed.test(code)).toBe(false);
      expect(customLanguage(code)).toBeUndefined();
    }
  });
});

/**
 * Deepgram's live endpoint, since 2026-10-13. Every value below was run
 * against it with `scripts/probe-deepgram.mjs` the same day: these settings
 * gave words about a second behind the voice, a final per pause, and the
 * last words 50-170ms after CloseStream.
 */
describe('the stream the audio goes to', () => {
  it('describes the format the recorder actually produces', () => {
    const query = new URLSearchParams(deepgramQuery('en', []));
    expect(query.get('encoding')).toBe('linear16');
    expect(query.get('sample_rate')).toBe('16000');
    expect(query.get('channels')).toBe('1');
  });

  it('asks for words as they are heard, and punctuated', () => {
    const query = new URLSearchParams(deepgramQuery('en', []));
    expect(query.get('model')).toBe('nova-3');
    expect(query.get('interim_results')).toBe('true');
    expect(query.get('smart_format')).toBe('true');
    expect(query.get('endpointing')).toBe('300');
    expect(query.get('utterance_end_ms')).toBe('1000');
  });

  it('asks in the language it is given', () => {
    expect(new URLSearchParams(deepgramQuery('ru', [])).get('language')).toBe('ru');
  });

  // Repeated, one term each - Deepgram's own rule, and each one costs, so an
  // empty list sends none rather than an empty one.
  it('carries each keyterm as a parameter of its own', () => {
    expect(new URLSearchParams(deepgramQuery('en', ['MCP', 'VS Code'])).getAll('keyterm')).toEqual([
      'MCP',
      'VS Code',
    ]);
    expect(new URLSearchParams(deepgramQuery('en', [])).has('keyterm')).toBe(false);
  });
});

describe('a connection Deepgram refused', () => {
  // One sentence the panel can recognise, because it answers it by forgetting
  // the key so the next press asks for another.
  it('says the key was not accepted, in the one sentence the panel acts on', () => {
    expect(connectFailure('Unexpected server response: 401')).toBe(KEY_REJECTED_MESSAGE);
    expect(connectFailure('Unexpected server response: 403')).toBe(KEY_REJECTED_MESSAGE);
  });

  it('says the account is out of credit', () => {
    expect(connectFailure('Unexpected server response: 402')).toMatch(/credit/i);
  });

  // Measured: Deepgram refuses a code it does not have with 400.
  it('says the language is not one Deepgram has', () => {
    expect(connectFailure('Unexpected server response: 400')).toMatch(/language/i);
  });

  it('passes anything else through as it came', () => {
    expect(connectFailure('getaddrinfo ENOTFOUND')).toBe('Dictation connection failed: getaddrinfo ENOTFOUND');
  });
});

describe('silence', () => {
  it('is every sample being zero, not merely a quiet one', () => {
    expect(hasSignal(Buffer.alloc(64))).toBe(false);
    const quiet = Buffer.alloc(64);
    quiet[41] = 1;
    expect(hasSignal(quiet)).toBe(true);
  });

  it('holds an empty or odd-length buffer without reading past it', () => {
    expect(hasSignal(Buffer.alloc(0))).toBe(false);
    expect(hasSignal(Buffer.from([0]))).toBe(false);
    expect(hasSignal(Buffer.from([0, 0, 7]))).toBe(false);
  });
});

describe('the headers the socket opens with', () => {
  // A guard rather than a description: the socket says whose key it is, and
  // must never carry a header that passes for some other client.
  it('carries the key and nothing else', () => {
    expect(deepgramHeaders('dg-key')).toEqual({ Authorization: 'Token dg-key' });
  });
});

/**
 * A `Dictation` that says everything that happens to it, in order.
 *
 * One helper for every block below: the copies it replaced had drifted - two
 * of them lacked `onPause`, which `DictationEvents` requires, and nothing
 * noticed because this suite is not type-checked.
 */
function recorded(options?: ConstructorParameters<typeof Dictation>[1]) {
  const said: string[] = [];
  const dictation: Dictation = new Dictation(
    {
      onText: (text) => said.push(`text:${text}`),
      onError: () => said.push('error'),
      onSettling: () => said.push(`settling:${dictation.settling}`),
      onFinal: (epoch, text) => said.push(`final:${epoch}:${text}`),
      onPause: () => said.push('pause'),
      onEnd: () => said.push('end'),
    },
    options
  );
  return { said, dictation };
}

/** A recorder that counts its stops and keeps the sinks it was pointed at. */
const fakeRecorder = () => {
  const recorder = {
    stopped: 0,
    sink: undefined as ((chunk: Buffer) => void) | undefined,
    failed: undefined as ((message: string) => void) | undefined,
    stop: () => {
      recorder.stopped += 1;
    },
    retarget: (onChunk: (chunk: Buffer) => void, onError: (message: string) => void) => {
      recorder.sink = onChunk;
      recorder.failed = onError;
    },
  };
  return recorder;
};

/** Deepgram's `Results` frame, interim unless said otherwise - the shape the probe printed. */
const frame = (transcript: string, isFinal = false) =>
  JSON.stringify({
    type: 'Results',
    is_final: isFinal,
    speech_final: isFinal,
    channel: { alternatives: [{ transcript }] },
  });

/** Just the kinds of event, for the tests that are about order. */
const kinds = (said: string[]) => said.map((event) => event.split(':')[0]);

describe('the window between the microphone stopping and the last words arriving', () => {
  /**
   * The last words come 50-170ms after CloseStream (measured 2026-10-13). For as
   * long as the panel had no state of its own for that window it stayed `listening`, which is indistinguishable
   * from a live microphone.
   *
   * Driven without a socket on purpose - `stop()` on a dictation that was
   * never started takes the no-socket path straight to the end, which is
   * enough to pin the ORDER and the guards. What the endpoint actually sends
   * in those milliseconds is the probe's question, not a unit test's.
   */
  it('is announced before the end', async () => {
    const { said, dictation } = recorded();
    await dictation.stop();
    expect(kinds(said)).toEqual(['settling', 'final', 'end']);
  });

  it('reads as settling for exactly as long as it is announced to be', async () => {
    const { said, dictation } = recorded();
    expect(dictation.settling).toBe(false);
    await dictation.stop();
    expect(said[0]).toBe('settling:true');
    // And over once the stream has finished, or the button would stay in a
    // state that says words are still coming.
    expect(dictation.settling).toBe(false);
  });

  it('is announced once however many times the stop arrives', async () => {
    // Escape during the wait stops the dictation a second time - the button is
    // one of four callers of `stop()` and the only one that can be the caller
    // twice.
    const { said, dictation } = recorded();
    await dictation.stop();
    await dictation.stop();
    expect(kinds(said)).toEqual(['settling', 'final', 'end']);
  });
});

describe('a run of words that will send nothing more', () => {
  /**
   * The signal a held Send waits for. With the microphone left ON through
   * Send - which is how the owner uses it - a quiet last word does not arrive
   * by waiting, and the only control message known to release it is
   * CloseStream. So a Send finishes the stream, and `onFinal` says
   * when that stream's words are complete - once, after the last `onText`,
   * stamped with the run it closes.
   */
  it('is stamped with the run it closes, not with zero', async () => {
    const { said, dictation } = recorded({ epoch: 3 });
    await dictation.stop();
    expect(said).toContain('final:3:');
  });

  it('is said once however many ways the stream ends', async () => {
    const { said, dictation } = recorded();
    await Promise.all([dictation.stop(), dictation.stop()]);
    expect(kinds(said).filter((kind) => kind === 'final')).toHaveLength(1);
  });

  it("carries the run's words, so nothing depends on what got drawn", async () => {
    // The composer used to read them off its draft in the render the final
    // arrived in, and React 18 had put the last `dictationText` into that same
    // render - so the Send went out a word short (`scripts/probe-held-send.mjs`).
    const { said, dictation } = recorded();
    dictation.receive(frame('hello'));
    dictation.receive(frame('hello world'));
    await dictation.stop();
    expect(said).toContain('final:0:hello world');
  });

  it('carries a final segment and the interim heard after it', async () => {
    const { said, dictation } = recorded();
    dictation.receive(frame('run the tests.', true));
    dictation.receive(frame('and then'));
    await dictation.stop();
    expect(said).toContain('final:0:run the tests. and then');
  });

  it('carries nothing when the run said nothing', async () => {
    const { said, dictation } = recorded({ epoch: 2 });
    await dictation.stop();
    expect(said).toContain('final:2:');
  });
});

describe('a pause in speech finishes the run', () => {
  /**
   * The last word of a sentence stayed off screen for as long as the speaker
   * stayed silent: a speech endpoint can hold a QUIET last word back until the
   * stream is closed. A real speaker's last word is the quiet one, because intonation falls.
   * CloseStream is the one thing that always releases it, so when the endpoint
   * has said words and then nothing for `PAUSE_MS`, the stream asks to be
   * finished - and the panel hands the microphone on exactly as it does for a
   * Send.
   */
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('asks to be finished once the endpoint has gone quiet after words', () => {
    const { said, dictation } = recorded();
    dictation.receive(frame('нужно как-то'));
    vi.advanceTimersByTime(PAUSE_MS - 1);
    expect(said).not.toContain('pause');
    vi.advanceTimersByTime(1);
    expect(said.filter((event) => event === 'pause')).toEqual(['pause']);
  });

  it('starts the wait again with every word that arrives', () => {
    const { said, dictation } = recorded();
    dictation.receive(frame('нужно'));
    vi.advanceTimersByTime(PAUSE_MS - 100);
    dictation.receive(frame('нужно как-то'));
    vi.advanceTimersByTime(PAUSE_MS - 100);
    expect(said).not.toContain('pause');
  });

  it('asks nothing of a stream that has heard no words', () => {
    // A microphone left on in a silent room would otherwise be handed from
    // stream to stream every second for nothing.
    const { said } = recorded();
    vi.advanceTimersByTime(PAUSE_MS * 5);
    expect(said).not.toContain('pause');
  });

  it('asks once, not on every pause after', () => {
    const { said, dictation } = recorded();
    dictation.receive(frame('нужно как-то'));
    vi.advanceTimersByTime(PAUSE_MS * 5);
    expect(said.filter((event) => event === 'pause')).toEqual(['pause']);
  });

  it('asks nothing once it is already being finished', async () => {
    const { said, dictation } = recorded();
    dictation.receive(frame('нужно как-то'));
    await dictation.stop();
    vi.advanceTimersByTime(PAUSE_MS * 2);
    expect(said).not.toContain('pause');
  });
});

describe('what a stream hands to the one taking over', () => {
  /**
   * A Send, a pause and an edit each start a new stream. What belongs to the
   * microphone rather than to one stream travels with the hand-over: the next
   * run, the two-minute ceiling, the recorder itself and the sign-in.
   */
  it('is the next run', () => {
    expect(recorded({ epoch: 4 }).dictation.handOver().epoch).toBe(5);
  });

  it('keeps the ceiling it was given rather than starting two minutes of its own', () => {
    // Each new stream starting its own two minutes would be no ceiling at all.
    const until = Date.now() + 5000;
    expect(recorded({ until }).dictation.handOver().until).toBe(until);
  });

  it('sets the ceiling when it is the first stream', () => {
    const before = Date.now();
    const own = recorded().dictation.handOver().until;
    expect(own).toBeGreaterThanOrEqual(before + 110000);
    expect(own).toBeLessThanOrEqual(Date.now() + 120000);
  });

  it('carries the key it was given', () => {
    // Read from VS Code's secret storage, which is a round trip, and a stream
    // opens at every pause.
    expect(recorded({ key: 'dg-key' }).dictation.handOver().key).toBe('dg-key');
  });

  it('takes the microphone with it, so the old stream cannot stop it', async () => {
    // Moved rather than stopped and restarted, which would reopen the device
    // at every pause and clip the words around it.
    const recorder = fakeRecorder();
    const { dictation } = recorded({ recorder });
    expect(dictation.handOver().recorder).toBe(recorder);
    await dictation.stop();
    expect(recorder.stopped).toBe(0);
  });

  it('feeds the stream that took it', () => {
    const recorder = fakeRecorder();
    recorded({ recorder });
    expect(recorder.sink).toBeTypeOf('function');
  });

  it('ends the stream that holds it when it dies, and says why once', async () => {
    // The device is opened on another thread, so "could not be opened" comes
    // after the button already says it is listening.
    const recorder = fakeRecorder();
    const { said, dictation } = recorded({ recorder });
    recorder.failed?.('The microphone could not be opened.');
    recorder.failed?.('The microphone could not be opened.');
    expect(dictation.live).toBe(false);
    expect(kinds(said)).toEqual(['error', 'final', 'end']);
  });

  it('is let go at once by a run that is thrown away, with nothing said for it', () => {
    const recorder = fakeRecorder();
    const { said, dictation } = recorded({ recorder });
    dictation.receive(frame('never mind'));
    said.length = 0;
    dictation.discard();
    dictation.discard();
    expect(recorder.stopped).toBe(1);
    // An empty final, so a Send waiting on the run is not left waiting.
    expect(said).toEqual(['final:0:', 'end']);
  });

  it('is stopped with the stream that holds it', async () => {
    const recorder = fakeRecorder();
    await recorded({ recorder }).dictation.stop();
    expect(recorder.stopped).toBe(1);
  });
});

// Why there is only one: `src/dictation/microphone.ts`.
describe('one microphone across the tabs of a window', () => {
  it('switches the other tab off, and frees the recorder before the new one opens', () => {
    const recorder = fakeRecorder();
    const { said, dictation } = recorded({ recorder });
    claimMicrophone(dictation);
    claimMicrophone(recorded().dictation);
    // Synchronously - the next stream opens its own in this same tick.
    expect(recorder.stopped).toBe(1);
    expect(said[0]).toBe('settling:true');
  });

  it('does not switch off the stream claiming it', () => {
    const { dictation } = recorded();
    claimMicrophone(dictation);
    claimMicrophone(dictation);
    expect(dictation.live).toBe(true);
  });

  it('lets go of a stream that has ended, so a closed tab is not kept alive', async () => {
    // Its events close over the panel; holding on would keep the whole tab.
    const { dictation } = recorded();
    claimMicrophone(dictation);
    await dictation.stop();
    const stop = vi.spyOn(dictation, 'stop');
    claimMicrophone(recorded().dictation);
    expect(stop).not.toHaveBeenCalled();
  });

  it('stays with the tab that took it when the one it was taken from ends late', async () => {
    // The tab switched off still waits out its last words, and its end
    // arrives after the other tab already holds the microphone.
    const first = recorded().dictation;
    const second = recorded().dictation;
    claimMicrophone(first);
    claimMicrophone(second);
    await first.stop();
    claimMicrophone(recorded().dictation);
    expect(second.live).toBe(false);
  });
});

describe('whether a stream is still worth announcing', () => {
  it('is live until it starts to stop', async () => {
    const { dictation } = recorded();
    expect(dictation.live).toBe(true);
    const stopping = dictation.stop();
    expect(dictation.live).toBe(false);
    await stopping;
  });
});

/**
 * What Deepgram sends back, as `scripts/probe-deepgram.mjs` printed it on
 * 2026-10-13: interim `Results` that grow while a segment is spoken, one with
 * `is_final` that closes the segment, `UtteranceEnd` after a second of quiet,
 * and empty transcripts in between that mean nothing.
 */
describe('what Deepgram sends back', () => {
  it('shows an interim segment as it grows', () => {
    const { said, dictation } = recorded();
    dictation.receive(frame('Run the'));
    dictation.receive(frame('Run the unit tests'));
    expect(said).toEqual(['text:Run the', 'text:Run the unit tests']);
  });

  it('keeps a final segment, and the next one follows it', () => {
    const { said, dictation } = recorded();
    dictation.receive(frame('Run the unit tests.', true));
    dictation.receive(frame('Then'));
    expect(said).toEqual(['text:Run the unit tests.', 'text:Run the unit tests. Then']);
  });

  it('commits what was last heard when the utterance ends without a final', () => {
    const { said, dictation } = recorded();
    dictation.receive(frame('Then commit'));
    dictation.receive(JSON.stringify({ type: 'UtteranceEnd', channel: [0, 1], last_word_end: 3.4 }));
    dictation.receive(frame('it'));
    expect(said[said.length - 1]).toBe('text:Then commit it');
  });

  it('ignores the empty transcripts between segments', () => {
    const { said, dictation } = recorded();
    dictation.receive(frame('Run it.', true));
    dictation.receive(frame(''));
    dictation.receive(frame('', true));
    expect(said).toEqual(['text:Run it.']);
  });

  it('reports an error frame as an error', () => {
    const { said, dictation } = recorded();
    dictation.receive(JSON.stringify({ type: 'Error', description: 'Bad audio.' }));
    expect(kinds(said)).toContain('error');
  });

  it('ignores the metadata it closes with', () => {
    const { said, dictation } = recorded();
    dictation.receive(JSON.stringify({ type: 'Metadata', request_id: 'x' }));
    expect(said).toEqual([]);
  });
});

/**
 * A microphone left on with nobody talking switches itself off.
 *
 * Asked for by the owner on 2026-10-13, once dictation began to cost by the
 * minute on his own Deepgram account: the two-minute ceiling caps what a
 * forgotten microphone can spend, and this ends it sooner. It counts WORDS,
 * not sound - a real microphone's room noise is never all zeros, so the
 * audio-silence rule above only ever catches a dead one.
 */
describe('a microphone nobody is talking into', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** A room: never silent, never words. Feeds the recorder every second. */
  async function roomFor(ms: number, recorder: ReturnType<typeof fakeRecorder>) {
    for (let elapsed = 0; elapsed < ms; elapsed += 1000) {
      recorder.sink?.(Buffer.from([1, 0, 0, 0]));
      await vi.advanceTimersByTimeAsync(1000);
    }
  }

  it('switches itself off when no words have come for a while', async () => {
    const recorder = fakeRecorder();
    const { said, dictation } = recorded({ recorder });
    dictation.receive(frame('hello'));
    await roomFor(DICTATION_IDLE_MS + 1000, recorder);
    expect(kinds(said)).toContain('end');
  });

  it('starts the wait again with every word', async () => {
    const recorder = fakeRecorder();
    const { said, dictation } = recorded({ recorder });
    dictation.receive(frame('hello'));
    await roomFor(DICTATION_IDLE_MS - 2000, recorder);
    dictation.receive(frame('hello again'));
    await roomFor(DICTATION_IDLE_MS - 2000, recorder);
    expect(kinds(said)).not.toContain('end');
  });

  it('is longer than a pause, so thinking mid-sentence is not switching off', () => {
    expect(DICTATION_IDLE_MS).toBeGreaterThan(PAUSE_MS * 10);
  });
});
