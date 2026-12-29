import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { FADE_MS, NO_FADE, fadeIn, handoffFade, sameFade } from '../webview-ui/src/session/fade';
import { nextTickDelay } from '../webview-ui/src/session/typewriter';
import { Markdown } from '../webview-ui/src/components/Markdown';

/**
 * The fade on newly written text. Why it is a time and not an opacity, and
 * how it differs from the ramp taken out on 2026-08-28: `session/fade.ts`.
 */
describe('fadeIn', () => {
  const reveals = [
    { from: 0, since: 1000 },
    { from: 5, since: 1100 },
    { from: 12, since: 1200 },
  ];

  it('gives the pieces inside a range, counted from its start', () => {
    expect(fadeIn(reveals, 0, 20, 1250)).toEqual(reveals);
    expect(fadeIn(reveals, 10, 20, 1250)).toEqual([
      { from: 0, since: 1100 },
      { from: 2, since: 1200 },
    ]);
  });

  it('starts a piece that began before the range at the range', () => {
    expect(fadeIn(reveals, 7, 10, 1150)).toEqual([{ from: 0, since: 1100 }]);
  });

  it('drops pieces that finished before the newest one began', () => {
    const late = [
      { from: 0, since: 0 },
      { from: 5, since: 1000 },
    ];
    expect(fadeIn(late, 0, 10, 1100)).toEqual([{ from: 5, since: 1000 }]);
  });

  it('holds still for a finished block until its last piece is done, then lets go once', () => {
    const during = fadeIn(reveals, 0, 12, 1120);
    expect(fadeIn(reveals, 0, 12, 1100 + FADE_MS - 1)).toEqual(during);
    expect(fadeIn(reveals, 0, 12, 1100 + FADE_MS)).toBe(NO_FADE);
  });

  it('is nothing for a range with no reveals in it', () => {
    expect(fadeIn([], 0, 10, 0)).toBe(NO_FADE);
    expect(fadeIn(reveals, 30, 40, 1250)).toEqual([{ from: 0, since: 1200 }]);
    expect(fadeIn([{ from: 50, since: 0 }], 0, 10, 0)).toBe(NO_FADE);
  });
});

// Fewer than two pieces at once and the newest words blink in one by one.
describe('the length of the fade', () => {
  it('outlasts two of the slowest reveals', () => {
    expect(FADE_MS).toBeGreaterThan(2 * nextTickDelay(1_000_000));
  });
});

describe('sameFade', () => {
  it('compares by value, so a fresh array saying the same costs no parse', () => {
    expect(sameFade([{ from: 1, since: 2 }], [{ from: 1, since: 2 }])).toBe(true);
    expect(sameFade(undefined, NO_FADE)).toBe(true);
    expect(sameFade([{ from: 1, since: 2 }], [{ from: 1, since: 3 }])).toBe(false);
  });
});

describe('handoffFade', () => {
  const handoff = { shown: 'Hello wor', reveals: [{ from: 0, since: 900 }, { from: 6, since: 1000 }], at: 1100 };

  it('carries the live fade over to the finished text it stood in for', () => {
    expect(handoffFade(handoff, 'Hello wor', 1150)).toEqual(handoff.reveals);
  });

  it('fades in what the pacer had not reached as one more piece', () => {
    expect(handoffFade(handoff, 'Hello world', 1150)).toEqual([
      { from: 0, since: 900 },
      { from: 6, since: 1000 },
      { from: 9, since: 1100 },
    ]);
  });

  it('leaves any other text alone', () => {
    expect(handoffFade(handoff, 'Goodbye', 1150)).toBe(NO_FADE);
    expect(handoffFade(undefined, 'Hello wor', 1150)).toBe(NO_FADE);
    expect(handoffFade(handoff, 'Hello world', 1100 + FADE_MS)).toBe(NO_FADE);
  });
});

/** The markup with every fade span taken out again. */
function unwrapped(markup: string): string {
  return markup.replace(/<span class="fade-in">([^<]*)<\/span>/g, '$1');
}

describe('a reply drawn with a fade', () => {
  it('wraps each piece from where it began, across inline markup', () => {
    const markup = renderToStaticMarkup(
      createElement(Markdown, { text: 'Hello **bold** world', fade: [{ from: 8, since: 1 }] })
    );
    expect(markup).toBe(
      '<div class="md"><p>Hello <strong><span class="fade-in">bold</span></strong><span class="fade-in"> world</span></p></div>'
    );
  });

  it('leaves code whole, which its renderer reads back as a string', () => {
    const tick = String.fromCharCode(96);
    const text = 'Run ' + tick + 'npm test' + tick + ' now';
    const markup = renderToStaticMarkup(createElement(Markdown, { text, fade: [{ from: 2, since: 1 }] }));
    expect(markup).toContain('<code>npm test</code>');
    expect(markup).toContain('<span class="fade-in">n </span><code>npm test</code><span class="fade-in"> now</span>');
  });

  it('never changes what is drawn, only how it arrives', () => {
    const tick = String.fromCharCode(96);
    const text = [
      '## Heading',
      '',
      'A paragraph with **bold**, _emphasis_, a [link](https://example.com) and ' + tick + 'code' + tick + '.',
      '',
      '- one',
      '- two',
      '',
      '| a | b |',
      '| - | - |',
      '| 1 | 2 |',
      '',
      tick.repeat(3) + 'js',
      'let a = 1;',
      tick.repeat(3),
      '',
      'Escaped \\* star and &amp; entity.',
    ].join('\n');
    const plain = renderToStaticMarkup(createElement(Markdown, { text }));
    for (let at = 1; at < text.length; at += 3) {
      const fade = [
        { from: Math.floor(at / 2), since: 1 },
        { from: at, since: 2 },
      ];
      const faded = renderToStaticMarkup(createElement(Markdown, { text, fade }));
      expect(unwrapped(faded), String(at)).toBe(plain);
    }
  });

  it('fades nothing when told nothing', () => {
    expect(renderToStaticMarkup(createElement(Markdown, { text: 'plain', fade: NO_FADE }))).not.toContain('fade-in');
  });
});
