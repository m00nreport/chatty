import { describe, it, expect } from 'vitest';
import {
  domainOf,
  formatSeconds,
  webResultFrom,
  webResultLine,
} from '../webview-ui/src/session/webResult';
import { formatBytes } from '../src/byteSize';

/**
 * The real sidecar a WebSearch produced, copied from `scripts/probe-websearch.mjs`
 * on 2026-08-25 and trimmed to three hits. Note the shape the probe found and
 * that no typing describes: a mixed `results` array whose object entries carry
 * the hits and whose string entries are the model's commentary.
 */
const searchSidecar = {
  query: 'Anthropic Claude Agent SDK changelog',
  results: [
    {
      tool_use_id: 'srvtoolu_example01',
      content: [
        { title: 'Agent SDK overview - Claude Code Docs', url: 'https://code.claude.com/docs/en/agent-sdk/overview' },
        { title: 'GitHub - anthropics/claude-agent-sdk-python', url: 'https://github.com/anthropics/claude-agent-sdk-python' },
        { title: 'anthropic-ai/claude-agent-sdk', url: 'https://www.npmjs.com/package/@anthropic-ai/claude-agent-sdk' },
      ],
    },
    'Based on the search results, here is what I found about the changelog...',
  ],
  durationSeconds: 7.4,
  searchCount: 1,
};

/** The real WebFetch sidecar from the same run. */
const fetchSidecar = {
  bytes: 559,
  code: 200,
  codeText: 'OK',
  result: '# What This Page Is\n\nThis webpage is an informational landing page...',
  durationMs: 1982,
  url: 'https://example.com',
};

describe('what a web search found', () => {
  it('reads the sources out of the sidecar, not out of the prose', () => {
    const web = webResultFrom(searchSidecar);
    expect(web?.mode).toBe('search');
    if (web?.mode !== 'search') {
      throw new Error('not a search');
    }
    expect(web.query).toBe('Anthropic Claude Agent SDK changelog');
    expect(web.sources).toHaveLength(3);
    expect(web.sources[0]).toEqual({
      title: 'Agent SDK overview - Claude Code Docs',
      url: 'https://code.claude.com/docs/en/agent-sdk/overview',
      domain: 'code.claude.com',
    });
    expect(web.searches).toBe(1);
    expect(web.seconds).toBe(7.4);
  });

  it('keeps the search engine ranking and drops a repeated url', () => {
    const web = webResultFrom({
      query: 'x',
      results: [
        {
          content: [
            { title: 'First', url: 'https://a.example/1' },
            { title: 'Second', url: 'https://b.example/2' },
            { title: 'First again', url: 'https://a.example/1' },
          ],
        },
      ],
    });
    if (web?.mode !== 'search') {
      throw new Error('not a search');
    }
    expect(web.sources.map((source) => source.url)).toEqual([
      'https://a.example/1',
      'https://b.example/2',
    ]);
  });

  it('caps a runaway result set rather than drawing a wall of chips', () => {
    const content = Array.from({ length: 40 }, (_, index) => ({
      title: `Hit ${index}`,
      url: `https://example.com/${index}`,
    }));
    const web = webResultFrom({ query: 'many', results: [{ content }] });
    if (web?.mode !== 'search') {
      throw new Error('not a search');
    }
    expect(web.sources).toHaveLength(12);
    expect(web.sources[11].url).toBe('https://example.com/11');
  });

  it('falls back to the domain when a hit carries no title', () => {
    const web = webResultFrom({
      query: 'x',
      results: [{ content: [{ url: 'https://docs.example.org/page' }] }],
    });
    if (web?.mode !== 'search') {
      throw new Error('not a search');
    }
    expect(web.sources[0].title).toBe('docs.example.org');
  });

  it('drops a hit whose url is not a url, rather than drawing a dead chip', () => {
    const web = webResultFrom({
      query: 'x',
      results: [
        {
          content: [
            { title: 'Broken', url: 'not a url' },
            { title: 'Empty', url: '' },
            { title: 'Wrong type', url: 42 },
            { title: 'Real', url: 'https://ok.example/page' },
          ],
        },
      ],
    });
    if (web?.mode !== 'search') {
      throw new Error('not a search');
    }
    expect(web.sources.map((source) => source.domain)).toEqual(['ok.example']);
  });

  it('survives a search that found nothing at all', () => {
    const web = webResultFrom({ query: 'nothing', results: [] });
    if (web?.mode !== 'search') {
      throw new Error('not a search');
    }
    expect(web.sources).toEqual([]);
    expect(webResultLine(web)).toBe('no sources');
  });
});

