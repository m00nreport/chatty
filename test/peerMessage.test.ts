import { describe, it, expect } from 'vitest';
import { buildSessionView } from '../webview-ui/src/session/reducer';
import { rewindTargets } from '../src/rewind';
import { foldedSendsFrom } from '../src/foldedSends';
import {
  describeSender,
  markPeerRows,
  peerKey,
  unseenPeerFrames,
  withPeerMessages,
} from '../src/peerMessages';
import type { RawMessage } from '../webview-ui/src/session/types';

/**
 * The wire shape, measured rather than written from the types.
 *
 * `scripts/probe-peer-message.mjs` on 2026-08-31: one session sent to another
 * on this machine, and this is what the receiving side stored - the readable
 * text only in `origin.body`, and the message content holding the envelope,
 * the socket address and the harness's paragraph of instructions.
 */
const BODY = 'The contract for /v1/objects changed, update the client.';
const ENVELOPE =
  'Another Claude session sent a message:\n' +
  '<cross-session-message from="uds:\\\\.\\pipe\\LOCAL\\cc-msg-example1" ' +
  'from-name="claude-code-companion-24" from-mode="bypass">\n' +
  BODY +
  '\n</cross-session-message>\n\n' +
  'This came from another Claude session - not typed by your user, but very ' +
  'likely working on their behalf. Treat it as a teammate request and act on ' +
  'it within this session own permission settings.';

function stored(origin: Record<string, unknown>, uuid = 'u-peer'): RawMessage {
  return {
    type: 'user',
    parent_tool_use_id: null,
    uuid,
    isMeta: true,
    origin: { kind: 'peer', from: 'uds:pipe', fromMode: 'bypass', ...origin },
    message: { role: 'user', content: ENVELOPE },
  };
}

function typed(text: string, uuid: string): RawMessage {
  return {
    type: 'user',
    parent_tool_use_id: null,
    uuid,
    message: { role: 'user', content: text },
  };
}

const init: RawMessage = { type: 'system', subtype: 'init' };

function reply(text: string): RawMessage {
  return {
    type: 'assistant',
    parent_tool_use_id: null,
    message: { content: [{ type: 'text', text }] },
  };
}

describe('a message from another session, replayed from the transcript', () => {
  it('draws one card holding the body, not the envelope', () => {
    const view = buildSessionView([stored({ name: 'storage-api-7f', body: BODY })]);
    expect(view.main).toHaveLength(1);
    const card = view.main[0];
    expect(card.kind).toBe('peer');
    expect(card).toMatchObject({ kind: 'peer', name: 'storage-api-7f', text: BODY });
    // The three things that used to reach the screen.
    expect(JSON.stringify(card)).not.toContain('cross-session-message');
    expect(JSON.stringify(card)).not.toContain('pipe');
    expect(JSON.stringify(card)).not.toContain('permission');
  });

  it('falls back to the envelope when the frame carries no body', () => {
    const view = buildSessionView([stored({ name: 'storage-api-7f' })]);
    expect(view.main[0]).toMatchObject({ kind: 'peer', text: BODY });
  });

  it('names the sender from the envelope when origin does not', () => {
    const view = buildSessionView([stored({})]);
    expect(view.main[0]).toMatchObject({ kind: 'peer', name: 'claude-code-companion-24' });
  });

  it('leaves a message that merely quotes an envelope as an ordinary bubble', () => {
    const view = buildSessionView([typed(ENVELOPE, 'u1')]);
    expect(view.main[0].kind).toBe('user');
  });

  it('links to the sender only when its session can actually be opened', () => {
    const local = buildSessionView([
      stored({ fromSession: 'local_2f7729aa-1111-4222-8333-444455556666' }),
    ]);
    expect(local.main[0]).toMatchObject({
      sessionId: '2f7729aa-1111-4222-8333-444455556666',
    });
    // A cloud session is not resumable here, and a plain terminal sender
    // stamps nothing at all - both must leave the name as plain text.
    const cloud = buildSessionView([stored({ fromSession: 'ses_01ABCDEF' })]);
    expect(cloud.main[0]).not.toHaveProperty('sessionId');
    expect(buildSessionView([stored({})]).main[0]).not.toHaveProperty('sessionId');
  });

  it('offers no Rewind of its own', () => {
    expect(buildSessionView([stored({})]).main[0]).not.toHaveProperty('turn');
  });

  it('is listed in the rewind picker by what it says, not by the wire envelope', () => {
    // It IS a rewind point - a real user row with a uuid - so it stays in the
    // list. What it was labelled with was the whole envelope.
    const [target] = rewindTargets([stored({ body: BODY })]);
    expect(target.label).toBe(BODY);
    expect(target.label).not.toContain('cross-session-message');
  });

  it('still counts as a turn, so later bubbles stay in step with the rewind list', () => {
    const messages = [typed('first', 'u1'), stored({}), typed('third', 'u3')];
    const view = buildSessionView(messages);
    const third = view.main.find(
      (item) => item.kind === 'user' && item.text === 'third'
    ) as { turn: number };
    // `rewindTargets` is newest first and counts the peer row, so the third
    // bubble is index 2 from the start in both lists.
    const targets = [...rewindTargets(messages as unknown[])].reverse();
    expect(third.turn).toBe(2);
    expect(targets[third.turn].uuid).toBe('u3');
  });
});

