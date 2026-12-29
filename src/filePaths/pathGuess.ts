/**
 * Deciding whether a word in running prose names a file. Its own file because
 * it is the only half that guesses: everything in `dropFormats` is reading a
 * format that told it what it was carrying, and the vocabularies below are
 * long, hand-tuned, and read as a unit with the function that consults them.
 */

import { isDriveLetter, toPosix } from './normalise';

/**
 * Extensions common enough across arbitrary projects that a bare filename -
 * no directory, no separator - is still worth opening. Deliberately excludes
 * anything that doubles as a everyday word or a TLD-shaped ending: no `.io`,
 * no `.dev`, no `.app` - those are what make `example.com` and `foo.bar`
 * false positives in the first place, and the separator-bearing branch below
 * already covers a real path carrying one of them as a directory.
 */
const KNOWN_EXTENSIONS = new Set([
  'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'mts', 'cts',
  'json', 'jsonc', 'yml', 'yaml', 'toml', 'xml', 'ini', 'cfg', 'conf', 'env',
  'css', 'scss', 'less', 'html', 'htm', 'vue', 'svelte',
  'md', 'mdx', 'txt', 'csv', 'log',
  'py', 'go', 'rs', 'java', 'kt', 'kts', 'rb', 'php',
  'c', 'h', 'cc', 'cpp', 'hpp', 'cs', 'swift', 'm', 'mm',
  'sql', 'sh', 'bash', 'zsh', 'ps1', 'psm1',
  'graphql', 'gql', 'proto', 'lock',
]);

/**
 * `KNOWN_EXTENSIONS` minus `js`, for a bare filename with no directory in
 * front of it. `Name.js` is a naming convention an entire ecosystem uses for
 * the thing itself, not a file about it - Node.js, Vue.js, Next.js, Ember.js,
 * Express.js, Three.js, Chart.js, D3.js - so a bare match on `.js` is wrong
 * closer to as often as it is right. A real path carrying one - `src/app.js`
 * - has a `/` in front of it and never reaches this set: the separator
 * already disambiguates it, which is why the exclusion is only here.
 */
const BARE_EXTENSIONS = new Set([...KNOWN_EXTENSIONS].filter((ext) => ext !== 'js'));

/**
 * Filenames worth opening with no extension and no directory at all - the
 * ones a sentence names bare often enough that requiring a `/` would miss
 * most real mentions of them.
 */
const KNOWN_BARE_NAMES = new Set([
  'dockerfile', 'makefile', 'readme', 'license', 'changelog',
  'gemfile', 'rakefile', 'procfile',
]);

/**
 * The `file_path:line_number` (or `:line:column`) convention this project's
 * own CLAUDE.md asks for. Read off from the end rather than matched whole,
 * so a Windows path's own `C:` does not get mistaken for the suffix.
 */
const LINE_SUFFIX = /:(\d+)(?::(\d+))?$/;

/**
 * The either/or pairs English prose sets in code font without meaning a path:
 * `` `read/write` ``, `` `on/off` ``. Every one of these also has a second
 * property no directory name does - both halves are a closed pair of
 * opposites, not a hierarchy - but that is not machine-checkable, so this is
 * the enumerable list rather than a rule. It catches the common ones and
 * knowingly misses the rest; a real two-segment path that happens to share
 * the shape - `src/components` - is unaffected because neither of its
 * segments is in the set.
 */
const SLASH_IDIOMS = new Set([
  'read', 'write', 'input', 'output', 'on', 'off', 'true', 'false',
  'yes', 'no', 'and', 'or', 'he', 'she', 'his', 'her', 'him', 'us', 'them',
]);

/**
 * Punctuation a sentence leaves stuck to a word: a wrapping pair a
 * parenthetical left behind, a trailing full stop or comma. Split into a
 * leading and a trailing half - rather than the one alternation
 * `looksLikePath` used before `splitPathToken` needed the two separately -
 * so a caller that trims a token before calling `looksLikePath` on what is
 * left can never disagree with `looksLikePath` about where the real content
 * starts and ends.
 */
