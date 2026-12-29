import { describe, expect, it } from 'vitest';
import { createElement, Fragment } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { blockStarts, lastBlockStart } from '../webview-ui/src/session/streamBlocks';
import { Markdown } from '../webview-ui/src/components/Markdown';

/**
 * The streamed reply is parsed a block at a time, and the finished reply that
 * replaces it is parsed whole. The two have to draw the same markup, or the
 * answer jumps when the swap happens - so the property is checked directly:
 * every prefix of every reply below, split and joined the way
 * `StreamingReply` does it, against the same prefix in one piece.
 */
function whole(text: string): string {
  return renderToStaticMarkup(createElement(Markdown, { text }));
}

function split(text: string): string {
  const starts = blockStarts(text);
  return renderToStaticMarkup(
    createElement(
      'div',
      { className: 'md' },
      starts.map((start, index) =>
        createElement(
          Fragment,
          { key: start },
          index > 0 ? '\n' : null,
          createElement(Markdown, { bare: true, text: text.slice(start, starts[index + 1] ?? text.length) })
        )
      )
    )
  );
}

const tick = '`';
const fence = tick.repeat(3);

const REPLIES = [
  [
    '## What changed',
    '',
    'The pacer now releases **one paragraph** at a time, and the *rest* waits.',
    '',
    '- a tight list',
    '- with two items',
    '',
    'A paragraph after the list, then a loose one:',
    '',
    '1. first',
    '',
    '2. second',
    '',
    '   continued inside the second item',
    '',
    'Done.',
  ].join('\n'),
  [
    'Here is the code:',
    '',
    fence + 'ts',
    'const a = 1;',
    '',
    'const b = 2;',
    '',
    '// a blank line inside the fence must not end the block',
    fence,
    '',
    'And a tilde fence:',
    '',
    '~~~',
    'raw',
    '',
    'text',
    '~~~',
    '',
    'End with ' + tick + 'inline code' + tick + '.',
  ].join('\n'),
  [
    '| file | lines |',
    '| --- | --- |',
    '| a.ts | 12 |',
    '| b.ts | 40 |',
    '',
    '> A quote',
    '> on two lines',
    '',
    '> and a second quote',
    '',
    '---',
    '',
    'Title',
    '=====',
    '',
    'Text with a [link](https://example.com) and a bare path src/a.ts.',
  ].join('\n'),
  [
    '- an item with a fence:',
    '',
    '  ' + fence,
    '  inside the item',
    '',
    '  still inside',
    '  ' + fence,
    '',
    'back at the margin',
    '',
    '    indented code',
    '',
    '    more indented code',
    '',
    'after it',
  ].join('\n'),
  [
    '1. one',
    '',
    '1',
    '',
    '- dash',
    '',
    '-- not a list',
    '',
    '* star',
    '+ plus',
    '',
    'Some **bold that',
    'spans lines** and _emphasis_.',
  ].join('\n'),
];

describe('blockStarts', () => {
  it('cuts at a paragraph that follows a blank line', () => {
    expect(blockStarts('one\n\ntwo')).toEqual([0, 5]);
  });

  it('does not cut inside a code fence', () => {
    const text = ['intro', '', fence, 'a', '', 'b', fence, '', 'after'].join('\n');
    expect(blockStarts(text).map((at) => text.slice(at).split('\n')[0])).toEqual(['intro', fence, 'after']);
  });

  it('does not cut before a list item or an indented line', () => {
    expect(blockStarts('- a\n\n- b\n\n  c')).toEqual([0]);
  });

  it('does not cut a reply that defines a reference, which resolves anywhere', () => {
    expect(blockStarts('see [x]\n\nmore\n\n[x]: https://example.com')).toEqual([0]);
  });

  it('stops cutting at raw HTML that runs across blank lines', () => {
    expect(blockStarts('a\n\n<!--\n\nhidden\n\n-->\n\nb')).toEqual([0, 3]);
  });

  it('gives the last block to the pacer', () => {
    expect(lastBlockStart('one\n\ntwo\n\nthree')).toBe(10);
    expect(lastBlockStart('')).toBe(0);
  });
});

describe('a reply split into blocks', () => {
  for (const [index, reply] of REPLIES.entries()) {
    it(`draws what the whole reply draws, at every length: reply ${index + 1}`, () => {
      for (let length = 1; length <= reply.length; length += 1) {
        const prefix = reply.slice(0, length);
        expect(split(prefix), JSON.stringify(prefix)).toBe(whole(prefix));
      }
    });
  }

  it('really is split, or the property above holds trivially', () => {
    expect(blockStarts(REPLIES[0]!).length).toBeGreaterThan(3);
  });

  it('would catch a careless cut: one at every blank line draws something else', () => {
    // The control for the property: if this passed too, the comparison would
    // be measuring nothing.
    const careless = (text: string) => {
      const starts = [0];
      for (const match of text.matchAll(/\n\n(?=\S|  )/g)) {
        starts.push(match.index + 2);
      }
      return renderToStaticMarkup(
        createElement(
          'div',
          { className: 'md' },
          starts.map((start, index) =>
            createElement(
              Fragment,
              { key: start },
              index > 0 ? '\n' : null,
              createElement(Markdown, { bare: true, text: text.slice(start, starts[index + 1] ?? text.length) })
            )
          )
        )
      );
    };
    const differs = REPLIES.filter((reply) => careless(reply) !== whole(reply));
    expect(differs.length).toBeGreaterThanOrEqual(3);
  });
});
