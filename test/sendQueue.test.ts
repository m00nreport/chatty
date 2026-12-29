import { describe, it, expect } from 'vitest';
import { cleared, enqueue, queuedAfter } from '../webview-ui/src/session/sendQueue';
import { newSendId } from '../webview-ui/src/session/sendId';
import type { RawMessage } from '../webview-ui/src/session/types';

/**
 * The badge on a sent bubble: is it still waiting, or has Claude taken it?
 *
 * Asked for on 2026-08-27. The interesting half of this is not the happy path
 * - a send is stamped and the badge goes - it is the two cases that would
 * leave a bubble lying: a coalesced batch whose siblings carry no stamp of
 * their own (named by `user_message_uuids` since SDK 0.3.259, and by nothing
 * on an older CLI), and a frame from inside a subagent that must not be read
 * as the main thread's queue emptying.
 */

const assistant = (fields: Record<string, unknown> = {}): RawMessage => ({
  type: 'assistant',
  message: { role: 'assistant', content: [] },
  parent_tool_use_id: null,
  ...fields,
});

const result = (fields: Record<string, unknown> = {}): RawMessage => ({
  type: 'result',
  subtype: 'success',
  parent_tool_use_id: null,
  ...fields,
});

const lifecycle = (command_uuid: string, state: string): RawMessage => ({
  type: 'command_lifecycle',
  command_uuid,
  state,
  parent_tool_use_id: null,
});

/**
 * Measured by `scripts/probe-fold-signal.mjs` on 2026-08-28, against a real
 * session: `queued` at 7.0s, `started` at 13.2s, `completed` at 50.5s, all
 * three carrying the uuid the send was stamped with. The gap between `started`
 * and `completed` is the reported bug - 37 seconds of a badge sitting on a
 * message the model was answering.
 */
describe('what the CLI says about one send', () => {
  it('puts a send on the list when the CLI says queued', () => {
    // The one frame that can ADD, which is why it is tried before the
    // empty-list shortcut.
    expect(queuedAfter([], lifecycle('a', 'queued'))).toEqual(['a']);
  });

  it('takes it off the moment the CLI says started', () => {
    // The fix. `started` is the fold into a running turn, which produces no
    // stamp of its own and used to leave the badge up until the turn ended.
    expect(queuedAfter(['a', 'b'], lifecycle('a', 'started'))).toEqual(['b']);
  });

  it('takes it off on completed', () => {
    expect(queuedAfter(['a'], lifecycle('a', 'completed'))).toEqual([]);
  });

  it('takes it off on cancelled', () => {
    expect(queuedAfter(['a'], lifecycle('a', 'cancelled'))).toEqual([]);
  });

  it('takes it off on a state nobody has seen', () => {
    // Deliberate: anything that is not the word `queued` is not queued, and a
    // badge that sticks is the failure being fixed.
    expect(queuedAfter(['a'], lifecycle('a', 'something-new'))).toEqual([]);
  });

  it('ignores a lifecycle frame with no uuid on it', () => {
    expect(queuedAfter(['a'], lifecycle('', 'started'))).toEqual(['a']);
  });

  it('says nothing about a send it does not name', () => {
    expect(queuedAfter(['a'], lifecycle('b', 'started'))).toEqual(['a']);
  });

  it('is idempotent on a repeated queued frame', () => {
    expect(queuedAfter(['a'], lifecycle('a', 'queued'))).toEqual(['a']);
  });
});

