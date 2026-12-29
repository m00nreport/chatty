import { describe, it, expect } from 'vitest';
import { replacesLiveReply, replacesLiveThought } from '../webview-ui/src/session/liveReply';
import type { RawMessage } from '../webview-ui/src/session/types';

/**
 * Which frames may clear the streamed reply on screen.
 *
 * Reported by the owner on 2026-09-01: while two background subagents were
 * running, the first few sentences of a long answer vanished mid-sentence and
 * came back only when the whole answer had finished. The buffer is fed by
 * main-loop token deltas alone, so a frame from anywhere else clears text that
 * nothing else is going to draw.
 */
describe('replacesLiveReply', () => {
  const assistantText = (text: string, parent: string | null = null): RawMessage => ({
    type: 'assistant',
    parent_tool_use_id: parent,
    message: { role: 'assistant', content: [{ type: 'text', text }] },
  });

  it('accepts the turn’s own finished text', () => {
    expect(replacesLiveReply(assistantText('the answer'))).toBe(true);
  });

  it('accepts a frame mixing text with a tool call', () => {
    expect(
      replacesLiveReply({
        type: 'assistant',
        parent_tool_use_id: null,
        message: {
          role: 'assistant',
          content: [
            { type: 'text', text: 'first, a look at the file' },
            { type: 'tool_use', id: 'toolu_1', name: 'Read', input: {} },
          ],
        },
      })
    ).toBe(true);
  });

  it('ignores a subagent’s own text', () => {
    expect(replacesLiveReply(assistantText('searching for callers', 'toolu_42'))).toBe(false);
  });

  it('ignores a forked skill’s restamped frames', () => {
    // `forkFrames` in src/forkedSkill.ts stamps every entry of the fork's own
    // transcript onto the anchor, and posts them on a 1500ms poll.
    expect(replacesLiveReply(assistantText('reading the checklist', 'fork:abc'))).toBe(false);
  });

  it('ignores a frame whose only text block is empty', () => {
    // The fold pushes an item for a non-empty string only, so clearing here
    // would leave the buffer empty with nothing drawn in its place.
    expect(replacesLiveReply(assistantText(''))).toBe(false);
  });

  it('ignores a frame carrying no text block at all', () => {
    expect(
      replacesLiveReply({
        type: 'assistant',
        parent_tool_use_id: null,
        message: {
          role: 'assistant',
          content: [{ type: 'tool_use', id: 'toolu_1', name: 'Read', input: {} }],
        },
      })
    ).toBe(false);
  });

  it('ignores a thinking-only frame', () => {
    expect(
      replacesLiveReply({
        type: 'assistant',
        parent_tool_use_id: null,
        message: {
          role: 'assistant',
          content: [{ type: 'thinking', thinking: 'weighing it up' }],
        },
      })
    ).toBe(false);
  });

  it('ignores everything that is not an assistant frame', () => {
    expect(
      replacesLiveReply({
        type: 'user',
        parent_tool_use_id: null,
        message: { role: 'user', content: [{ type: 'text', text: 'hello' }] },
      })
    ).toBe(false);
    expect(replacesLiveReply({ type: 'stream_event' })).toBe(false);
    expect(replacesLiveReply({ type: 'result' })).toBe(false);
  });

  it('treats a missing parent_tool_use_id as the main thread', () => {
    // The field is optional on `RawMessage`, and an absent one is not a parent.
    expect(
      replacesLiveReply({
        type: 'assistant',
        message: { role: 'assistant', content: [{ type: 'text', text: 'the answer' }] },
      })
    ).toBe(true);
  });

  it('survives content that is not an array', () => {
    expect(
      replacesLiveReply({ type: 'assistant', message: { role: 'assistant', content: 'plain' } })
    ).toBe(false);
    expect(replacesLiveReply({ type: 'assistant' })).toBe(false);
  });
});

/** An update streams through the thinking buffer and lands as text in the transcript. */
describe('replacesLiveThought', () => {
  const frame = (took: number | undefined, extra: Record<string, unknown> = {}) => ({
    type: 'assistant',
    parent_tool_use_id: null,
    thinking_duration_ms: took,
    message: { role: 'assistant', content: [{ type: 'thinking', thinking: 'It has a margin now.' }] },
    ...extra,
  });

  it('is the frame of a progress update', () => {
    expect(replacesLiveThought(frame(1))).toBe(true);
  });

  it('is not reasoning, which stays in the strip until something else happens', () => {
    expect(replacesLiveThought(frame(2300))).toBe(false);
    expect(replacesLiveThought(frame(undefined))).toBe(false);
  });

  it("is not a subagent's, whose words never reach the buffer", () => {
    expect(replacesLiveThought(frame(1, { parent_tool_use_id: 'agent1' }))).toBe(false);
  });
});
