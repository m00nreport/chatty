/**
 * Which language the stream is opened in, and the set of codes it may be.
 *
 * Its own file because the answer comes from the editor's settings rather than
 * from anything to do with audio, and because the list below is a measurement:
 * it is what the endpoint was seen to accept, not what it might.
 */

/**
 * The languages offered by name: every one Deepgram lists for `nova-3`, plus
 * `multi`, its own mode for speech that switches between them.
 *
 * **Asked of the endpoint, not only read off its page.** On 2026-12-28
 * `scripts/probe-deepgram-languages.mjs` opened a stream for each with the
 * query dictation sends, and `zz`, `xx`, `qqq` and `klingon` were refused with
 * a 400. A stream that opens is not a promise of how well the language is
 * heard.
 *
 * Regions are left out, `pt-BR` or `en-GB`: a typed code takes those
 * (`customLanguage`). Chinese is the exception, where they are different
 * scripts and, in Hong Kong's case, a different language.
 */
export const LANGUAGES = [
  'multi',
  'ab', 'ady', 'af', 'ak', 'am', 'ar', 'as', 'az', 'be', 'bg', 'bn', 'brx',
  'bs', 'ca', 'ckb', 'cs', 'cy', 'da', 'dav', 'de', 'dv', 'el', 'en', 'es',
  'et', 'eu', 'fa', 'fi', 'fr', 'fy', 'gl', 'gu', 'ha', 'he', 'hi', 'hr',
  'hu', 'hy', 'id', 'is', 'it', 'ja', 'ka', 'kab', 'kbd', 'kk', 'kln', 'kmr',
  'kn', 'ko', 'kok', 'ks', 'ky', 'lg', 'lt', 'luo', 'lv', 'mhr', 'mk', 'ml',
  'mn', 'mr', 'ms', 'ne', 'nl', 'no', 'nr', 'or', 'pa', 'pl', 'ps', 'pt',
  'ro', 'ru', 'rw', 'sat', 'sd', 'si', 'sk', 'sl', 'sq', 'sr', 'sv', 'sw',
  'ta', 'te', 'th', 'tl', 'tn', 'tr', 'ug', 'uk', 'ur', 'uz', 've', 'vi',
  'yo', 'zh', 'zh-HK', 'zh-TW', 'zu',
] as const;

/** Everything the choice is made from, in the order it is consulted. */
export type LanguageChoice = {
  /** `claudeCodeCompanion.dictationLanguage`: a code, `auto`, or `custom`. */
  configured?: string;
  /** `claudeCodeCompanion.dictationLanguageCode`, read only when `custom`. */
  custom?: string;
  /** VS Code's `accessibility.voice.speechLanguage`. */
  editorSpeech?: string;
  /** The language VS Code itself is displayed in. */
  editorLanguage?: string;
};

/**
 * Which language to listen in.
 *
 * `auto` is not detection - nothing here listens to a sample and guesses. It
 * follows what the editor already knows: VS Code's own
 * `accessibility.voice.speechLanguage`, and then the language VS Code itself is
 * displayed in. A locale keeps only its language half, because that is what the list
 * holds, and anything unrecognised lands on English rather than on a socket
 * that will be closed.
 *
 * `custom` is the one door out of the list, for a region or for a code
 * Deepgram takes before this list knows it. An empty or malformed box is not a
 * choice, so it falls through to what `auto` would have done rather than to a
 * socket opened on `""`.
 */
export function resolveLanguage(choice: LanguageChoice): string {
  const chosen = choice.configured?.trim().toLowerCase() ?? '';
  if (chosen === 'custom') {
    const typed = customLanguage(choice.custom);
    if (typed) {
      return typed;
    }
  }
  const follows = chosen === '' || chosen === 'auto' || chosen === 'custom';
  const candidates = follows ? [choice.editorSpeech, choice.editorLanguage] : [chosen];
  for (const candidate of candidates) {
    const code = normaliseLanguage(candidate);
    if (code) {
      return code;
    }
  }
  return 'en';
}

/**
 * The language setting as the menu shows it: `auto`, `custom` or one of the
 * list. Anything else is shown as what `resolveLanguage` makes of it, so the
 * menu never names a language that is not the one listened in.
 */
export function configuredLanguage(configured: string): string {
  const chosen = configured.trim().toLowerCase();
  if (chosen === '' || chosen === 'auto') {
    return 'auto';
  }
  return chosen === 'custom' ? chosen : resolveLanguage({ configured: chosen });
}

/**
 * A code the user typed, kept as typed rather than looked up.
 *
 * Only the shape is checked here: two or three letters, optionally a region.
 * Deepgram refuses a code it does not have, and `connectFailure` says so. The
 * region is upper-cased into the conventional `pt-BR` form purely so the
 * setting reads like every other language tag.
 */
export function customLanguage(value: string | undefined): string | undefined {
  const match = /^([A-Za-z]{2,3})(?:-([A-Za-z]{2,4}))?$/.exec(value?.trim() ?? '');
  if (!match) {
    return undefined;
  }
  const base = match[1].toLowerCase();
  return match[2] ? `${base}-${match[2].toUpperCase()}` : base;
}

/** The same language under a code Deepgram does not take. */
const ALIASES: Readonly<Record<string, string>> = { nb: 'no', nn: 'no', fil: 'tl', iw: 'he' };

function normaliseLanguage(value: string | undefined): string | undefined {
  const name = value?.trim().toLowerCase();
  if (!name || name === 'auto') {
    return undefined;
  }
  const listed = (code: string) => LANGUAGES.find((known) => known.toLowerCase() === code);
  // `zh-Hant` is Traditional whatever follows it, and its base is Simplified.
  if (name.startsWith('zh-hant')) {
    return listed('zh-tw');
  }
  // `ru-RU`, `en-US`: the endpoint takes these, but a name picked off the list
  // means the language rather than the region, so the locale is reduced to one
  // of the list or dropped. A locale the user WANTS sent whole is what the
  // custom box is for.
  const base = name.split('-')[0];
  return listed(name) ?? listed(ALIASES[base] ?? base);
}
