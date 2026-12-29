import { describe, it, expect } from 'vitest';
import type { Nodes } from 'mdast';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { clipboardHtml, quoteSource, unquoted } from '../webview-ui/src/richCopy';
import { Markdown } from '../webview-ui/src/components/Markdown';

/**
 * The source of every outermost quote in `markdown`, by the position the
 * panel's own parser (micromark + GFM) gives it.
 */
function quotesOf(markdown: string): string[] {
  const found: string[] = [];
  const visit = (node: Nodes) => {
    if (node.type === 'blockquote' && node.position) {
      found.push(quoteSource(markdown, node.position));
    } else if ('children' in node) {
      node.children.forEach(visit);
    }
  };
  visit(fromMarkdown(markdown, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] }));
  return found;
}

describe('quoteSource', () => {
  it('copies a draft set apart inside a reply as the draft alone, without its > marks', () => {
    const reply = [
      '**Draft:**',
      '',
      '> Hi Dana,',
      '>',
      '> Two notes on the upload fix:',
      '>',
      '> - Nothing calls `uploadAll` any more.',
      '> - Listing: https://example.com/a',
      '>',
      '> 1. Your first question.',
      '> 2. The file name.',
      '>',
      '> Best regards, Sam',
      '',
      'The shorter the letter, the better.',
    ].join('\n');
    expect(quotesOf(reply)).toEqual([
      [
        'Hi Dana,',
        '',
        'Two notes on the upload fix:',
        '',
        '- Nothing calls `uploadAll` any more.',
        '- Listing: https://example.com/a',
        '',
        '1. Your first question.',
        '2. The file name.',
        '',
        'Best regards, Sam',
      ].join('\n'),
    ]);
  });

  it('takes each of two quotes on its own', () => {
    expect(quotesOf('To Anna:\n\n> one\n\nTo Ben:\n\n> two')).toEqual(['one', 'two']);
  });

  it('keeps a quote inside the quote, as the reply copy does', () => {
    expect(quotesOf('Reply:\n\n> said:\n>\n> > inner\n\nend')).toEqual(['said:\n\n> inner']);
  });

  it('drops the indent a list item gives every line of a quote inside it', () => {
    expect(quotesOf('1. Send this:\n\n   > line one\n   > - a\n   > - b\n\n2. Then wait.')).toEqual([
      'line one\n- a\n- b',
    ]);
    expect(quotesOf('1.\t> a\n\t> b')).toEqual(['a\nb']);
  });

  it('keeps the line endings of the source', () => {
    expect(quotesOf('Draft:\r\n\r\n> a\r\n>\r\n> b\r\n\r\nend')).toEqual(['a\r\n\r\nb']);
  });
});

describe('a quote in the panel', () => {
  const COPY = /class="quote-copy"/g;

  const draw = (text: string, copyQuotes?: boolean) =>
    renderToStaticMarkup(createElement(Markdown, { text, copyQuotes }));

  it('carries its own Copy in a finished reply, as a code block does', () => {
    const html = draw('Draft:\n\n> Hi,\n>\n> text\n\nAfter.', true);
    expect(html.match(COPY)).toHaveLength(1);
    expect(html).toMatch(/<blockquote[^>]*>.*Hi,.*<button[^>]*class="quote-copy"/s);
  });

  it('gives a quote inside a quote no second button', () => {
    expect(draw('> outer\n>\n> > inner\n\n> another', true).match(COPY)).toHaveLength(2);
  });

  it('carries none where nobody asked - a reply still streaming, a plan, a summary', () => {
    expect(draw('Draft:\n\n> Hi,')).not.toMatch(COPY);
  });
});

