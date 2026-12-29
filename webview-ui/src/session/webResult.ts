/**
 * What a web search actually found, read off the stream rather than inferred.
 *
 * **The sources are not in the `tool_result` block.** Measured 2026-08-25 by
 * `scripts/probe-websearch.mjs`: that block's `content` arrives as one flat
 * STRING - the titles and urls are embedded in prose the model wrote - so
 * anything drawn from it would be a regex over English. What carries the
 * structure is a sidecar on the message beside the block, `tool_use_result`,
 * which is absent from the block typings and which the panel read nowhere:
 *
 *   WebSearch -> { query, results, durationSeconds, searchCount }
 *   WebFetch  -> { bytes, code, codeText, result, durationMs, url }
 *
 * `results` is a mixed array: entries that are objects carry the hits as
 * `content: [{ title, url }]`, and entries that are bare strings are the
 * model's commentary. Seven reachable `{ title, url }` pairs in the probe's
 * run, with no parsing at all.
 *
 * Read by SHAPE and not by tool name, deliberately. The distillation happens
 * in `trimForMemory`, which sees one message at a time and never sees the
 * `tool_use` block that named the tool - so a name-keyed reader would have
 * needed the whole conversation threaded through it to answer a local
 * question.
 */
import { plural } from '../plural';
import { formatBytes } from '../../../src/byteSize';

/** One hit, as the panel draws it. */
export type WebSource = {
  title: string;
  url: string;
  /** The hostname, minus `www.` - what identifies a source at a glance. */
  domain: string;
};

/**
 * A finished web call, small enough to keep for the life of the session.
 *
 * This is what survives `trimForMemory`, so every field here is one the
 * transcript actually draws. The bodies - the model's commentary, the fetched
 * page - are not, and are dropped with the rest.
 */
export type WebResult =
  | {
      mode: 'search';
      query: string;
      sources: WebSource[];
      /** How many searches the tool ran. `usage` reports 0 for these; this does not. */
      searches?: number;
      seconds?: number;
    }
  | {
      mode: 'fetch';
      url: string;
      domain: string;
      /** HTTP status. Zero when the sidecar did not carry one. */
      code: number;
      bytes: number;
      seconds?: number;
    };

/** As many sources as a line can carry before it stops being a line. */
const MAX_SOURCES = 12;

/**
 * The hostname a person would read, or '' when the url is not one.
 *
 * `www.` is dropped because it distinguishes nothing, and the panel is short
 * of width. Everything else is left alone - a `docs.` or an `api.` subdomain
 * is the useful half of the name.
 */
export function domainOf(url: string): string {
  try {
    const host = new URL(url).hostname;
    return host.startsWith('www.') ? host.slice(4) : host;
  } catch {
    return '';
  }
}

/** A number the panel can show: real, finite, non-negative. */
function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
}

/** A string, or '' for anything else. Mirrors the reducer's own `text`. */
function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/**
 * The hits inside a `WebSearchOutput.results` array.
 *
 * Deduplicated by url, because one query can return the same page from two
 * searches and a repeated row reads as a bug. First occurrence wins - the
 * order is the search engine's ranking, which is worth keeping.
 */
function sourcesFrom(results: unknown): WebSource[] {
  if (!Array.isArray(results)) {
    return [];
  }
  const seen = new Set<string>();
  const sources: WebSource[] = [];
  for (const entry of results) {
    // A bare string here is the model's own commentary, not a hit.
    if (typeof entry !== 'object' || entry === null) {
      continue;
    }
    const hits = (entry as Record<string, unknown>).content;
    if (!Array.isArray(hits)) {
      continue;
    }
    for (const hit of hits) {
      if (typeof hit !== 'object' || hit === null) {
        continue;
      }
      const url = text((hit as Record<string, unknown>).url);
      const domain = domainOf(url);
      // No domain means no url worth drawing: the row is a link the user is
      // meant to recognise, and `(none)` recognises nothing.
      if (!domain || seen.has(url)) {
        continue;
      }
      seen.add(url);
      sources.push({ title: text((hit as Record<string, unknown>).title) || domain, url, domain });
      if (sources.length >= MAX_SOURCES) {
        return sources;
      }
    }
  }
  return sources;
}

/**
 * A web call distilled from the sidecar, or undefined when it is not one.
 *
 * Both shapes are recognised by the fields they carry rather than by a tool
 * name - see the note at the top of the file. A search is `query` plus a
 * `results` array; a fetch is a `url` plus an HTTP `code`. Anything else -
 * a Read's `{ type, file }`, a ToolSearch's `{ matches, query }` - is not a
 * web call and returns undefined, which is what keeps this safe to run over
 * every tool result in the session.
 */
export function webResultFrom(sidecar: unknown): WebResult | undefined {
  if (typeof sidecar !== 'object' || sidecar === null || Array.isArray(sidecar)) {
    return undefined;
  }
  const record = sidecar as Record<string, unknown>;

  // A fetch is checked first: it carries a `url` and never a `results` array,
  // so the two cannot be confused in either order, and this way the narrower
  // test is the one that runs first.
  if (typeof record.url === 'string' && typeof record.code === 'number') {
    const domain = domainOf(record.url);
    if (!domain) {
      return undefined;
    }
    const ms = count(record.durationMs);
    return {
      mode: 'fetch',
      url: record.url,
      domain,
      code: count(record.code),
      bytes: count(record.bytes),
      ...(ms > 0 ? { seconds: ms / 1000 } : {}),
    };
  }

  if (typeof record.query === 'string' && Array.isArray(record.results)) {
    const sources = sourcesFrom(record.results);
    const searches = count(record.searchCount);
    const seconds = count(record.durationSeconds);
    return {
      mode: 'search',
      query: record.query,
      sources,
      ...(searches > 0 ? { searches } : {}),
      ...(seconds > 0 ? { seconds } : {}),
    };
  }

  return undefined;
}

/**
 * The short meta at the end of the row - what the call cost, not what it said.
 *
 * The row already carries the query or the url in its summary, so neither is
 * repeated here: this is the half a reader glances at, and a line that says
 * the same thing twice is a line nobody finishes reading. A 200 is likewise
 * left out, because it is what every fetch that drew a row at all returned.
 */
export function webResultLine(web: WebResult): string {
  if (web.mode === 'fetch') {
    const parts: string[] = [];
    if (web.code !== 200) {
      parts.push(String(web.code));
    }
    if (web.bytes > 0) {
      parts.push(formatBytes(web.bytes));
    }
    if (web.seconds !== undefined) {
      parts.push(formatSeconds(web.seconds));
    }
    return parts.join(' - ');
  }
  const found =
    web.sources.length === 0
      ? 'no sources'
      : plural(web.sources.length, 'source');
  // The search count only earns its place when it is not the obvious one.
  return web.searches && web.searches > 1 ? `${found} - ${web.searches} searches` : found;
}

/**
 * A duration as a person reads it. Sub-second calls are the common case and
 * `0.4s` is the honest way to write one; past ten seconds the decimal is noise.
 */
export function formatSeconds(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return '0s';
  }
  return seconds < 10 ? `${seconds.toFixed(1)}s` : `${Math.round(seconds)}s`;
}

