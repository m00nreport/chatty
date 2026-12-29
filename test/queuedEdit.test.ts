import { describe, expect, it } from 'vitest';
import { draftFromSent, withoutSend } from '../webview-ui/src/session/queuedEdit';
import { cancelledSend, queuedAfter, takenSends } from '../webview-ui/src/session/sendQueue';
import { chipFromSent, composeMessage, type ImageChip } from '../webview-ui/src/attachments';
import { activeFileLine } from '../src/activeSelection';
import { withReply } from '../src/replyQuote';
import { reducePanelState } from '../webview-ui/src/session/panelState';
import { INITIAL_PANEL_STATE } from '../webview-ui/src/session/panelState';
import type { RawMessage } from '../webview-ui/src/session/types';

/**
 * Taking a queued send back into the composer. The CLI half is measured by
 * `scripts/probe-cancel-queued.mjs` and held in `sessionManager.test.ts`;
 * this is what the panel does with a yes.
 */
describe('a queued send taken back', () => {
  const bubble = (text: string, sendUuid?: string): RawMessage => ({
    type: 'user',
    parent_tool_use_id: null,
    message: { content: text },
    ...(sendUuid ? { sendUuid } : {}),
  });

  it('leaves the transcript without its bubble, and only that one', () => {
    const messages = [bubble('first', 'u-1'), { type: 'assistant' }, bubble('second', 'u-2')];
    expect(withoutSend(messages, 'u-2')).toEqual(messages.slice(0, 2));
    expect(withoutSend(messages, 'u-1')).toEqual(messages.slice(1));
  });

  it('is the same transcript when no bubble carries the uuid', () => {
    // A replayed bubble has no uuid at all and can never be the one.
    const messages = [bubble('replayed'), bubble('ours', 'u-1')];
    expect(withoutSend(messages, 'u-9')).toBe(messages);
  });

  it('goes back to the composer without the line the composer added itself', () => {
    // The open file's line is added on every send it is offered for, so put
    // back as text it would be there twice on the next one.
    const sent = composeMessage('why does this throw?', [], { path: 'src/app.ts', startLine: 3, endLine: 9 });
    expect(sent.text).toContain(activeFileLine({ path: 'src/app.ts', startLine: 3, endLine: 9 }));
    expect(draftFromSent(sent.text)).toEqual({ draft: 'why does this throw?' });
    const open = [activeFileLine({ path: 'my docs/notes.md' }), 'and this file?'].join('\n');
    expect(draftFromSent(open)).toEqual({ draft: 'and this file?' });
  });

  it('keeps what the person attached and wrote', () => {
    expect(draftFromSent('@src/a.ts\nline one\nline two')).toEqual({ draft: '@src/a.ts\nline one\nline two' });
  });

  it('puts a reply quote back in its strip rather than in the text', () => {
    const text = withReply('the part being answered', 'and what I said about it');
    expect(draftFromSent(text)).toEqual({ draft: 'and what I said about it', quote: 'the part being answered' });
  });

  it('turns a sent picture back into the chip it was sent from', () => {
    const chip: ImageChip = {
      kind: 'image',
      id: 'a0',
      name: 'shot.png',
      size: 6,
      mediaType: 'image/png',
      data: 'aGVsbG8h',
      width: 640,
      height: 480,
    };
    const [sent] = composeMessage('look', [chip]).previews;
    const back = chipFromSent(sent!);
    expect(back).toMatchObject({ kind: 'image', name: 'shot.png', mediaType: 'image/png', data: 'aGVsbG8h', width: 640, height: 480, size: 6 });
    expect(composeMessage('look', [back!]).images).toEqual(composeMessage('look', [chip]).images);
  });

  it('drops a picture it cannot send again', () => {
    expect(chipFromSent({ url: 'data:image/tiff;base64,AAAA', name: 'x.tiff', size: '' })).toBeUndefined();
    expect(chipFromSent({ url: 'https://example.com/x.png', name: 'x.png', size: '' })).toBeUndefined();
  });

  it('is read off the CLI saying cancelled, for each send it names', () => {
    // The frame `scripts/probe-cancel-queued.mjs` measured, as it arrived.
    const frame = { type: 'command_lifecycle', command_uuid: 'u-1', state: 'cancelled', uuid: 'f-1' };
    const none = new Set<string>();
    expect(cancelledSend(frame, none)).toBe('u-1');
    expect(queuedAfter(['u-1', 'u-2'], frame), 'and the badge goes with it').toEqual(['u-2']);
    for (const state of ['queued', 'started', 'completed']) {
      expect(cancelledSend({ ...frame, state }, none), state).toBeUndefined();
    }
    expect(cancelledSend({ type: 'command_lifecycle', state: 'cancelled' }, none)).toBeUndefined();
  });

  it('is not read off a Stop of the turn that was answering the send', () => {
    // As `scripts/probe-stop-lifecycle.mjs` measured it on CLI 2.1.354: a Stop
    // says `cancelled` about the message being answered, which stays in the
    // stored transcript. Its bubble was taken away. `waiting` is one
    // taken back with Edit or x (`probe-cancel-queued.mjs`): never started,
    // and the one that goes.
    const frame = (command_uuid: string, state: string) => ({ type: 'command_lifecycle', command_uuid, state });
    const taken = new Set<string>();
    const dropped: string[] = [];
    for (const message of [
      frame('answered', 'queued'),
      frame('answered', 'started'),
      frame('waiting', 'queued'),
      frame('waiting', 'cancelled'),
      frame('answered', 'cancelled'),
    ]) {
      takenSends(message).forEach((uuid) => taken.add(uuid));
      const uuid = cancelledSend(message, taken);
      if (uuid) {
        dropped.push(uuid);
      }
    }
    expect(dropped).toEqual(['waiting']);
  });

  it('reaches the composer as a refill, pictures and all', () => {
    const images = [{ url: 'data:image/png;base64,AAAA', name: 'a.png', size: '1×1' }];
    const once = reducePanelState(INITIAL_PANEL_STATE, { kind: 'refill', text: 'again', images });
    expect(once.prefill).toEqual({ text: 'again', tick: 1, images });
    const twice = reducePanelState(once, { kind: 'refill', text: 'again' });
    expect(twice.prefill, 'the same words twice is still two requests').toEqual({ text: 'again', tick: 2 });
  });
});
