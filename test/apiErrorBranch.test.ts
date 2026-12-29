import { describe, it, expect } from 'vitest';
import { withApiErrorBranches } from '../src/apiErrorBranch';
import { PEER_KIND } from '../src/peerMessages';
import { planFromHistory } from '../src/planTool';

/**
 * A connection error must not take a turn's work off the transcript.
 *
 * The rows below are the shape of the session that reported it: an `api_error`
 * written with the parent it had BEFORE the request failed, the retry's whole
 * turn filed as that error's sibling, and everything the chain walk returns
 * therefore skipping straight past it. In the real one that was 253 messages
 * and the `advance_plan` that had moved the plan to its last step.
 */

type Row = Record<string, unknown>;

const setPlan = {
  type: 'tool_use',
  id: 't1',
  name: 'mcp__companion__set_plan',
  input: {
    items: [
      { title: 'one', status: 'in_progress' },
      { title: 'two', status: 'pending' },
    ],
  },
};

const advance = { type: 'tool_use', id: 't2', name: 'mcp__companion__advance_plan', input: {} };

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

/** The trunk: everything the parent chain still reaches. */
const TRUNK: Row[] = [
  user('u1', null, 'go'),
  assistant('a1', 'u1', [setPlan]),
  user('u2', 'a1', [{ type: 'tool_result', tool_use_id: 't1' }]),
];

/** The turn the retry produced, filed under `u2` and pointed at by nothing. */
const ORPHANED: Row[] = [
  assistant('a2', 'u2', [advance]),
  user('u3', 'a2', [{ type: 'tool_result', tool_use_id: 't2' }]),
];

const ERROR: Row = { type: 'system', subtype: 'api_error', uuid: 'e1', parentUuid: 'u2' };

/** What the chain walk hands back: the trunk, then whatever follows the error. */
const REPLAY = (last: Row): unknown[] => [...TRUNK, last];

describe('withApiErrorBranches', () => {
  const reply = assistant('a3', 'e1', [{ type: 'text', text: 'done' }]);
  const entries = [...TRUNK, ...ORPHANED, ERROR, reply];

  it('puts the orphaned turn back where the file has it', () => {
    const out = withApiErrorBranches(REPLAY(reply), entries);
    expect(out.map((message) => (message as { uuid: string }).uuid)).toEqual([
      'u1',
      'a1',
      'u2',
      'a2',
      'u3',
      'a3',
    ]);
  });

  it('hands the restored rows over in the shape the fold reads', () => {
    const restored = withApiErrorBranches(REPLAY(reply), entries)[3] as Record<string, unknown>;
    expect(restored).toMatchObject({
      type: 'assistant',
      uuid: 'a2',
      session_id: 's1',
      parent_tool_use_id: null,
      // Not a rewind point: `rewindTargets` reads the chain these rows are
      // missing from, so counting one as a turn would put the picker out of
      // step with the bubbles.
      offChain: true,
    });
    // The file's own `parentUuid` is a different idea and must not be handed
    // over as the SDK's field, which names the subagent that made the call.
    expect(restored.parentUuid).toBeUndefined();
  });

  it('leaves a message from another session for the card that draws it', () => {
    // `withPeerMessages` builds the card and skips any row already in the
    // replay, so restoring one here by its shape would lose the card and draw
    // the raw envelope instead.
    const peer: Row = {
      type: 'user',
      uuid: 'p1',
      parentUuid: 'u2',
      sessionId: 's1',
      origin: { kind: PEER_KIND, name: 'other', body: 'hello' },
      message: { role: 'user', content: '<cross-session-message>hello</cross-session-message>' },
    };
    const out = withApiErrorBranches(REPLAY(reply), [
      ...TRUNK,
      ORPHANED[0],
      peer,
      ORPHANED[1],
      ERROR,
      reply,
    ]);
    expect(out.map((message) => (message as { uuid: string }).uuid)).not.toContain('p1');
  });

  it('restores work filed UNDER the error too', () => {
    // Which of the two branches the chain ends on is not ours to predict: here
    // it ends on the retry, so it is the error's own descendants that are off
    // it.
    const underError = assistant('a4', 'e1', [advance]);
    const lastOnRetry = assistant('a3', 'u3', [{ type: 'text', text: 'done' }]);
    const out = withApiErrorBranches(
      [...TRUNK, ...(ORPHANED as unknown[]), lastOnRetry],
      [...TRUNK, ...ORPHANED, ERROR, underError, lastOnRetry]
    );
    expect(out.map((message) => (message as { uuid: string }).uuid)).toContain('a4');
  });

  it('is what puts the plan back on its real step', () => {
    const without = planFromHistory(REPLAY(reply));
    expect(without.filter((item) => item.status === 'completed')).toHaveLength(0);

    const with_ = planFromHistory(withApiErrorBranches(REPLAY(reply), entries));
    expect(with_.filter((item) => item.status === 'completed')).toHaveLength(2);
  });

  it('leaves a branch nobody errored on alone', () => {
    // The same fork with no error in it, which is what an interrupt or a
    // rewind looks like: the reader meant to leave that work behind.
    const rewound = assistant('a3', 'u2', [{ type: 'text', text: 'done' }]);
    const out = withApiErrorBranches(REPLAY(rewound), [...TRUNK, ...ORPHANED, rewound]);
    expect(out.map((message) => (message as { uuid: string }).uuid)).toEqual([
      'u1',
      'a1',
      'u2',
      'a3',
    ]);
  });

  it('puts back a branch an error cut off before a compaction too', () => {
    // The stretch before a compaction is read back and drawn on a reopen
    // (`compactedHistory.ts`), so a branch missing from it is a hole in the
    // middle of what the reader sees. Found in the 0.8.12 review: this used
    // to stop at the last boundary, when nothing before it was drawn.
    const boundary: Row = {
      type: 'system',
      subtype: 'compact_boundary',
      uuid: 'c1',
      parentUuid: 'e1',
    };
    const after = assistant('a3', 'c1', [{ type: 'text', text: 'done' }]);
    const out = withApiErrorBranches(REPLAY(after), [
      ...TRUNK,
      ...ORPHANED,
      ERROR,
      boundary,
      after,
    ]);
    expect(out.map((message) => (message as { uuid: string }).uuid)).toEqual([
      'u1',
      'a1',
      'u2',
      'a2',
      'u3',
      'a3',
    ]);
  });

  it('returns the same array when there is nothing to add', () => {
    const messages = REPLAY(reply);
    expect(withApiErrorBranches(messages, [])).toBe(messages);
    expect(withApiErrorBranches(messages, [...TRUNK, reply])).toBe(messages);
  });

  it('does not hang on a transcript that repeats a uuid', () => {
    const looped: Row = { ...assistant('a2', 'u3', [advance]) };
    const out = withApiErrorBranches(REPLAY(reply), [...TRUNK, ...ORPHANED, looped, ERROR, reply]);
    expect(out).toHaveLength(6);
  });
});
