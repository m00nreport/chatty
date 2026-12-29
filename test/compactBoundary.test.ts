import { describe, it, expect } from 'vitest';
import { withCompactBoundaries } from '../src/compactBoundary';
import { restoreTranscript } from '../src/restoreTranscript';
import { rewindTargets } from '../src/rewind';
import { buildSessionView } from '../webview-ui/src/session/reducer';
import type { RawMessage } from '../webview-ui/src/session/types';

/**
 * A reopened conversation that was compacted, put back the way the live
 * stream drew it.
 *
 * Measured 2026-09-21 on a real `/compact` and on every compacted transcript
 * on disk (11 of 11): the file holds the boundary row and, on the very next
 * line, the summary as a `user` row with `isCompactSummary: true` whose
 * `parentUuid` is the boundary's uuid. `getSessionMessages` walks the chain
 * from the last message, keeps the summary, STRIPS the flag, and never returns
 * the boundary - so a reopened tab began with a wall of "This session is being
 * continued..." in the user's own bubble and no line saying anything had been
 * compacted at all.
 */

type Row = Record<string, unknown>;

const SUMMARY =
  'This session is being continued from a previous conversation that ran out of context.\n\nSummary:\n1. Intent';

const boundary: Row = {
  type: 'system',
  subtype: 'compact_boundary',
  content: 'Conversation compacted',
  level: 'info',
  uuid: 'b1',
  parentUuid: null,
  logicalParentUuid: 'a0',
  timestamp: '2026-09-21T09:00:00.000Z',
  compactMetadata: {
    trigger: 'manual',
    preTokens: 822_000,
    postTokens: 31_000,
    cumulativeDroppedTokens: 791_000,
    durationMs: 12_338,
    preservedSegment: { headUuid: 'u9', anchorUuid: 's1', tailUuid: 'a9' },
  },
};

/** The file's row: flagged, and the boundary is its parent. */
const rawSummary: Row = {
  type: 'user',
  uuid: 's1',
  parentUuid: 'b1',
  isVisibleInTranscriptOnly: true,
  isCompactSummary: true,
  timestamp: '2026-09-21T09:00:00.100Z',
  message: { role: 'user', content: SUMMARY },
};

/** The SDK's row for the same line: every flag gone. */
const replaySummary: Row = {
  type: 'user',
  uuid: 's1',
  session_id: 's',
  message: { role: 'user', content: SUMMARY },
  parent_tool_use_id: null,
  parent_agent_id: null,
  timestamp: '2026-09-21T09:00:00.100Z',
};

const typed: Row = {
  type: 'user',
  uuid: 'u2',
  session_id: 's',
  message: { role: 'user', content: 'and on' },
  parent_tool_use_id: null,
  parent_agent_id: null,
};
const rawTyped: Row = { ...typed, parentUuid: 's1' };

const reply: Row = {
  type: 'assistant',
  uuid: 'a2',
  session_id: 's',
  message: { role: 'assistant', content: [{ type: 'text', text: 'ok' }] },
  parent_tool_use_id: null,
  parent_agent_id: null,
};
const rawReply: Row = { ...reply, parentUuid: 'u2' };

describe('withCompactBoundaries', () => {
  it('puts the boundary back in front of the summary and marks the summary as the CLI talking', () => {
    const out = withCompactBoundaries([replaySummary, typed, reply], [boundary, rawSummary, rawTyped, rawReply]);
    expect(out.map((row) => (row as Row).uuid)).toEqual(['b1', 's1', 'u2', 'a2']);
    // The live stream's shape, so the fold cannot tell this pair from one it
    // saw happen: snake_case metadata, the four fields the line reads.
    expect(out[0]).toEqual({
      type: 'system',
      subtype: 'compact_boundary',
      uuid: 'b1',
      session_id: '',
      parent_tool_use_id: null,
      timestamp: '2026-09-21T09:00:00.000Z',
      compact_metadata: {
        trigger: 'manual',
        pre_tokens: 822_000,
        post_tokens: 31_000,
        duration_ms: 12_338,
        // Carried because the panel reads `anchor_uuid` out of it: it is the
        // summary's own uuid, which is what lets the fold attach the two by
        // the link the CLI wrote rather than by their order. The cumulative
        // drop and the discovered tools beside it have no reader and stay
        // behind.
        preserved_segment: { head_uuid: 'u9', anchor_uuid: 's1', tail_uuid: 'a9' },
      },
    });
    expect(out[1]).toMatchObject({ uuid: 's1', isSynthetic: true });
    // A copy, not the SDK's own object with a field written into it.
    expect(replaySummary).not.toHaveProperty('isSynthetic');
  });

  it('still says a compaction happened when the file has lost the boundary row', () => {
    // The summary row is proof on its own: the CLI writes one for no other
    // reason. A bare boundary draws "Context compacted" with no numbers, which
    // is the line `compactionLine` already draws for metadata that never came.
    const out = withCompactBoundaries([replaySummary, typed], [rawSummary, rawTyped]);
    expect(out.map((row) => (row as Row).uuid)).toEqual([undefined, 's1', 'u2']);
    expect(out[0]).toMatchObject({ type: 'system', subtype: 'compact_boundary' });
    expect(out[0]).not.toHaveProperty('compact_metadata');
  });

  it('returns the same array when nothing was compacted', () => {
    const messages = [typed, reply];
    expect(withCompactBoundaries(messages, [rawTyped, rawReply])).toBe(messages);
    expect(withCompactBoundaries(messages, [])).toBe(messages);
  });

  it('leaves a summary the replay does not hold alone', () => {
    // A row the chain walk dropped is not this module's to restore, and a
    // boundary with nothing after it would be a line about nothing.
    const messages = [typed, reply];
    expect(withCompactBoundaries(messages, [boundary, rawSummary, rawTyped, rawReply])).toBe(messages);
  });
});

describe('a reopened compacted conversation', () => {
  const stored = restoreTranscript([replaySummary, typed, reply], [boundary, rawSummary, rawTyped, rawReply]);

  it('draws the line with the summary under it, and the typed message as the first turn', () => {
    const view = buildSessionView([...(stored as RawMessage[]), { type: 'companion_history_end' }]);
    expect(view.main.map((item) => item.kind)).toEqual(['compaction', 'user', 'text']);
    expect(view.main[0]).toMatchObject({
      kind: 'compaction',
      text: 'Context compacted by hand, 822k to 31k',
      summary: SUMMARY,
    });
    expect(view.main[1]).toMatchObject({ kind: 'user', text: 'and on', turn: 0 });
  });

  it('does not offer the summary as a place to rewind to', () => {
    expect(rewindTargets(stored).map((target) => target.uuid)).toEqual(['u2']);
  });
});
