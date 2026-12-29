import { describe, it, expect } from 'vitest';
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { consumedUuids, forgetConsumed } from '../src/sessionManager/turnStamp';

/**
 * `sentUuids` grew for the life of a session with nothing ever removed,
 * because the comment above it said nothing in the stream could say a uuid had
 * been consumed. Two fields say exactly that - `user_message_uuid` on the
 * turn's first assistant frame (`sdk.d.ts:3100`) and on both result variants
 * (`sdk.d.ts:4677`, `4699`) - and the panel was reading neither.
 *
 * The same shape as the three defects the roadmap collects under the panel
 * working out what the stream already states, and found the same way: the
 * comment asserting the field did not exist was three lines from the code that
 * would have used it.
 */
const assistant = (fields: Record<string, unknown>): SDKMessage =>
  ({
    type: 'assistant',
    message: { role: 'assistant', content: [] },
    parent_tool_use_id: null,
    ...fields,
  }) as unknown as SDKMessage;

const result = (fields: Record<string, unknown>): SDKMessage =>
  ({ type: 'result', subtype: 'success', ...fields }) as unknown as SDKMessage;

describe('what the stream says has been taken off the queue', () => {
  it('reads the stamp on the turn first reply frame', () => {
    // The point of this one being the FIRST frame rather than the result: it
    // lands at the start of the answer, so a send stops waiting before the
    // turn finishes.
    expect(consumedUuids(assistant({ user_message_uuid: 'u1' }))).toEqual(['u1']);
  });

  it('reads the stamp on either result variant', () => {
    expect(consumedUuids(result({ user_message_uuid: 'u2' }))).toEqual(['u2']);
    expect(
      consumedUuids(result({ subtype: 'error_during_execution', user_message_uuid: 'u3' }))
    ).toEqual(['u3']);
  });

  it('ignores a subagent frame, which the field is documented as absent on', () => {
    // Reading it anyway is harmless today and would start deleting the wrong
    // uuid the moment the CLI began stamping them.
    expect(
      consumedUuids(
        assistant({ user_message_uuid: 'u4', user_message_uuids: ['u4'], parent_tool_use_id: 't1' })
      )
    ).toEqual([]);
  });

  it('has nothing to say about every other frame, which is not an error', () => {
    // Later frames of a turn, meta turns, turns nobody here sent, older CLIs.
    expect(consumedUuids(assistant({}))).toEqual([]);
    expect(consumedUuids(result({}))).toEqual([]);
    expect(consumedUuids({ type: 'system', subtype: 'init' } as unknown as SDKMessage)).toEqual([]);
    // An empty string is absence wearing the wrong type, and deleting '' from
    // the set would be a silent no-op that reads as working.
    expect(consumedUuids(result({ user_message_uuid: '' }))).toEqual([]);
  });

  it('reads every send a merged turn answered', () => {
    // Several sends made close together run as ONE turn, and the single
    // stamp names only the last of them. SDK 0.3.259 lists them all.
    expect(
      consumedUuids(assistant({ user_message_uuid: 'u3', user_message_uuids: ['u1', 'u2', 'u3'] }))
    ).toEqual(['u1', 'u2', 'u3']);
  });

  it('falls back to the single stamp from a CLI that sends no list', () => {
    expect(consumedUuids(result({ user_message_uuid: 'u1' }))).toEqual(['u1']);
    expect(consumedUuids(result({ user_message_uuid: 'u1', user_message_uuids: [] }))).toEqual([
      'u1',
    ]);
  });

  it('ignores anything in the list that is not a uuid', () => {
    expect(
      consumedUuids(result({ user_message_uuid: 'u2', user_message_uuids: ['u1', '', 7, 'u2'] }))
    ).toEqual(['u1', 'u2']);
  });
});

describe('forgetting a send the stream has answered', () => {
  it('drops the one that was stamped and leaves the rest', () => {
    const sent = new Set(['u1', 'u2', 'u3']);
    forgetConsumed(sent, result({ user_message_uuid: 'u2' }));
    expect([...sent]).toEqual(['u1', 'u3']);
  });

  it('drops every member of a merged turn, not only the last', () => {
    const sent = new Set(['u1', 'u2', 'still-waiting']);
    forgetConsumed(sent, result({ user_message_uuid: 'u2', user_message_uuids: ['u1', 'u2'] }));
    expect([...sent]).toEqual(['still-waiting']);
  });

  it('leaves a queued send alone when the turn answers a different one', () => {
    // This is what the set is FOR: an interrupt receipt's `still_queued` has
    // to be readable as ours. A prune that took the queued one would make Stop
    // report that nothing survived while a turn was still coming.
    const sent = new Set(['queued']);
    forgetConsumed(sent, result({ user_message_uuid: 'other' }));
    forgetConsumed(sent, result({ queued_turn_count: 0 }));
    expect([...sent]).toEqual(['queued']);
  });

  it('does not empty the set on a result that reports nothing queued', () => {
    // The tempting bigger rule, and unsound: `queued_turn_count` describes the
    // moment the CLI PRODUCED the result, and a send made between then and
    // this loop reading it is already in the queue. See turnStamp.ts.
    const sent = new Set(['u1', 'sent-during-the-gap']);
    forgetConsumed(sent, result({ user_message_uuid: 'u1', queued_turn_count: 0 }));
    expect([...sent]).toEqual(['sent-during-the-gap']);
  });
});