describe('what is still waiting for a turn', () => {
  it('holds a send until something names it', () => {
    const queued = enqueue([], 'a');
    expect(queuedAfter(queued, assistant())).toEqual(['a']);
  });

  it('drops the one the first reply frame stamps, and only that one', () => {
    // The FIRST frame rather than the result, which is what makes the badge
    // clear at the start of the answer instead of at its end.
    const queued = enqueue(enqueue([], 'a'), 'b');
    expect(queuedAfter(queued, assistant({ user_message_uuid: 'a' }))).toEqual(['b']);
  });

  it('clears every badge a merged turn answered, on its first reply', () => {
    // Sends made close together run as one turn; the single stamp names the
    // last, `user_message_uuids` (SDK 0.3.259) names them all.
    const queued = enqueue(enqueue(enqueue([], 'u1'), 'u2'), 'u3');
    expect(
      queuedAfter(queued, assistant({ user_message_uuid: 'u2', user_message_uuids: ['u1', 'u2'] }))
    ).toEqual(['u3']);
  });

  it('keeps the same list when a merged turn names none of the waiting sends', () => {
    // `QueuedSendsContext` re-renders every bubble on a new identity.
    const queued = enqueue([], 'waiting');
    expect(
      queuedAfter(queued, assistant({ user_message_uuid: 'x2', user_message_uuids: ['x1', 'x2'] }))
    ).toBe(queued);
  });

  it('drops the one a result stamps', () => {
    const queued = enqueue(enqueue([], 'a'), 'b');
    expect(queuedAfter(queued, result({ user_message_uuid: 'b', queued_turn_count: 1 }))).toEqual([
      'a',
    ]);
  });

  it('clears everything left when a result says nothing is queued', () => {
    // The rule the coalesced batch needs from a CLI too old to send
    // `user_message_uuids`. Its siblings carry no stamp of their own and would
    // otherwise sit there for the life of the session.
    const queued = enqueue(enqueue(enqueue([], 'a'), 'b'), 'c');
    expect(queuedAfter(queued, result({ user_message_uuid: 'a', queued_turn_count: 0 }))).toEqual(
      []
    );
  });

  it('keeps the rest when a result says more turns are coming', () => {
    const queued = enqueue(enqueue([], 'a'), 'b');
    expect(queuedAfter(queued, result({ user_message_uuid: 'a', queued_turn_count: 2 }))).toEqual([
      'b',
    ]);
  });

  it('treats an absent count as no answer, not as zero', () => {
    // Older CLIs omit the field. Reading absence as zero would clear every
    // badge on the first result any of them produced.
    const queued = enqueue([], 'a');
    expect(queuedAfter(queued, result())).toEqual(['a']);
  });

  it('ignores a subagent result, however empty it claims to be', () => {
    // A nested turn finishing says nothing about the main thread's queue, and
    // subagents produce far more results than the main thread does.
    const queued = enqueue([], 'a');
    expect(
      queuedAfter(queued, result({ parent_tool_use_id: 'toolu_1', queued_turn_count: 0 }))
    ).toEqual(['a']);
  });

  it('ignores a stamp on a subagent frame', () => {
    const queued = enqueue([], 'a');
    expect(
      queuedAfter(queued, assistant({ parent_tool_use_id: 'toolu_1', user_message_uuid: 'a' }))
    ).toEqual(['a']);
  });

  it('ignores a uuid it never sent', () => {
    // Cron triggers and auto-resume continuations are stamped too, and the SDK
    // says to ignore unknown uuids rather than treat them as an error.
    const queued = enqueue([], 'a');
    expect(queuedAfter(queued, assistant({ user_message_uuid: 'somebody-else' }))).toEqual(['a']);
  });

  it('does no work at all once nothing is waiting', () => {
    expect(queuedAfter([], result({ queued_turn_count: 0 }))).toEqual([]);
  });

  it('does not queue the same send twice', () => {
    expect(enqueue(enqueue([], 'a'), 'a')).toEqual(['a']);
  });
});

describe('the id a send is stamped with', () => {
  it('looks like a uuid, which is what the SDK field is typed as', () => {
    expect(newSendId()).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    );
  });

  it('does not repeat', () => {
    const ids = new Set(Array.from({ length: 200 }, () => newSendId()));
    expect(ids.size).toBe(200);
  });
});

/**
 * Identity, not just contents.
 *
 * The returned list is the value of `QueuedSendsContext`, which every user
 * bubble in the transcript reads - and a context update passes straight
 * through the `memo` on `ContentItemList`. So a fresh array meaning "nothing
 * changed" re-rendered every bubble in the session on every arriving frame.
 * These are about the reference, which is why they use `toBe`.
 */
describe('queuedAfter keeps its array when nothing changed', () => {
  const nothing = { type: 'assistant', parent_tool_use_id: null } as RawMessage;

  it('returns the same array for a frame that says nothing', () => {
    const queued = ['a', 'b'];
    expect(queuedAfter(queued, nothing)).toBe(queued);
  });

  it('returns the same array for a subagent frame', () => {
    const queued = ['a'];
    expect(queuedAfter(queued, { type: 'assistant', parent_tool_use_id: 't1' })).toBe(queued);
  });

  it('returns the same array when the list is already empty', () => {
    const queued: string[] = [];
    expect(queuedAfter(queued, nothing)).toBe(queued);
  });

  it('returns a DIFFERENT array when a uuid is actually taken off', () => {
    const queued = ['a', 'b'];
    const after = queuedAfter(queued, {
      type: 'assistant',
      parent_tool_use_id: null,
      user_message_uuid: 'a',
    } as RawMessage);
    expect(after).not.toBe(queued);
    expect(after).toEqual(['b']);
  });

  it('enqueue returns the same array when the uuid is already on it', () => {
    const queued = ['a'];
    expect(enqueue(queued, 'a')).toBe(queued);
  });

  it('enqueue returns a new array when the uuid is new', () => {
    const queued = ['a'];
    const after = enqueue(queued, 'b');
    expect(after).not.toBe(queued);
    expect(after).toEqual(['a', 'b']);
  });
});

describe('cleared', () => {
  it('gives back the very same array when it was already empty', () => {
    const queued: readonly string[] = [];
    expect(cleared(queued)).toBe(queued);
  });

  it('empties a list that had something on it', () => {
    expect(cleared(['a', 'b'])).toEqual([]);
  });

  it('is what the two outright-empty callers need', () => {
    // `App.tsx` empties the queue in two places that go through no uuid: an
    // interrupt whose receipt said nothing survived, and a restored
    // transcript. Both were `setQueuedSends([])`, and both are usually called
    // with the queue ALREADY empty - which minted a new identity for the
    // context every user bubble in the session reads.
    const queued: readonly string[] = [];
    expect(cleared(cleared(queued))).toBe(queued);
  });
});
