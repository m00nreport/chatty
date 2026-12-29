import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import c from 'highlight.js/lib/languages/c';
import cpp from 'highlight.js/lib/languages/cpp';
import csharp from 'highlight.js/lib/languages/csharp';
import css from 'highlight.js/lib/languages/css';
import diff from 'highlight.js/lib/languages/diff';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import go from 'highlight.js/lib/languages/go';
import ini from 'highlight.js/lib/languages/ini';
import java from 'highlight.js/lib/languages/java';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import kotlin from 'highlight.js/lib/languages/kotlin';
import markdown from 'highlight.js/lib/languages/markdown';
import php from 'highlight.js/lib/languages/php';
import powershell from 'highlight.js/lib/languages/powershell';
import python from 'highlight.js/lib/languages/python';
import ruby from 'highlight.js/lib/languages/ruby';
import rust from 'highlight.js/lib/languages/rust';
import sql from 'highlight.js/lib/languages/sql';
import swift from 'highlight.js/lib/languages/swift';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';

import { LruCache } from './lruCache';

/**
 * Colouring for fenced code, from a registered subset rather than the whole of
 * highlight.js: the bundle loads on every panel open, and the full set is many
 * times the size of the languages an answer actually contains.
 *
 * Each module registers its own aliases, so `ts`, `py`, `sh` and the rest
 * resolve without a table here. ALIASES below is only for the names
 * highlight.js does not know and a model still writes.
 */
const CANONICAL = new Map<string, string>();

for (const [name, language] of Object.entries({
  bash,
  c,
  cpp,
  csharp,
  css,
  diff,
  dockerfile,
  go,
  ini,
  java,
  javascript,
  json,
  kotlin,
  markdown,
  php,
  powershell,
  python,
  ruby,
  rust,
  sql,
  swift,
  typescript,
  xml,
  yaml,
})) {
  hljs.registerLanguage(name, language);
  CANONICAL.set(name, name);
  // `getLanguage('ts')` answers, but with a display name - "TypeScript" - not
  // the id it was registered under, and the id is what labels the block.
  for (const alias of hljs.getLanguage(name)?.aliases ?? []) {
    CANONICAL.set(alias.toLowerCase(), name);
  }
}

const ALIASES: Record<string, string> = {
  shell: 'bash',
  sh: 'bash',
  zsh: 'bash',
  console: 'bash',
  terminal: 'bash',
  jsonc: 'json',
  json5: 'json',
  env: 'ini',
  dotenv: 'ini',
  conf: 'ini',
  vue: 'xml',
  svelte: 'xml',
  psql: 'sql',
  postgres: 'sql',
  postgresql: 'sql',
  mysql: 'sql',
  sqlite: 'sql',
  patch: 'diff',
};

/**
 * Above this, colouring is skipped and the text is shown as it is.
 *
 * A code block re-renders on every token while the answer streams, so the cost
 * is paid per token of the model rather than once. 40k characters is past any
 * answer worth reading in a panel and short of where that starts to show.
 */
export const MAX_HIGHLIGHTED = 40000;

export interface HighlightedCode {
  /** Escaped, `hljs-*` spans and nothing else. Safe to set as innerHTML. */
  html: string;
  /** The language it was coloured as, or null when it was left plain. */
  language: string | null;
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * The fence's own word, mapped to something registered - or null, which means
 * the block is shown plain.
 *
 * Nothing is auto-detected. Detection runs the text through every registered
 * grammar, which here would happen on every streamed token, and it is at its
 * least reliable on exactly what arrives untagged: half a line of console
 * output. An untagged fence stays uncoloured on purpose.
 */
export function resolveLanguage(hint: string | null | undefined): string | null {
  if (!hint) {
    return null;
  }
  const name = hint.trim().toLowerCase();
  // Own properties only: a fence tagged `constructor` otherwise resolves
  // through the prototype and hands a function to the highlighter.
  const known = Object.prototype.hasOwnProperty.call(ALIASES, name);
  const resolved = known ? ALIASES[name] : name;
  return CANONICAL.get(resolved) ?? null;
}

const CACHE_LIMIT = 60;

/**
 * Keyed on the language and the text together, because the same snippet is
 * asked for twice at the one moment that matters: the streamed buffer and the
 * finished message render the same characters as the block lands.
 *
 * Least-recently-used rather than oldest-first because a streaming block is a
 * new key on every token: dropping by insertion age spends the whole cache on
 * those one-shot keys and evicts the finished blocks above, which are the ones
 * re-rendered on each of those same tokens.
 */
const cache = new LruCache<string, HighlightedCode>(CACHE_LIMIT);

export function highlightCode(text: string, hint?: string | null): HighlightedCode {
  const language = text.length > MAX_HIGHLIGHTED ? null : resolveLanguage(hint);
  if (language === null) {
    return { html: escapeHtml(text), language: null };
  }

  const key = `${language} ${text}`;
  const known = cache.get(key);
  if (known) {
    return known;
  }

  let result: HighlightedCode;
  try {
    // `ignoreIllegals` because a streaming block is a half-written one: an
    // unclosed string or brace is its normal state, not an error to report.
    const { value } = hljs.highlight(text, { language, ignoreIllegals: true });
    result = { html: value, language };
  } catch {
    // A grammar that throws must not take the transcript with it.
    result = { html: escapeHtml(text), language: null };
  }

  cache.set(key, result);
  return result;
}

/**
 * The text of a `<code>` element as react-markdown hands it over: usually one
 * string, sometimes an array once a fence contains something the parser split.
 */
export function codeText(children: unknown): string {
  if (typeof children === 'string') {
    return children;
  }
  if (typeof children === 'number') {
    return String(children);
  }
  if (Array.isArray(children)) {
    return children.map(codeText).join('');
  }
  if (children && typeof children === 'object' && 'props' in children) {
    return codeText((children as { props?: { children?: unknown } }).props?.children);
  }
  return '';
}