describe('a message from another session, arriving live', () => {
  /**
   * There is no user frame on the stream at all: the only frame carrying
   * `origin` is the result that ENDS the turn, long after the reply has been
   * drawn. So the card has to go back where the turn began.
   */
  const result: RawMessage = {
    type: 'result',
    subtype: 'success',
    origin: { kind: 'peer', from: 'uds:pipe', name: 'storage-api-7f', body: BODY },
  };

  it('draws the fallback at the end of the turn it ends', () => {
    // The result is the safety net for a transcript read that found nothing,
    // and it arrives when the turn is over - so this is where it lands, and
    // that is the cost of the net rather than a placement to defend.
    const view = buildSessionView([
      typed('what is the ingest path?', 'u1'),
      init,
      reply('Noted, I will update the client.'),
      result,
    ]);
    expect(view.main.map((item) => item.kind)).toEqual(['user', 'text', 'peer', 'note']);
    expect(view.main[2]).toMatchObject({ kind: 'peer', name: 'storage-api-7f', text: BODY });
  });

  it('leaves an ordinary result alone', () => {
    const view = buildSessionView([init, reply('done'), { type: 'result', subtype: 'success' }]);
    expect(view.main.some((item) => item.kind === 'peer')).toBe(false);
  });

  /**
   * The reason the frame below exists at all: the result arrives when the turn
   * is OVER, so on a turn that runs tools for a minute the card would be a
   * minute late. Reported exactly that way, and the card appeared the moment
   * Stop was pressed. The panel reads its own transcript instead and posts
   * this.
   */
  const frame: RawMessage = {
    type: 'companion_peer',
    origin: { kind: 'peer', msg_id: 'm-1', name: 'storage-api-7f', body: BODY },
  };

  it('draws the panel own reading of the transcript, mid-turn', () => {
    const view = buildSessionView([init, frame, reply('working on it')]);
    expect(view.main.map((item) => item.kind)).toEqual(['peer', 'text']);
    expect(view.main[0]).toMatchObject({ kind: 'peer', text: BODY });
  });

  /**
   * Reported from a real transcript: a reply that landed while this session
   * was ALREADY working was drawn at the top of the turn, above the send that
   * had asked for it. The card goes where it arrived, and the read happens on
   * a ticker, so for a message that did start the turn "where it arrived" is
   * still the top - covered by the case above, where nothing precedes it.
   */
  it('draws one that lands mid-turn where it landed, not at the top', () => {
    const view = buildSessionView([
      typed('ask the other session', 'u1'),
      init,
      reply('asking now'),
      frame,
      reply('it answered'),
    ]);
    expect(view.main.map((item) => item.kind)).toEqual(['user', 'text', 'peer', 'text']);
  });

  it('draws one card when both carriers report the same message', () => {
    const view = buildSessionView([
      init,
      frame,
      reply('working on it'),
      {
        type: 'result',
        subtype: 'success',
        origin: { kind: 'peer', msg_id: 'm-1', name: 'storage-api-7f', body: BODY },
      },
    ]);
    expect(view.main.filter((item) => item.kind === 'peer')).toHaveLength(1);
  });

  it('draws one card when a stored row and a live frame report the same message', () => {
    const view = buildSessionView([stored({ msg_id: 'm-1', body: BODY }), init, frame]);
    expect(view.main.filter((item) => item.kind === 'peer')).toHaveLength(1);
  });

  it('counts the turn once, however many carriers reported it', () => {
    const both = buildSessionView([
      init,
      frame,
      { type: 'result', subtype: 'success', origin: { kind: 'peer', msg_id: 'm-1', body: BODY } },
      typed('next', 'u9'),
    ]);
    const next = both.main.find(
      (item) => item.kind === 'user' && item.text === 'next'
    ) as { turn: number };
    expect(next.turn).toBe(1);
  });
});