describe('unquoted', () => {
  it('drops the quote a whole reply is wrapped in, so a chat pastes its lists and no > marks', () => {
    const draft = [
      '> **Fit:**',
      '> 1. **Alpha** - visual editor.',
      '> 2. **Beta** - draft-only role.',
      '>',
      '> **Not a fit:**',
      '> - **Gamma** - only posts and tags.',
    ].join('\n');
    expect(unquoted(draft)).toBe(
      '**Fit:**\n1. **Alpha** - visual editor.\n2. **Beta** - draft-only role.\n\n**Not a fit:**\n- **Gamma** - only posts and tags.',
    );
  });

  it('keeps the line endings of the source', () => {
    expect(unquoted('> a\r\n>\r\n> b')).toBe('a\r\n\r\nb');
  });

  it('takes off one level only, so a quote inside the quote stays one', () => {
    expect(unquoted('> said:\n>\n> > inner')).toBe('said:\n\n> inner');
  });

  it('leaves a lazy continuation line as it was', () => {
    expect(unquoted('> one\ntwo')).toBe('one\ntwo');
  });

  it('drops it from quotes that follow one another with nothing between', () => {
    expect(unquoted('> a\n\n> b')).toBe('a\n\nb');
  });

  it('leaves a reply alone when the quote is only part of it', () => {
    const reply = 'Here is the draft:\n\n> **Fit:**\n> - one';
    expect(unquoted(reply)).toBe(reply);
    expect(unquoted('')).toBe('');
  });
});

describe('clipboardHtml', () => {
  it('keeps the structure a document editor pastes as formatting', () => {
    const html = clipboardHtml('## Plan\n\nThis is **bold** and *slanted*.\n\n- one\n- two\n\n1. first');
    expect(html).toContain('<h2>Plan</h2>');
    expect(html).toContain('<strong>bold</strong>');
    expect(html).toContain('<em>slanted</em>');
    expect(html).toContain('<ul>');
    expect(html).toContain('<li>one</li>');
    expect(html).toContain('<ol>');
  });

  it('draws a table with its own borders and alignment, since the destination has no stylesheet of ours', () => {
    const html = clipboardHtml('| Name | Cost |\n|:--|--:|\n| Ahoi | $3.99 |');
    expect(html).toMatch(/<table style="[^"]*border-collapse:collapse/);
    expect(html).toMatch(/<th style="[^"]*border:1px solid[^"]*">Name<\/th>/);
    expect(html).toMatch(/<td style="[^"]*text-align:right[^"]*">\$3\.99<\/td>/);
    expect(html).toMatch(/<td style="[^"]*text-align:left[^"]*">Ahoi<\/td>/);
  });

  it('carries no class, so nothing of the panel theme reaches the paste', () => {
    const html = clipboardHtml('```ts\nconst a = 1;\n```\n\n| a |\n|---|\n| b |\n\n- [x] done');
    expect(html).not.toContain('class=');
    expect(html).toContain('<pre');
    expect(html).toContain('const a = 1;');
  });

  it('keeps a web link and flattens anything else to its text, as the panel does', () => {
    expect(clipboardHtml('[docs](https://example.com/a)')).toContain(
      '<a href="https://example.com/a">docs</a>',
    );
    const refused = clipboardHtml('[run](javascript:alert(1)) and [here](./notes.md)');
    expect(refused).not.toContain('<a');
    expect(refused).toContain('run and here');
  });

  it('shows raw HTML in the source as the literal text the panel shows, never as markup', () => {
    const html = clipboardHtml('<b onclick="x()">hi</b> & a < b');
    expect(html).not.toContain('<b');
    expect(html).toContain('&lt;b onclick=&quot;x()&quot;&gt;hi&lt;/b&gt;');
    expect(html).toContain('&amp; a &lt; b');
  });

  it('escapes code rather than interpreting it', () => {
    const html = clipboardHtml('```html\n<script>alert(1)</script>\n```\n\nand `<i>`');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<i>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('keeps a line break inside a paragraph, so a sign-off pastes on its own lines', () => {
    expect(clipboardHtml('Best,\nSam')).toBe('<p>Best,<br>\nSam</p>');
    expect(clipboardHtml('Best,\r\nSam')).toBe('<p>Best,<br>\nSam</p>');
    expect(clipboardHtml('- **one\ntwo**')).toContain('<strong>one<br>\ntwo</strong>');
  });

  it('leaves the line breaks in code as they are', () => {
    expect(clipboardHtml('```\na\nb\n```')).toContain('a\nb\n</code>');
    expect(clipboardHtml('```\na\nb\n```')).not.toContain('<br>');
  });

  it('writes an empty element for a void tag', () => {
    const html = clipboardHtml('above\n\n---\n\nbelow');
    expect(html).toContain('<hr>');
    expect(html).not.toContain('</hr>');
  });
});
