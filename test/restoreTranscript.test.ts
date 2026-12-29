import { describe, it, expect } from 'vitest';
import { restoreTranscript } from '../src/restoreTranscript';
import { PEER_KIND } from '../src/peerMessages';
import { buildSessionView } from '../webview-ui/src/session/reducer';
import type { RawMessage } from '../webview-ui/src/session/types';

/**
 * The restorers in one order, which is the only part of them nothing else can
 * hold: each is pure and tested alone, and the rule that the api_error splice
 * runs first lived in a comment at a call site the unit suite cannot reach.
 *
 * The row that proves it is a peer message ON the orphaned branch - the one
 * place two of them could both claim a row.
 */

type Row = Record<string, unknown>;

const user = (uuid: string, parentUuid: string | null, content: unknown): Row => ({
  type: 'user',
  uuid,
  parentUuid,
  sessionId: 's1',
  message: { role: 'user', content },
});

const assistant = (uuid: string, parentUuid: string, content: unknown[]): Row => ({
  type: 'assistant',
  uuid,
  parentUuid,
  sessionId: 's1',
  message: { role: 'assistant', content },
});

describe('restoreTranscript', () => {
  const u1 = user('u1', null, 'go');
  const a1 = assistant('a1', 'u1', [{ type: 'tool_use', id: 't1', name: 'Bash' }]);
  const u2 = user('u2', 'a1', [{ type: 'tool_result', tool_use_id: 't1' }]);
  // On the branch the error orphaned, and somebody else's message.
  const orphan = assistant('a2', 'u2', [{ type: 'text', text: 'carried on' }]);
  const peer: Row = {
    type: 'user',
    uuid: 'p1',
    parentUuid: 'a2',
    sessionId: 's1',
    origin: { kind: PEER_KIND, name: 'other-session', body: 'have you pushed it' },
    message: { role: 'user', content: 'Another Claude session sent a message: <x/>' },
  };
  const error: Row = { type: 'system', subtype: 'api_error', uuid: 'e1', parentUuid: 'u2' };
  const reply = assistant('a3', 'e1', [{ type: 'text', text: 'done' }]);

  const entries = [u1, a1, u2, orphan, peer, error, reply];
  /** What the chain walk hands back: the peer row and the branch both missing. */
  const replay = [u1, a1, u2, reply];

  it('puts the orphaned turn back and still draws the peer card', () => {
    const out = restoreTranscript(replay, entries);
    expect(out.map((message) => (message as { uuid: string }).uuid)).toEqual([
      'u1',
      'a1',
      'u2',
      'a2',
      'p1',
      'a3',
    ]);
    // The card, not the envelope. Reversing the two splices loses this: the
    // api_error one would have put the row in the replay under its own shape,
    // and `withPeerMessages` skips any uuid already there.
    const view = buildSessionView([...(out as RawMessage[]), { type: 'companion_history_end' }]);
    const card = view.main.find((item) => item.kind === 'peer');
    expect(card).toMatchObject({ name: 'other-session', text: 'have you pushed it' });
  });

  it('does not count a restored turn as a rewind point', () => {
    const typed = user('u3', 'a2', 'and this');
    const view = buildSessionView([
      ...(restoreTranscript(replay, [u1, a1, u2, orphan, typed, error, reply]) as RawMessage[]),
      { type: 'companion_history_end' },
    ]);
    const turns = view.main.filter((item) => item.kind === 'user' && item.turn !== undefined);
    expect(turns).toHaveLength(1);
  });

  it('hands back what it was given when the file adds nothing', () => {
    expect(restoreTranscript(replay, [u1, a1, u2, reply])).toEqual(replay);
  });
});
