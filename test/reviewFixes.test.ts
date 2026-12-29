import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { revealLimit } from '../webview-ui/src/session/revealLimit';
import { settleSlack, type BottomSlack } from '../webview-ui/src/bottomSlack';
import { EMPTY_WINDOW, nextWindow, windowGeneration } from '../webview-ui/src/session/transcriptWindow';
import { takenSends } from '../webview-ui/src/session/sendQueue';
import { workSummary } from '../webview-ui/src/session/workSummary';
import type { WorkItem } from '../webview-ui/src/session/reducer/grouping';
import { createStreamBuffer } from '../webview-ui/src/session/streamBuffer';
import { buildSessionView, groupForDisplay, workWindows } from '../webview-ui/src/session/reducer';
import { joinedTakenBack, withoutSend } from '../webview-ui/src/session/queuedEdit';
import { withReply } from '../src/replyQuote';
import type { ContentItem, RawMessage } from '../webview-ui/src/session/types';

/** What the review of 6098ac5..HEAD found, held so it does not come back. */
describe('the review of 6098ac5..HEAD', () => {
  it('does not hang on a long run of # in the reply', () => {
    // A banner in a code block. The old pattern took ~1.9x longer for every
    // extra #: 27ms at 22, hours at 40.
    const text = 'Setup:\n\n' + '#'.repeat(40) + ' Setup';
    const started = performance.now();
    revealLimit(text);
    revealLimit('#'.repeat(5000) + ' x');
    expect(performance.now() - started).toBeLessThan(50);
  });

  it('still holds a line of nothing but markers', () => {
    for (const line of ['### ', '####### ', '- # > ', '1. ']) {
      expect(revealLimit('Intro.\n\n' + line), line).toBe('Intro.\n\n'.length);
    }
  });

  describe('a reply the turn ended inside', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('shows the tail the pacer was holding once flushed', () => {
      const out = createStreamBuffer(() => 0, revealLimit);
      out.push('Run it with `--for');
      for (let i = 0; i < 50 && vi.getTimerCount() > 0; i += 1) {
        vi.runOnlyPendingTimers();
      }
      expect(out.read()).toBe('Run it with ');
      out.flush();
      expect(out.read()).toBe('Run it with `--for');
    });
  });

  it('keeps every other row\'s key when a queued send is taken back', () => {
    const user = (text: string, sendUuid?: string): RawMessage => ({
      type: 'user',
      parent_tool_use_id: null,
      message: { content: text },
      ...(sendUuid ? { sendUuid } : {}),
    });
    const reply = (id: string, text: string): RawMessage => ({
      type: 'assistant',
      parent_tool_use_id: null,
      message: { id, content: [{ type: 'thinking', thinking: 'hmm' }, { type: 'text', text }] },
    });
    const messages = [user('first'), reply('a1', 'one'), user('queued', 'u-1'), reply('a2', 'two')];
    const ids = (list: RawMessage[]) =>
      buildSessionView(list).main.filter((item) => item.kind !== 'user').map((item) => item.id);
    expect(ids(withoutSend(messages, 'u-1'))).toEqual(ids(messages));
  });

  it('keys a work window by its first call, not by a counter that restarts', () => {
    const items: ContentItem[] = [
      { kind: 'user', id: 'i0', text: 'go' },
      { kind: 'thinking', id: 'i1', text: 'hmm' },
      { kind: 'tool', id: 'toolu_1', name: 'Read', summary: 'a', detail: 'a', status: 'done' },
      { kind: 'tool', id: 'toolu_2', name: 'Bash', summary: 'b', detail: 'b', status: 'done' },
    ];
    const node = workWindows(items, false).find((n) => n.kind === 'work');
    expect(node?.id).toBe('work-toolu_1');
  });

  it('keeps a web call out of a run before its sources arrive', () => {
    const tool = (id: string, name: string): ContentItem => ({ kind: 'tool', id, name, summary: '', detail: '', status: 'running' });
    const kinds = groupForDisplay([tool('t1', 'Read'), tool('t2', 'Read'), tool('t3', 'WebSearch'), tool('t4', 'Read')]).map((n) => n.kind);
    expect(kinds).toEqual(['toolGroup', 'tool', 'tool']);
  });
});

