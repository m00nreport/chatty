import { describe, it, expect } from 'vitest';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import type { Root, Text, InlineCode, Link, Paragraph } from 'mdast';
import { BARE_PATH_CLASS, remarkBarePaths, tokenToNodes } from '../webview-ui/src/remarkBarePaths';

describe('tokenToNodes', () => {
  it('leaves an ordinary word alone', () => {
    expect(tokenToNodes('prose')).toBe(false);
    expect(tokenToNodes('prose.')).toBe(false);
  });

  it('turns a bare path into a marked inlineCode node', () => {
    expect(tokenToNodes('src/foo.ts')).toEqual([
      { type: 'inlineCode', value: 'src/foo.ts', data: { hProperties: { className: [BARE_PATH_CLASS] } } },
    ]);
  });

  it('keeps wrapping punctuation as plain text around the guess', () => {
    expect(tokenToNodes('(src/foo.ts)')).toEqual([
      { type: 'text', value: '(' },
      { type: 'inlineCode', value: 'src/foo.ts', data: { hProperties: { className: [BARE_PATH_CLASS] } } },
      { type: 'text', value: ')' },
    ]);
  });

  it('keeps a sentence-ending full stop out of the clickable region', () => {
    expect(tokenToNodes('docs/bar.md.')).toEqual([
      { type: 'inlineCode', value: 'docs/bar.md', data: { hProperties: { className: [BARE_PATH_CLASS] } } },
      { type: 'text', value: '.' },
    ]);
  });

  it('keeps the line suffix inside the clickable text', () => {
    expect(tokenToNodes('src/foo.ts:42')).toEqual([
      { type: 'inlineCode', value: 'src/foo.ts:42', data: { hProperties: { className: [BARE_PATH_CLASS] } } },
    ]);
  });

  it('does not match the false positives looksLikePath already guards', () => {
    for (const word of ['foo.bar', 'Node.js', '1.2.3', 'read/write', 'https://example.com/foo.md']) {
      expect(tokenToNodes(word), word).toBe(false);
    }
  });
});

/** Parse markdown into an mdast tree and run the plugin over it, like react-markdown does. */
function transform(markdown: string): Root {
  const processor = unified().use(remarkParse).use(remarkBarePaths);
  const tree = processor.parse(markdown);
  return processor.runSync(tree) as Root;
}

function firstParagraph(tree: Root): Paragraph {
  const paragraph = tree.children.find((node): node is Paragraph => node.type === 'paragraph');
  if (!paragraph) {
    throw new Error('no paragraph in the parsed tree');
  }
  return paragraph;
}

describe('remarkBarePaths, run over real parsed markdown', () => {
  it('turns a bare mention into a marked inlineCode among the surrounding text', () => {
    const paragraph = firstParagraph(transform('written to docs/foo.md now'));
    const kinds = paragraph.children.map((node) => node.type);
    expect(kinds).toEqual(['text', 'inlineCode', 'text']);
    const guess = paragraph.children[1] as InlineCode;
    expect(guess.value).toBe('docs/foo.md');
    expect(guess.data?.hProperties).toEqual({ className: [BARE_PATH_CLASS] });
  });

  it('converts more than one mention in the same sentence', () => {
    const paragraph = firstParagraph(transform('see src/a.ts and src/b.ts today'));
    const guesses = paragraph.children.filter(
      (node): node is InlineCode => node.type === 'inlineCode'
    );
    expect(guesses.map((node) => node.value)).toEqual(['src/a.ts', 'src/b.ts']);
  });

  it('leaves a path already backticked alone - it is never a text node to begin with', () => {
    const paragraph = firstParagraph(transform('see `docs/foo.md` now'));
    const code = paragraph.children.find(
      (node): node is InlineCode => node.type === 'inlineCode'
    );
    expect(code?.value).toBe('docs/foo.md');
    // Not ours - a real backticked span never gets the marker, so
    // Markdown.tsx's own looksLikePath check is what handles it, unchanged.
    expect(code?.data?.hProperties).toBeUndefined();
  });

  it('leaves a link label alone rather than nesting a second interactive element', () => {
    const paragraph = firstParagraph(transform('[docs/foo.md](docs/foo.md)'));
    const link = paragraph.children.find((node): node is Link => node.type === 'link');
    expect(link).toBeDefined();
    expect(link?.children.map((node) => node.type)).toEqual(['text']);
    expect((link?.children[0] as Text).value).toBe('docs/foo.md');
  });

  it('does not touch a paragraph with nothing path-shaped in it', () => {
    const paragraph = firstParagraph(transform('This is just ordinary prose about read/write access.'));
    expect(paragraph.children.every((node) => node.type === 'text')).toBe(true);
  });

  it('does not accept a rejected token\'s own truncated tail as a fresh match', () => {
    // mdast-util-find-and-replace retries a `false` one character further in.
    // `read/write` is rightly rejected as the idiom it is - `ead/write` is
    // not on that list and, read as an ordinary path, has two segments and a
    // separator like any other. Without the token-boundary guard in
    // replaceToken this converted `ead/write` into a guess.
    const paragraph = firstParagraph(transform('mind the read/write boundary here'));
    expect(paragraph.children.some((node) => node.type === 'inlineCode')).toBe(false);
  });
});
