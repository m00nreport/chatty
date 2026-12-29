import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Markdown } from '../webview-ui/src/components/Markdown';

/**
 * react-markdown hands every custom component its syntax-tree `node`. Spread
 * onto the element with the rest of the props, it became a DOM attribute on
 * every inline code span: `<code node="[object Object]">`, seen in
 * `scripts/probe-long-session.mjs` on 2026-11-01.
 */
describe('inline code carries no syntax-tree attribute', () => {
  it('for an ordinary span and for one that looks like a path', () => {
    const html = renderToStaticMarkup(
      createElement(Markdown, { text: 'Run `npm test`, then open `src/types.ts:12`.' })
    );
    expect(html).toContain('<code');
    expect(html).not.toContain('node=');
    expect(html).not.toContain('[object Object]');
  });
});
