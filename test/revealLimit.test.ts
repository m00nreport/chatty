import { describe, expect, it } from 'vitest';
import { revealLimit } from '../webview-ui/src/session/revealLimit';

/** What is drawn of `text`. */
const shown = (text: string) => text.slice(0, revealLimit(text));

const tick = '`';
const fence = tick.repeat(3);

/**
 * What of a reply still being written is drawn. Why each is held:
 * `session/revealLimit.ts`.
 */
describe('revealLimit holds back', () => {
  it.each([
    ['a word not yet finished', 'Here is the ans', 'Here is the '],
    ['the first word too', 'Here', ''],
    ['an opened bold', 'Here is **the ans', 'Here is '],
    ['an opened bold whose closer is still arriving', 'Here is **the answer*', 'Here is '],
    // "answer**," is still being written, so the half word starts inside the
    // bold - and the cut there would leave it open.
    ['a closed bold when the half word would cut inside it', 'Here is **the answer**,', 'Here is '],
    ['emphasis', 'It is _really', 'It is '],
    ['a strikethrough', 'Not ~~this', 'Not '],
    ['a code span', 'Run ' + tick + 'npm te', 'Run '],
    ['a link whose text is open', 'See [the do', 'See '],
    ['a link whose url is open', 'See [the docs](https://exam', 'See '],
    ['an image, from its !', 'Look ![a chart](ht', 'Look '],
    ['a fence opener until its language is whole', 'Run:\n\n' + fence + 'ty', 'Run:\n\n'],
    ['a table header with no dashes under it yet', 'Sizes:\n\n| file | lines |\n', 'Sizes:\n\n'],
    ['the dashes being written', 'Sizes:\n\n| file | lines |\n|---|-', 'Sizes:\n\n'],
    ['a row of a confirmed table', '| a | b |\n|---|---|\n| 1 | 2', '| a | b |\n|---|---|\n'],
    ['a bullet with no words yet', 'Three things:\n\n- ', 'Three things:\n\n'],
    ['a bullet whose first word is unfinished', 'Three things:\n\n- dra', 'Three things:\n\n'],
    ['a heading marker', 'Done.\n\n## ', 'Done.\n\n'],
    ['a quote marker', 'He said:\n\n> ', 'He said:\n\n'],
    // The cases the pacer has held since 2026-11-11 (`probe-bash-jump.mjs`).
    ['a closing fence one mark in', 'Run:\n\n' + fence + 'bash\nnpm test\n' + tick, 'Run:\n\n' + fence + 'bash\nnpm test\n'],
    ['two marks in', 'Run:\n\n' + fence + 'bash\nnpm test\n' + tick + tick, 'Run:\n\n' + fence + 'bash\nnpm test\n'],
    ['all three, with nothing after yet', 'Run:\n\n' + fence + 'bash\nnpm test\n' + fence, 'Run:\n\n' + fence + 'bash\nnpm test\n'],
    ['an indented one', '- step\n\n  ' + fence + '\n  ls\n  ' + tick + tick, '- step\n\n  ' + fence + '\n  ls\n'],
    ['a tilde fence', '~~~\nls\n~~', '~~~\nls\n'],
    ['a list starting right under its line', 'Three things:\n-', 'Three things:\n'],
    ['an underline being drawn', 'Title\n==', 'Title\n'],
  ])('%s', (_case, text, expected) => {
    expect(shown(text)).toBe(expected);
  });
});

describe('revealLimit lets through', () => {
  it.each([
    ['a finished word', 'Here is the answer '],
    ['a closed bold', 'Here is **the answer** '],
    ['a closed code span', 'Run ' + tick + 'npm test' + tick + ' '],
    ['brackets that are not a link', 'Item [1] and [x] '],
    ['a finished link', 'See [the docs](https://example.com) '],
    ['a snake_case name, whose underscores are not emphasis', 'Call snake_case_name '],
    ['arithmetic', '2 * 3 = 6 '],
    ['a single tilde, which in prose means about', 'It takes ~200ms '],
    ['a finished table', '| a | b |\n|---|---|\n| 1 | 2 |\n'],
    ['lines that start with a pipe and are not a table', '| one\n| two\n'],
    ['a fence that is open: code is drawn as it comes', 'Run:\n\n' + fence + 'bash\nnpm te'],
    ['code that looks like emphasis', fence + 'py\nx = a ** b'],
    ['an escaped asterisk', 'A \\* literal '],
    ['a paragraph end', 'Done.\n\n'],
  ])('%s', (_case, text) => {
    expect(shown(text)).toBe(text);
  });

  it('a token too long to be a word, such as a URL, as it grows', () => {
    const url = 'Open https://example.com/a/very/long/path/to/somewhere';
    expect(shown(url)).toBe(url);
  });

  it('a stray mark far behind, rather than holding the paragraph for it', () => {
    const text = 'Pass *args through ' + 'and keep writing past it, '.repeat(6) + 'and on ';
    expect(shown(text)).toBe(text);
  });
});

/**
 * The pacer reveals up to the limit and cannot take text back, so over a
 * reply arriving a character at a time the limit may only move forward.
 */
describe('over every prefix of a reply', () => {
  const REPLIES = [
    [
      '## What changed',
      '',
      'Here is **the answer**, with _emphasis_, ~~a strike~~ and ' + tick + 'npm test' + tick + '.',
      'See [the docs](https://example.com/docs) and ![a chart](chart.png).',
      '',
      '- one item with **bold**',
      '- two: snake_case_name and 2 * 3',
      '',
      '1. first',
      '2. second',
      '',
      '> quoted, it takes ~200ms',
      '',
      '| file | lines |',
      '|---|---:|',
      '| a.ts | 12 |',
      '',
      fence + 'ts',
      'const a = b ** 2; // *not emphasis*',
      '',
      'const c = [1, 2];',
      fence,
      '',
      'Title',
      '=====',
      '',
      'Pass *args through and keep writing past it for a good long while, longer than any bold would run, and on.',
      'Done.',
    ].join('\n'),
  ];

  for (const reply of REPLIES) {
    it('never moves back', () => {
      let previous = 0;
      for (let length = 0; length <= reply.length; length += 1) {
        const limit = revealLimit(reply.slice(0, length));
        expect(limit, JSON.stringify(reply.slice(0, length))).toBeGreaterThanOrEqual(previous);
        expect(limit).toBeLessThanOrEqual(length);
        previous = limit;
      }
    });

    it('stops only where the text up to it holds nothing back', () => {
      for (let length = 0; length <= reply.length; length += 1) {
        const prefix = reply.slice(0, length);
        const limit = revealLimit(prefix);
        expect(revealLimit(prefix.slice(0, limit)), JSON.stringify(prefix)).toBe(limit);
      }
    });

    it('holds something along the way, or the check above holds trivially', () => {
      let held = 0;
      for (let length = 1; length <= reply.length; length += 1) {
        held += revealLimit(reply.slice(0, length)) < length ? 1 : 0;
      }
      expect(held).toBeGreaterThan(reply.length / 2);
    });
  }
});
