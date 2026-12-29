import { describe, it, expect, vi } from 'vitest';
import { withEarlierStretches } from '../src/compactedHistory';
import { withCompactBoundaries } from '../src/compactBoundary';

/**
 * A reopened session keeps what came before a compaction.
 *
 * The file's shape is the one measured on every compacted transcript on this
 * disk (2026-12-18): the boundary has `parentUuid: null` and names the last
 * message before it as `logicalParentUuid`; the summary follows, sometimes
 * under an `attachment` row; and the reply just before the compaction is
 * replayed again after the summary under the same uuid.
 */

type Row = Record<string, unknown>;

const msg = (type: 'user' | 'assistant', uuid: string): Row => ({
  type,
  uuid,
  session_id: 's',
  message: { role: type, content: uuid },
  parent_tool_use_id: null,
  parent_agent_id: null,
});
const raw = (type: 'user' | 'assistant', uuid: string, parentUuid: string | null): Row => ({
  type,
  uuid,
  parentUuid,
  message: { role: type, content: uuid },
});
const boundary = (uuid: string, logicalParentUuid?: string): Row => ({
  type: 'system',
  subtype: 'compact_boundary',
  uuid,
  parentUuid: null,
  ...(logicalParentUuid ? { logicalParentUuid } : {}),
  compactMetadata: { trigger: 'auto', preTokens: 400_000, postTokens: 20_000 },
});
const summary = (uuid: string, parentUuid: string): Row => ({
  type: 'user',
  uuid,
  parentUuid,
  isCompactSummary: true,
  message: { role: 'user', content: 'This session is being continued from a previous conversation.' },
});
const attachment = (uuid: string, parentUuid: string): Row => ({
  type: 'attachment',
  uuid,
  parentUuid,
  attachment: { type: 'deferred_tools_delta' },
});
const uuids = (rows: unknown[]): unknown[] => rows.map((row) => (row as Row).uuid);

/** A stand-in for the SDK: the user and assistant rows of the slice, as messages. */
const replay = (rows: unknown[]): Promise<unknown[]> => {
  const all = rows as Row[];
  // The chain the SDK walks stops at the newest boundary in the slice.
  let from = 0;
  all.forEach((row, index) => {
    if (row.subtype === 'compact_boundary') {
      from = index;
    }
  });
  return Promise.resolve(
    all
      .slice(from)
      .filter((row) => row.type === 'user' || row.type === 'assistant')
      .map((row) => msg(row.type as 'user' | 'assistant', row.uuid as string))
  );
};

describe('withEarlierStretches', () => {
  it('reads nothing more for a session that was never compacted', async () => {
    const entries = [raw('user', 'u1', null), raw('assistant', 'a1', 'u1')];
    const messages = [msg('user', 'u1'), msg('assistant', 'a1')];
    const read = vi.fn(replay);
    expect(await withEarlierStretches(messages, entries, read)).toBe(messages);
    expect(read).not.toHaveBeenCalled();
  });

  it('puts the conversation before a compaction back in front of it, once', async () => {
    const entries = [
      raw('user', 'u1', null),
      raw('assistant', 'a1', 'u1'),
      { type: 'queue-operation' },
      boundary('b1', 'a1'),
      summary('s1', 'b1'),
      raw('assistant', 'a1', 's1'),
      raw('user', 'u2', 'a1'),
    ];
    const messages = [msg('user', 's1'), msg('assistant', 'a1'), msg('user', 'u2')];
    const read = vi.fn(replay);
    const whole = await withEarlierStretches(messages, entries, read);
    // The reply replayed after the summary is drawn where it was said.
    expect(uuids(whole)).toEqual(['u1', 'a1', 's1', 'u2']);
    // Read up to and including the message the compaction followed.
    expect(uuids(read.mock.calls[0][0])).toEqual(['u1', 'a1']);
  });

  it('finds the boundary through a row between it and the summary', async () => {
    const entries = [
      raw('user', 'u1', null),
      raw('assistant', 'a1', 'u1'),
      boundary('b1', 'a1'),
      attachment('t1', 'b1'),
      summary('s1', 't1'),
      raw('user', 'u2', 's1'),
    ];
    const whole = await withEarlierStretches([msg('user', 's1'), msg('user', 'u2')], entries, replay);
    expect(uuids(whole)).toEqual(['u1', 'a1', 's1', 'u2']);
  });

  it('goes back through every compaction, oldest first', async () => {
    const entries = [
      raw('user', 'u1', null),
      raw('assistant', 'a1', 'u1'),
      boundary('b1', 'a1'),
      summary('s1', 'b1'),
      raw('user', 'u2', 's1'),
      raw('assistant', 'a2', 'u2'),
      boundary('b2', 'a2'),
      summary('s2', 'b2'),
      raw('user', 'u3', 's2'),
    ];
    const read = vi.fn(replay);
    const whole = await withEarlierStretches([msg('user', 's2'), msg('user', 'u3')], entries, read);
    expect(uuids(whole)).toEqual(['u1', 'a1', 's1', 'u2', 'a2', 's2', 'u3']);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('cuts at the boundary when it names no message before it', async () => {
    const entries = [
      raw('user', 'u1', null),
      raw('assistant', 'a1', 'u1'),
      boundary('b1'),
      summary('s1', 'b1'),
      raw('user', 'u2', 's1'),
    ];
    const read = vi.fn(replay);
    const whole = await withEarlierStretches([msg('user', 's1'), msg('user', 'u2')], entries, read);
    expect(uuids(whole)).toEqual(['u1', 'a1', 's1', 'u2']);
    expect(uuids(read.mock.calls[0][0])).toEqual(['u1', 'a1']);
  });

  it('keeps what it has when the earlier stretch reads as nothing', async () => {
    const entries = [raw('user', 'u1', null), boundary('b1', 'u1'), summary('s1', 'b1')];
    const messages = [msg('user', 's1')];
    expect(await withEarlierStretches(messages, entries, async () => [])).toBe(messages);
  });

  it('stops on a summary with no boundary above it', async () => {
    const entries = [raw('user', 'u1', null), summary('s1', 'u1')];
    const messages = [msg('user', 's1')];
    const read = vi.fn(replay);
    expect(await withEarlierStretches(messages, entries, read)).toBe(messages);
    expect(read).not.toHaveBeenCalled();
  });
});

describe('withCompactBoundaries, a summary under an attachment', () => {
  it('still draws the boundary with its numbers', () => {
    const entries = [boundary('b1', 'a1'), attachment('t1', 'b1'), summary('s1', 't1')];
    const [line] = withCompactBoundaries([msg('user', 's1')], entries) as Row[];
    expect(line).toMatchObject({
      subtype: 'compact_boundary',
      uuid: 'b1',
      compact_metadata: { pre_tokens: 400_000, post_tokens: 20_000 },
    });
  });
});