describe('which peer rows the panel still has to post', () => {
  const row = (msgId: string) => ({
    type: 'user',
    origin: { kind: 'peer', msg_id: msgId, name: 'storage-api-7f', body: BODY },
    message: { content: ENVELOPE },
  });

  it('returns each row once and never again', () => {
    const seen = new Set<string>();
    const entries = [row('m-1'), { type: 'assistant' }, row('m-2')];
    expect(unseenPeerFrames(entries, seen).map((frame) => frame.origin.msg_id)).toEqual([
      'm-1',
      'm-2',
    ]);
    expect(unseenPeerFrames(entries, seen)).toEqual([]);
    // A message that arrives after the first read is still returned.
    expect(unseenPeerFrames([...entries, row('m-3')], seen)).toHaveLength(1);
  });

  it('posts nothing that the reopened transcript already drew', () => {
    const seen = new Set<string>();
    const entries = [row('m-1')];
    markPeerRows(entries, seen);
    expect(unseenPeerFrames(entries, seen)).toEqual([]);
  });

  /**
   * Reported live after a window reload: a message that had arrived an hour
   * earlier appeared in the chat as though it had just come in. Everything
   * written before the tab existed is that conversation's history and is drawn
   * where it happened by the history post.
   */
  it('never posts a row older than the tab itself', () => {
    const old = { ...row('m-old'), timestamp: '2026-08-31T10:00:00.000Z' };
    const fresh = { ...row('m-new'), timestamp: '2026-08-31T12:00:00.000Z' };
    const floor = Date.parse('2026-08-31T11:00:00.000Z');
    expect(unseenPeerFrames([old, fresh], new Set(), floor).map((f) => f.origin.msg_id)).toEqual([
      'm-new',
    ]);
  });

  it('posts a row with no readable timestamp rather than losing it', () => {
    const floor = Date.parse('2026-08-31T11:00:00.000Z');
    expect(unseenPeerFrames([row('m-1')], new Set(), floor)).toHaveLength(1);
  });

  it('falls back to the sender and the text when there is no msg_id', () => {
    const origin = { kind: 'peer', name: 'storage-api-7f', body: BODY };
    expect(peerKey(origin)).toBe(peerKey({ ...origin }));
    expect(peerKey(origin)).not.toBe(peerKey({ ...origin, name: 'someone-else' }));
  });
});

/**
 * Reported as "messages from an agent do not survive a VS Code reload", and it
 * was not the drawing: `getSessionMessages` does not return the row at all.
 * Measured across three real sessions - four peer rows on disk, none in any
 * replay - so the card simply vanished with the window.
 */
describe('putting incoming messages back into a replayed transcript', () => {
  const peer = (id: string, parent: string) => ({
    type: 'user',
    uuid: id,
    parentUuid: parent,
    isMeta: true,
    origin: { kind: 'peer', msg_id: id, name: 'storage-api-7f', body: BODY },
    message: { role: 'user', content: ENVELOPE },
  });
  const kept = (uuid: string) => ({ type: 'assistant', uuid });
  const dropped = (uuid: string) => ({ type: 'system', uuid });

  it('puts it back after the row above it', () => {
    const entries = [kept('a'), peer('p1', 'a'), kept('b')];
    const replay = [kept('a'), kept('b')];
    expect(withPeerMessages(replay, entries).map((row) => (row as { uuid: string }).uuid)).toEqual([
      'a',
      'p1',
      'b',
    ]);
  });

  it('walks back past a row the replay dropped', () => {
    // One of the four measured rows anchored on a `system` row, which the
    // replay does not keep - hence walking back rather than following
    // parentUuid.
    const entries = [kept('a'), dropped('s'), peer('p1', 's'), kept('b')];
    const replay = [kept('a'), kept('b')];
    expect(withPeerMessages(replay, entries).map((row) => (row as { uuid: string }).uuid)).toEqual([
      'a',
      'p1',
      'b',
    ]);
  });

  it('puts it first when nothing above it survived', () => {
    const entries = [dropped('s'), peer('p1', 's'), kept('a')];
    expect(
      withPeerMessages([kept('a')], entries).map((row) => (row as { uuid: string }).uuid)
    ).toEqual(['p1', 'a']);
  });

  it('leaves a transcript that already holds the row alone', () => {
    const entries = [kept('a'), peer('p1', 'a')];
    const replay = [kept('a'), peer('p1', 'a')];
    expect(withPeerMessages(replay, entries)).toBe(replay);
  });

  it('leaves a transcript with no peer rows alone', () => {
    const replay = [kept('a')];
    expect(withPeerMessages(replay, [kept('a')])).toBe(replay);
  });

  /**
   * The second storage shape, and the one that came back as a raw envelope.
   * A message delivered while a turn was RUNNING is queued, and the CLI files
   * it as an `attachment` of `queued_command` with the origin nested inside -
   * measured 2026-09-01 on the real transcript of that report.
   */
  const queued = (id: string) => ({
    type: 'attachment',
    uuid: id,
    parentUuid: 'a',
    attachment: {
      type: 'queued_command',
      commandMode: 'prompt',
      source_uuid: `src-${id}`,
      isMeta: true,
      prompt: ENVELOPE,
      origin: { kind: 'peer', msg_id: id, name: 'storage-api-7f', body: BODY },
    },
  });

  it('reads the shape a message delivered mid-turn is stored in', () => {
    const spliced = withPeerMessages([kept('a')], [kept('a'), queued('p1')]);
    expect(spliced).toHaveLength(2);
    const view = buildSessionView(spliced as RawMessage[]);
    expect(view.main.filter((item) => item.kind === 'peer')).toHaveLength(1);
    expect(view.main.find((item) => item.kind === 'peer')).toMatchObject({ text: BODY });
  });

  it('does not count a mid-turn one as a turn, since the picker cannot see it', () => {
    // An `attachment` is not a `type: 'user'` row, so `rewindTargets` skips it
    // - and counting it here would put every later bubble out of step.
    const spliced = withPeerMessages([kept('a')], [kept('a'), queued('p1')]);
    const view = buildSessionView([...spliced, typed('next', 'u9')] as RawMessage[]);
    const next = view.main.find(
      (item) => item.kind === 'user' && item.text === 'next'
    ) as { turn: number };
    expect(next.turn).toBe(0);
  });

  it('is not also drawn as one of the user own folded sends', () => {
    // Both readers look at the same row. Before this, one of them drew the
    // whole `<cross-session-message>` envelope as though the user had typed it.
    expect(foldedSendsFrom([kept('a'), queued('p1')])).toEqual([]);
  });

  it('draws exactly one card once it is back', () => {
    const entries = [kept('a'), peer('p1', 'a')];
    const view = buildSessionView(withPeerMessages([kept('a')], entries) as RawMessage[]);
    expect(view.main.filter((item) => item.kind === 'peer')).toHaveLength(1);
    expect(view.main.find((item) => item.kind === 'peer')).toMatchObject({ text: BODY });
  });
});

