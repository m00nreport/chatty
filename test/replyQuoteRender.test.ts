import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ChipRow } from '../webview-ui/src/components/Composer/ChipRow';
import { ContentItemList } from '../webview-ui/src/components/ContentItems';
import { withReply } from '../src/replyQuote';
import type { ContentItem } from '../webview-ui/src/session/types';

const noop = () => {};
const row = (quote: string | undefined) =>
  renderToStaticMarkup(
    createElement(ChipRow, {
      chips: [],
      offered: undefined,
      quote,
      onDropQuote: noop,
      onDismiss: noop,
      onRemove: noop,
      onView: noop,
      onClear: noop,
    })
  );

describe('the quote pill above the input', () => {
  it('is drawn when the quote is all there is', () => {
    expect(row('the line')).toContain('chip-quote');
  });

  it('reads on one line and holds the whole quote on hover', () => {
    const html = row('first\n\nsecond');
    expect(html).toContain('>first second<');
    expect(html).toContain('data-tooltip="first\n\nsecond"');
  });

  it('can be taken away', () => {
    expect(row('the line')).toContain('aria-label="Remove the quote"');
  });

  it('is not there without a quote', () => {
    expect(row(undefined)).toBe('');
  });
});

const list = (items: ContentItem[], depth = 0) =>
  renderToStaticMarkup(createElement(ContentItemList, { items, depth }));

describe('where Reply is offered', () => {
  it('on a reply in the conversation itself', () => {
    expect(list([{ kind: 'text', id: 't1', text: 'an answer' }])).toContain('data-reply-source');
  });

  it('not on what a subagent wrote, which the main session never said', () => {
    expect(list([{ kind: 'text', id: 't1', text: 'an answer' }], 1)).not.toContain('data-reply-source');
  });
});

describe('a sent reply in the transcript', () => {
  const bubble = list([{ kind: 'user', id: 'u1', text: withReply('the line', 'why?') }]);

  it('draws the quote apart from the message', () => {
    expect(bubble).toMatch(/class="turn-user-quote"[^>]*>the line</);
    expect(bubble).toContain('why?');
  });

  it('does not show the Markdown it was sent as', () => {
    expect(bubble).not.toContain('&gt; the line');
  });

  it('draws a quote sent on its own as the strip alone', () => {
    const alone = list([{ kind: 'user', id: 'u1', text: withReply('the line', '') }]);
    expect(alone).toContain('turn-user-quote-alone');
    expect(alone).not.toContain('&gt; the line');
  });

  it('leaves a message with no quote as it was', () => {
    expect(list([{ kind: 'user', id: 'u1', text: 'just this' }])).not.toContain('turn-user-quote');
  });
});
