/**
 * The vocabulary hint the recogniser is opened with.
 *
 * Its own file because all of it is about one list - what may go in it, how
 * long it may get, and which characters it can carry. The Unicode work in
 * `asciiTerm` is the delicate part, and it is easier to read with nothing else
 * around it. Each term goes to Deepgram as a `keyterm` parameter of its own.
 * Deepgram caps the whole list at 500 tokens, and 1024 characters stays inside
 * that.
 */

/**
 * Words the recogniser is told to expect. Half of this vocabulary is
 * unpronounceable to a general model - "MCP", "subagent", "worktree" - and it
 * is most of what gets said to this panel, in whatever language the rest of
 * the sentence is in. The second half is the developer's everyday English,
 * which a speaker of another language says in the middle of their own.
 */
const KEYTERMS = [
  'VS Code',
  'IDE',
  'webview',
  'MCP',
  'subagent',
  'worktree',
  'grep',
  'regex',
  'localhost',
  'codebase',
  'TypeScript',
  'JSON',
  'OAuth',
  'webhook',
  'dotfiles',
  'CSS',
  'commit',
  'refactor',
  'code review',
  'pull request',
  'merge',
  'push',
  'branch',
  'deploy',
  'npm',
  'API',
  'SDK',
  'GitHub',
  'reload',
  'debug',
  'build',
  'release',
];

/** The list has a budget; past it the terms are dropped rather than cut. */
const KEYTERM_BUDGET = 1024;

/**
 * The keyterms, deduped and capped: `extra` first, then the house vocabulary,
 * so the budget cuts the built-in list before it reaches anything the caller
 * put in.
 *
 * The vocabulary goes with EVERY language. It used to be left out of any
 * single language but English, on the reasoning that English terms would
 * pull a Russian stream the wrong way - and that left exactly the words a
 * Russian speaker says in English with nothing to land on. Measured
 * 2026-11-01 with `scripts/probe-deepgram-mixed.mjs` (its header has the
 * table): with the vocabulary a `language=ru` stream keeps the listed English
 * words it used to drop, while the Russian around them and a wholly Russian
 * sentence come back as before. Deepgram's `multi` mode turned that Russian
 * into other languages ("Проверь" -> "Por adir"), so the setting stays the
 * speaker's own language and this is the lever. It helps the words IN the
 * list, which is what `keytermsFor`'s user words are for; measured on Russian
 * only, the one other language Windows' speech voices here can say.
 *
 * A term with a comma in it reads as two to Deepgram, which says not to
 * separate terms with commas, so commas become spaces: the list is a hint, and
 * a mangled hint is worth less than a shorter list.
 */
export function keyterms(extra: readonly string[] = []): string[] {
  const seen = new Set<string>();
  const kept: string[] = [];
  let width = 0;
  for (const raw of [...extra, ...KEYTERMS]) {
    const term = asciiTerm(raw);
    if (!term || seen.has(term)) {
      continue;
    }
    const cost = term.length + (kept.length > 0 ? 1 : 0);
    if (width + cost > KEYTERM_BUDGET) {
      break;
    }
    seen.add(term);
    kept.push(term);
    width += cost;
  }
  return kept;
}

/** Where a stream's keyterms come from, as the panel reads them. */
export type KeytermSources = {
  /** `claudeCodeCompanion.dictationKeyterms`, as settings.json holds it - checked here. */
  configured?: unknown;
  /** The open folder's name: the word most likely to be said and least likely to be recognised. */
  project?: string;
};

/**
 * Every keyterm a stream opens with, in the one order: the user's own words,
 * then the project's name, then the house vocabulary.
 *
 * The setting is taken as `unknown` because VS Code does not hold a
 * hand-edited settings.json to its schema, and a number in the list would
 * otherwise reach `asciiTerm`.
 */
export function keytermsFor({ configured, project }: KeytermSources): string[] {
  const own = Array.isArray(configured)
    ? configured.filter((term): term is string => typeof term === 'string')
    : [];
  return keyterms(project ? [...own, project] : own);
}

/**
 * One term in ASCII - or nothing.
 *
 * The ASCII rule is kept from when the list travelled in an HTTP header; it
 * goes as query parameters now, and whether Deepgram takes a term in another
 * alphabet is not measured, so it stays until it is. Accents come off their
 * Latin letters, because a name spoken with one is still that word. A term
 * that still cannot be written in ASCII is dropped whole rather than reduced
 * to the gaps between its letters.
 */
function asciiTerm(raw: string): string {
  const latin = raw
    .normalize('NFD')
    // Only a mark sitting on a Latin letter comes off. Applied to everything,
    // the same pass turns Cyrillic "й" into "и" and "ё" into "е" - a different
    // word, handed to the decoder as a hint.
    .replace(/(\p{Script=Latin})\p{Diacritic}+/gu, '$1')
    .normalize('NFC');
  if (/[^\p{ASCII}]/u.test(latin)) {
    return '';
  }
  return latin
    .replace(/,/g, ' ')
    // A tab is whitespace, so it becomes the gap it was rather than being
    // deleted - deleting it welds the words either side into one.
    .replace(/\s+/g, ' ')
    .trim();
}