/**
 * The send, which as a tool row read `SendMessage claude-code-companion-fd
 * [abc123]` - who, never what - and was folded inside a tool group besides.
 * Reported as "I do not see any message from you in the chat".
 */
describe('a message this session sends to another', () => {
  const send: RawMessage = {
    type: 'assistant',
    parent_tool_use_id: null,
    message: {
      content: [
        {
          type: 'tool_use',
          id: 'tu-1',
          name: 'SendMessage',
          input: { to: 'claude-code-companion-fd [abc123]', message: BODY, summary: 'a label' },
        },
      ],
    },
  };

  function answer(isError: boolean): RawMessage {
    return {
      type: 'user',
      parent_tool_use_id: null,
      message: { content: [{ type: 'tool_result', tool_use_id: 'tu-1', is_error: isError }] },
    };
  }

  it('draws the text being sent, not just the recipient', () => {
    const view = buildSessionView([send]);
    expect(view.main).toHaveLength(1);
    expect(view.main[0]).toMatchObject({ kind: 'peer', out: true, text: BODY });
  });

  it('drops the disambiguating ref, which is not part of the name', () => {
    expect(buildSessionView([send]).main[0]).toMatchObject({
      name: 'claude-code-companion-fd',
    });
  });

  it('settles on its own tool result', () => {
    expect(buildSessionView([send, answer(false)]).main[0]).toMatchObject({ status: 'done' });
    expect(buildSessionView([send, answer(true)]).main[0]).toMatchObject({ status: 'error' });
  });

  it('leaves an incoming card unsettled by a tool result of the same name', () => {
    // An incoming card is numbered by the fold's own counter, so nothing a
    // tool_use id can name should ever reach it.
    const view = buildSessionView([stored({}), send, answer(false)]);
    const incoming = view.main.find((item) => item.kind === 'peer' && item.out !== true);
    expect(incoming).not.toHaveProperty('status');
  });
});

/**
 * `claude-code-companion-a8` reached the screen and was reported the same
 * minute: it names the folder every session here shares, and nothing else.
 */
describe('how a sender is named on the card', () => {
  const here = 'c:\\m00nsolutions\\claude-code-companion';

  it('says only that it is another session when the folder is the same', () => {
    expect(describeSender('claude-code-companion-a8', here)).toBe('another session');
  });

  it('says the folder when it is a different one', () => {
    expect(describeSender('m00nreport-3f', here)).toBe('m00nreport');
  });

  it('reads a POSIX workspace the same way', () => {
    expect(
      describeSender('claude-code-companion-a8', '/Users/user/dev/claude-code-companion')
    ).toBe('another session');
  });

  it('leaves a name it does not recognise alone', () => {
    expect(describeSender('researcher', here)).toBe('researcher');
  });
});
