import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import {
  MAX_HIGHLIGHTED,
  codeText,
  escapeHtml,
  highlightCode,
  resolveLanguage,
} from '../webview-ui/src/highlight';

/** What the block actually reads as, once the colouring spans are taken off. */
function plainText(html: string): string {
  return html
    .replace(/<[^>]*>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&');
}

describe('resolveLanguage', () => {
  it('takes the fence word as written', () => {
    expect(resolveLanguage('typescript')).toBe('typescript');
  });

  it('takes the short names highlight.js knows itself', () => {
    expect(resolveLanguage('ts')).toBe('typescript');
    expect(resolveLanguage('py')).toBe('python');
    expect(resolveLanguage('yml')).toBe('yaml');
    expect(resolveLanguage('rs')).toBe('rust');
    expect(resolveLanguage('html')).toBe('xml');
  });

  it('takes the ones it does not', () => {
    expect(resolveLanguage('shell')).toBe('bash');
    expect(resolveLanguage('psql')).toBe('sql');
    expect(resolveLanguage('jsonc')).toBe('json');
    expect(resolveLanguage('patch')).toBe('diff');
  });

  it('survives the shapes a model actually writes', () => {
    expect(resolveLanguage('  TypeScript  ')).toBe('typescript');
    expect(resolveLanguage('JS')).toBe('javascript');
  });

  it('answers null for a language nobody registered', () => {
    expect(resolveLanguage('klingon')).toBeNull();
    expect(resolveLanguage('text')).toBeNull();
    expect(resolveLanguage('')).toBeNull();
    expect(resolveLanguage(undefined)).toBeNull();
    expect(resolveLanguage(null)).toBeNull();
  });

  it('is not fooled by a name that only looks like a key', () => {
    // ALIASES is a plain object, so an inherited property must not resolve.
    expect(resolveLanguage('constructor')).toBeNull();
    expect(resolveLanguage('toString')).toBeNull();
  });
});

describe('highlightCode', () => {
  it('colours a tagged block', () => {
    const { html, language } = highlightCode('const answer = 42;', 'ts');
    expect(language).toBe('typescript');
    expect(html).toContain('hljs-keyword');
    expect(plainText(html)).toBe('const answer = 42;');
  });

  it('leaves an untagged block plain rather than guessing at it', () => {
    const { html, language } = highlightCode('npm run build\nok, 3 files', undefined);
    expect(language).toBeNull();
    expect(html).not.toContain('hljs-');
    expect(plainText(html)).toBe('npm run build\nok, 3 files');
  });

  it('escapes markup whether it is coloured or not', () => {
    // The html goes in through innerHTML, so the only tags in it may be the
    // colouring spans. Asserted per language because each grammar builds the
    // string differently - the tag one splits `<img` across two spans.
    for (const source of ['<img src=x onerror="alert(1)">', '<script>alert(1)</script>']) {
      for (const hint of ['html', 'js', 'markdown', undefined]) {
        const { html } = highlightCode(source, hint);
        expect(html).not.toMatch(/<(?!\/?span\b)/);
        expect(html).toContain('&lt;');
        expect(plainText(html)).toBe(source);
      }
    }
  });

  it('escapes an ampersand once, not twice', () => {
    expect(plainText(highlightCode('a && b', undefined).html)).toBe('a && b');
    expect(highlightCode('a &amp; b', undefined).html).toContain('&amp;amp;');
  });

  it('holds an empty block without crashing', () => {
    expect(highlightCode('', 'ts')).toEqual({ html: '', language: 'typescript' });
    expect(highlightCode('', undefined)).toEqual({ html: '', language: null });
  });

  it('colours a half-written block, the state streaming is always in', () => {
    // Unclosed string, unclosed brace, cut mid-token: normal, not an error.
    const { html, language } = highlightCode('function go() {\n  const s = "unfini', 'js');
    expect(language).toBe('javascript');
    expect(plainText(html)).toBe('function go() {\n  const s = "unfini');
  });

  it('stops colouring past the size where it would cost more than it gives', () => {
    const huge = `const x = 1;\n`.repeat(Math.ceil(MAX_HIGHLIGHTED / 12) + 1);
    expect(huge.length).toBeGreaterThan(MAX_HIGHLIGHTED);
    const { html, language } = highlightCode(huge, 'ts');
    expect(language).toBeNull();
    expect(html).not.toContain('hljs-');
    expect(plainText(html)).toBe(huge);
  });

  it('keeps every character, including the whitespace that carries meaning', () => {
    const python = 'def f():\n    if x:\n        return "  spaced  "\n\n    return None\n';
    expect(plainText(highlightCode(python, 'python').html)).toBe(python);
  });

  it('answers the same block the same way, and a different one differently', () => {
    const code = 'SELECT 1';
    expect(highlightCode(code, 'sql')).toEqual(highlightCode(code, 'sql'));
    expect(highlightCode(code, 'sql').html).not.toBe(highlightCode(code, 'python').html);
  });

  it('keeps answering after more blocks than it caches', () => {
    for (let index = 0; index < 200; index += 1) {
      highlightCode(`const n${index} = ${index};`, 'ts');
    }
    const { html, language } = highlightCode('const n0 = 0;', 'ts');
    expect(language).toBe('typescript');
    expect(plainText(html)).toBe('const n0 = 0;');
  });

  it('keeps a block still on screen while a streaming one churns past the limit', () => {
    // The pattern the cache exists for: a finished block above is re-rendered
    // on every token, while the block still arriving is a brand new key each
    // time. Evicting the oldest INSERTED entry throws out the finished block -
    // the one being asked for - to make room for a token nobody asks for
    // twice, so the block above is re-highlighted for the rest of the answer.
    const settled = 'const settled = "above";';
    const first = highlightCode(settled, 'ts');
    // Well past the cache limit, which is 60.
    for (let token = 0; token < 200; token += 1) {
      highlightCode(settled, 'ts');
      highlightCode(`const streaming = ${token};`, 'ts');
    }
    expect(highlightCode(settled, 'ts')).toBe(first);
  });
});

describe('codeText', () => {
  it('reads the shapes react-markdown hands over', () => {
    expect(codeText('a line')).toBe('a line');
    expect(codeText(['one\n', 'two'])).toBe('one\ntwo');
    expect(codeText({ props: { children: ['a', 'b'] } })).toBe('ab');
    expect(codeText(42)).toBe('42');
  });

  it('reads nothing out of nothing', () => {
    expect(codeText(undefined)).toBe('');
    expect(codeText(null)).toBe('');
    expect(codeText({})).toBe('');
    expect(codeText([])).toBe('');
  });
});

describe('escapeHtml', () => {
  it('closes every hole innerHTML would open', () => {
    expect(escapeHtml('<a href="x">&</a>')).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;');
  });
});

/**
 * The panel is painted from `--vscode-*` and nothing else, because a colour
 * chosen for one theme is wrong in the other. Syntax inks are the easiest
 * place to forget that: highlight.js ships themes made of literal hexes, and
 * pasting one in looks right in whichever theme it was copied from.
 */
describe('the syntax palette', () => {
  const CSS = readFileSync(
    path.join(__dirname, '..', 'webview-ui', 'src', 'main.css'),
    'utf8'
  );

  const declarations = [...CSS.matchAll(/--syntax-[\w-]+:\s*([^;]+);/g)].map((m) => m[1]);

  it('defines an ink for each of the five roles', () => {
    expect(declarations).toHaveLength(5);
    for (const role of ['comment', 'keyword', 'string', 'number', 'name']) {
      expect(CSS).toContain(`--syntax-${role}:`);
    }
  });

  it('takes every one of them from the theme', () => {
    for (const value of declarations) {
      expect(value).toContain('var(--vscode-');
      expect(value).not.toMatch(/#[0-9a-fA-F]{3,8}/);
      expect(value).not.toMatch(/\brgba?\(/);
    }
  });

  it('lands on plain foreground when a theme carries none of them', () => {
    for (const value of declarations) {
      expect(value.trimEnd()).toMatch(/inherit\)+$/);
    }
  });
});
