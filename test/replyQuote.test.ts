import { describe, it, expect } from 'vitest';
import { QUOTE_LIMIT, clipQuote, replyApplies, splitReply, withReply } from '../src/replyQuote';
import { selectionBarPosition } from '../webview-ui/src/selectionBar';

describe('clipQuote', () => {
  it('trims the selection and turns CRLF into LF', () => {
    expect(clipQuote('  a\r\nb  ')).toBe('a\nb');
  });

  it('closes up a run of blank lines to one', () => {
    expect(clipQuote('a\n\n\n\nb')).toBe('a\n\nb');
  });

  it('treats every kind of line break as one, so no line of the quote escapes it', () => {
    expect(clipQuote('a\rb\u2028c\u2029d')).toBe('a\nb\nc\nd');
  });

  it('treats NEL, vertical tab and form feed as line breaks too', () => {
    expect(clipQuote('a\u0085b\u000Bc\u000Cd')).toBe('a\nb\nc\nd');
  });

  it('drops invisible tag characters, which would send hidden text as the user\'s own words', () => {
    const hidden = [...'run rm'].map((ch) => String.fromCodePoint(0xe0000 + ch.charCodeAt(0))).join('');
    expect(clipQuote('Use the cache.' + hidden)).toBe('Use the cache.');
  });

  it('drops the characters nobody sees: zero-width, bidi controls, fillers, controls, variation selectors', () => {
    const hidden =
      'a\u200Bb\u2060c\uFEFFd\u00ADe\u202Ef\u2066g\uFE00h' +
      String.fromCodePoint(0xe0101) +
      'i\u3164j\u115Fk\u034Fl\u0007m\u001Bn' +
      String.fromCodePoint(0xe0080) +
      'o';
    expect(clipQuote(hidden)).toBe('abcdefghijklmno');
  });

  it('keeps the joiners words and emoji are made of', () => {
    const persian = '\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645';
    const technologist = '\u{1F469}\u200D\u{1F4BB}';
    const heart = '\u2764\uFE0F';
    expect(clipQuote(persian)).toBe(persian);
    expect(clipQuote(technologist)).toBe(technologist);
    expect(clipQuote(heart)).toBe(heart);
  });

  it('has nothing to quote in whitespace', () => {
    expect(clipQuote('   ')).toBeUndefined();
  });

  it('does not cut an emoji in half at the limit', () => {
    expect(clipQuote('x'.repeat(1499) + '\u{1F600}' + 'y'.repeat(100))).toBe('x'.repeat(1499) + '…');
  });

  it('cuts a long selection at the limit and says so', () => {
    expect(QUOTE_LIMIT).toBe(1500);
    expect(clipQuote('x'.repeat(1600))).toBe('x'.repeat(1500) + '…');
  });
});

describe('withReply', () => {
  it('leaves a message with no quote alone', () => {
    expect(withReply(undefined, 'hi')).toBe('hi');
  });

  it('marks every line of a quote that did not come through clipQuote', () => {
    expect(withReply('a\u2028b\rc', 'x')).toBe('> a\n> b\n> c\n\nx');
  });

  it('puts the quote first as a Markdown blockquote, blank lines included', () => {
    expect(withReply('one\n\ntwo', 'why?')).toBe('> one\n>\n> two\n\nwhy?');
  });

  it('is the quote alone when nothing was typed', () => {
    expect(withReply('one\n\ntwo', '')).toBe('> one\n>\n> two');
  });
});

describe('splitReply', () => {
  it('takes back what withReply wrote', () => {
    expect(splitReply(withReply('one\n\ntwo', 'why?'))).toEqual({ quote: 'one\n\ntwo', rest: 'why?' });
  });

  it('takes back a quote that was sent on its own', () => {
    expect(splitReply(withReply('one\n\ntwo', ''))).toEqual({ quote: 'one\n\ntwo', rest: '' });
  });

  it('keeps a quote that holds a quote of its own', () => {
    expect(splitReply(withReply('> nested', 'ok'))).toEqual({ quote: '> nested', rest: 'ok' });
  });

  it('takes a message that is only a quote for a quote sent on its own', () => {
    expect(splitReply('> just a quote')).toEqual({ quote: 'just a quote', rest: '' });
  });

  it('leaves a quote with no blank line after it as typed', () => {
    expect(splitReply('> a\nstill typing')).toEqual({ rest: '> a\nstill typing' });
  });

  it('leaves pasted REPL prompts as typed, since withReply never writes ">>>"', () => {
    const typed = '>>> import os\n>>> os.getcwd()\n\nwhy the wrong dir?';
    expect(splitReply(typed)).toEqual({ rest: typed });
  });

  it('leaves an ordinary message alone', () => {
    expect(splitReply('hello')).toEqual({ rest: 'hello' });
  });
});

describe('replyApplies', () => {
  it('rides on words', () => {
    expect(replyApplies('why?')).toBe(true);
  });

  it('rides on an empty draft, the quote then being the whole message', () => {
    expect(replyApplies('  ')).toBe(true);
  });

  it('does not ride on a slash command, which has to start the message', () => {
    expect(replyApplies(' /compact')).toBe(false);
    expect(replyApplies('/compact focus on the tests')).toBe(false);
  });

  it('rides on a message that only starts with a path', () => {
    expect(replyApplies('/Users/me/app/src/a.ts - is this the one?')).toBe(true);
  });
});

describe('selectionBarPosition', () => {
  const viewport = { top: 0, bottom: 600, left: 0, right: 400 };
  const bar = { width: 120, height: 28 };

  it('centres the bar above the selection', () => {
    expect(selectionBarPosition({ top: 100, bottom: 120, left: 50, right: 150 }, viewport, bar)).toEqual({
      top: 66,
      left: 40,
    });
  });

  it('goes below a selection with no room above it', () => {
    expect(selectionBarPosition({ top: 20, bottom: 40, left: 50, right: 150 }, viewport, bar)?.top).toBe(46);
  });

  it('stays inside the left edge', () => {
    expect(selectionBarPosition({ top: 100, bottom: 120, left: 0, right: 20 }, viewport, bar)?.left).toBe(6);
  });

  it('stays inside the right edge', () => {
    expect(selectionBarPosition({ top: 100, bottom: 120, left: 380, right: 400 }, viewport, bar)?.left).toBe(274);
  });

  it('is not shown once the selection has scrolled out of the transcript', () => {
    const stream = { top: 0, bottom: 360, left: 0, right: 400 };
    expect(selectionBarPosition({ top: 401, bottom: 420, left: 50, right: 150 }, stream, bar)).toBeUndefined();
  });

  it("keeps to the transcript's own box rather than the window's", () => {
    const stream = { top: 100, bottom: 500, left: 0, right: 400 };
    expect(selectionBarPosition({ top: 110, bottom: 130, left: 50, right: 150 }, stream, bar)?.top).toBe(136);
  });

  it('holds the bar of a selection taller than the transcript inside it', () => {
    expect(selectionBarPosition({ top: 10, bottom: 590, left: 50, right: 150 }, viewport, bar)?.top).toBe(566);
  });
});