describe('what a web fetch did', () => {
  it('reads the status, the size and the time', () => {
    const web = webResultFrom(fetchSidecar);
    expect(web).toEqual({
      mode: 'fetch',
      url: 'https://example.com',
      domain: 'example.com',
      code: 200,
      bytes: 559,
      seconds: 1.982,
    });
  });

  // The row's summary already carries the url, so the meta must not repeat it.
  it('names the status only when it is not the boring one', () => {
    expect(webResultLine(webResultFrom(fetchSidecar)!)).toBe('559 B · 2.0s');
    expect(webResultLine(webResultFrom({ ...fetchSidecar, code: 404 })!)).toBe(
      '404 · 559 B · 2.0s'
    );
  });

  it('is still a fetch when the page was empty', () => {
    const web = webResultFrom({ ...fetchSidecar, bytes: 0, durationMs: 0 });
    if (web?.mode !== 'fetch') {
      throw new Error('not a fetch');
    }
    expect(web.bytes).toBe(0);
    expect(web.seconds).toBeUndefined();
    expect(webResultLine(web)).toBe('');
  });
});

describe('what is not a web call', () => {
  // This is the guard that makes the reader safe to run over every tool result
  // in the session: the sidecar exists for every tool, and only two of them
  // are web-shaped. The keys below are the real ones the probe saw.
  it.each([
    ['a Read', { type: 'text', file: { filePath: 'a.ts', content: 'x'.repeat(24_000) } }],
    ['a ToolSearch', { matches: [], query: 'select:Read', total_deferred_tools: 214 }],
    ['a todo write', { oldTodos: [], newTodos: [] }],
    ['nothing at all', undefined],
    ['null', null],
    ['a string', 'Web search results for query: "x"'],
    ['a number', 7],
    ['an array', [{ url: 'https://example.com', code: 200 }]],
    ['an empty object', {}],
    ['a query with no results array', { query: 'x' }],
    ['a url with no status', { url: 'https://example.com' }],
    ['a url that is not one', { url: 'file-not-a-url', code: 200 }],
  ])('returns undefined for %s', (_label, sidecar) => {
    expect(webResultFrom(sidecar)).toBeUndefined();
  });

  it('does not mistake a search whose results are the wrong shape for one with sources', () => {
    const web = webResultFrom({ query: 'x', results: ['just commentary', null, 42, { content: 'not an array' }] });
    if (web?.mode !== 'search') {
      throw new Error('not a search');
    }
    expect(web.sources).toEqual([]);
  });
});

describe('the line the row reads as', () => {
  it('counts one source without pluralising it', () => {
    const web = webResultFrom({
      query: 'x',
      results: [{ content: [{ title: 'One', url: 'https://a.example/1' }] }],
    });
    expect(webResultLine(web!)).toBe('1 source');
  });

  it('mentions the number of searches only when there was more than one', () => {
    const results = [{ content: [{ title: 'One', url: 'https://a.example/1' }] }];
    expect(webResultLine(webResultFrom({ query: 'x', results, searchCount: 1 })!)).toBe('1 source');
    expect(webResultLine(webResultFrom({ query: 'x', results, searchCount: 3 })!)).toBe(
      '1 source · 3 searches'
    );
  });
});

describe('the small helpers', () => {
  it('drops www and keeps every other subdomain', () => {
    expect(domainOf('https://www.npmjs.com/package/x')).toBe('npmjs.com');
    expect(domainOf('https://docs.claude.com/en')).toBe('docs.claude.com');
    expect(domainOf('http://localhost:3000/x')).toBe('localhost');
    expect(domainOf('nonsense')).toBe('');
    expect(domainOf('')).toBe('');
  });

  it('writes a duration the way a person says one', () => {
    expect(formatSeconds(0)).toBe('0s');
    expect(formatSeconds(-1)).toBe('0s');
    expect(formatSeconds(0.42)).toBe('0.4s');
    expect(formatSeconds(1.982)).toBe('2.0s');
    expect(formatSeconds(74)).toBe('74s');
    expect(formatSeconds(Number.NaN)).toBe('0s');
  });

  it('rounds a size the way a person reads one', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(-5)).toBe('0 B');
    expect(formatBytes(559)).toBe('559 B');
    expect(formatBytes(1024)).toBe('1.0 KB');
    expect(formatBytes(27_057)).toBe('26 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
    expect(formatBytes(Number.NaN)).toBe('0 B');
  });
});