/** What the second review of the same range found. */
describe('the second review of 6098ac5..HEAD', () => {
  const user = (id: string, sendUuid?: string): ContentItem =>
    ({ kind: 'user', id, text: 'more', ...(sendUuid ? { sendUuid } : {}) }) as ContentItem;
  const call = (id: string, status: 'running' | 'done' = 'done', name = 'Bash'): ContentItem => ({
    kind: 'tool',
    id,
    name,
    summary: id,
    detail: id,
    status,
  });

  it('keeps the window live under a message still waiting in the queue', () => {
    const items = [user('u0'), call('t1'), call('t2', 'running'), user('send-q', 'q')];
    const live = (queued: string[]) =>
      workWindows(items, true, queued).some((node) => node.kind === 'work' && node.live);
    expect(live(['q'])).toBe(true);
    // Once the CLI has taken it, the turn is answering it: the work above is done.
    expect(live([])).toBe(false);
  });

  it('says a folded window still has a call running', () => {
    expect(workSummary([call('t1'), call('t2', 'running')] as WorkItem[], new Set(['t2']))).toBe('Ran 2 commands - 1 running');
  });

  it('counts blocks again when the grouping changes', () => {
    const before = nextWindow(EMPTY_WINDOW, 450, windowGeneration(0, false), true);
    const kept = nextWindow({ ...before, start: 300 }, 150, windowGeneration(0, true), true);
    expect(kept.start).toBe(0);
  });

  it('forgets the words of a send only when a frame says it was taken', () => {
    const frame = (state: string) => ({ type: 'command_lifecycle', command_uuid: 'u-1', state }) as RawMessage;
    expect(takenSends(frame('started'))).toEqual(['u-1']);
    expect(takenSends(frame('completed'))).toEqual(['u-1']);
    expect(takenSends(frame('queued'))).toEqual([]);
    expect(takenSends(frame('cancelled'))).toEqual([]);
  });

  it('puts a whole dropped batch back, not only its last send', () => {
    const image = { mediaType: 'image/png', data: 'x' } as never;
    expect(joinedTakenBack([{ text: 'first' }, { text: '' , images: [image] }, { text: 'third' }])).toEqual({
      text: 'first\n\nthird',
      images: [image],
    });
  });

  it('gives one send its quote back, and keeps each of several in its own text', () => {
    const one = withReply('the upload path', 'why here?');
    expect(joinedTakenBack([{ text: one }])).toEqual({ text: 'why here?', quote: 'the upload path' });
    const two = withReply('the quota check', 'and this?');
    const both = joinedTakenBack([{ text: one }, { text: two }]);
    expect(both.quote).toBeUndefined();
    expect(both.text).toContain('the upload path');
    expect(both.text).toContain('the quota check');
  });

  it('reads a delimiter row padded with thousands of spaces at once', () => {
    const padded = '| a | b |\n|-' + ' '.repeat(20000) + 'x\n| 1';
    const started = Date.now();
    revealLimit(padded);
    expect(Date.now() - started).toBeLessThan(50);
    const table = '| a | b |\n|---|---|   \n| 1 | 2';
    expect(revealLimit(table)).toBe(table.indexOf('| 1'));
  });

  it('holds the transcript still through the row above when its last row goes', () => {
    const row = (top: number, connected = true) => ({
      isConnected: connected,
      top,
      getBoundingClientRect() {
        return { top: this.top };
      },
    });
    const gone = row(400, false);
    const above = row(100);
    const stream = { clientHeight: 800, getBoundingClientRect: () => ({ top: 0 }) };
    const spacer = { style: { height: '0px' } };
    const state = { px: 0, anchor: { el: gone, y: 400, above: { el: above, y: 100 } } } as never as BottomSlack;
    above.top = 150;
    expect(settleSlack(state, stream as never, spacer as never)).toBe(true);
    expect(state.px).toBe(50);
  });
});