const LEADING_WRAP = /^[([{"']+/;
const TRAILING_WRAP = /[)\]}"'.,;:]+$/;

/**
 * Whether `text` names one file, as best a string can say without touching
 * disk - and if it does, the path and line to open it at.
 *
 * High precision over high recall, on purpose: a link that opens nothing, or
 * opens the wrong thing, is worse than a path left as plain text. That is
 * also why this takes a single token rather than a sentence - `splitPathToken`
 * is what turns a run of prose into candidate tokens; this function decides
 * whether one of them is a path. Today's callers hand it the content of an
 * inline code span or a `splitPathToken`-trimmed prose token, so `foo.bar` is
 * the operative false positive to guard: nothing here relies on Markdown
 * having already ruled it out.
 */
export function looksLikePath(text: string): { path: string; line?: number } | undefined {
  let candidate = text.trim();
  candidate = candidate.replace(LEADING_WRAP, '').replace(TRAILING_WRAP, '');
  if (candidate === '' || /\s/.test(candidate)) {
    return undefined;
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidate)) {
    return undefined; // A URL - a link, not a file, and handled as one already.
  }
  if (candidate.includes('*') || candidate.includes('?')) {
    return undefined; // A glob names a set of files, not the one to open.
  }

  let line: number | undefined;
  const suffix = LINE_SUFFIX.exec(candidate);
  // The regex only matches a colon immediately followed by digits and then
  // the end of the string - which a drive letter's colon never is, since a
  // Windows path always has a `\` or `/` right after it, not a digit.
  if (suffix) {
    line = Number(suffix[1]);
    candidate = candidate.slice(0, suffix.index);
  }
  if (candidate === '') {
    return undefined;
  }

  const normalised = toPosix(candidate);
  const segments = normalised.split('/').filter((segment) => segment.length > 0);
  if (segments.length === 0) {
    return undefined; // Just slashes, or just a drive letter - no file named.
  }

  const hasSeparator = normalised.includes('/');
  if (hasSeparator) {
    // A Windows drive on its own is a volume, not a file.
    if (segments.length === 1 && isDriveLetter(segments[0])) {
      return undefined;
    }
    if (
      segments.length === 2 &&
      segments.every((segment) => SLASH_IDIOMS.has(segment.toLowerCase()))
    ) {
      return undefined;
    }
    return { path: candidate, line };
  }

  if (/^\d+(\.\d+)+$/.test(candidate)) {
    return undefined; // A version number or an IP address, not a path.
  }
  if (KNOWN_BARE_NAMES.has(candidate.toLowerCase())) {
    return { path: candidate, line };
  }
  if (candidate.startsWith('.') && !candidate.slice(1).includes('.')) {
    return { path: candidate, line }; // A dotfile: .gitignore, .env.
  }
  const dot = candidate.lastIndexOf('.');
  if (dot > 0) {
    const ext = candidate.slice(dot + 1).toLowerCase();
    if (BARE_EXTENSIONS.has(ext)) {
      return { path: candidate, line };
    }
  }
  return undefined;
}

/**
 * Where a path guess starts and ends inside a whitespace-delimited token cut
 * from running prose, with the wrapping punctuation `looksLikePath` already
 * knows how to ignore split off on either side.
 *
 * A caller splitting a sentence into candidate runs needs this: `foo.ts",`
 * has to become the punctuation `"`, the content `foo.ts`, and the
 * punctuation `",` around it, so only `foo.ts` is offered to `looksLikePath`
 * and only `foo.ts` becomes clickable - the quote and comma stay ordinary
 * text either way, and one caller cannot reach through `looksLikePath`'s own
 * trimming to find out where it landed.
 */
export function splitPathToken(token: string): { lead: string; core: string; trail: string } {
  const leadMatch = LEADING_WRAP.exec(token);
  const lead = leadMatch ? leadMatch[0] : '';
  const rest = token.slice(lead.length);
  const trailMatch = TRAILING_WRAP.exec(rest);
  const trail = trailMatch ? trailMatch[0] : '';
  const core = trail ? rest.slice(0, rest.length - trail.length) : rest;
  return { lead, core, trail };
}
