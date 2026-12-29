import { describe, it, expect } from 'vitest';
import { buildSessionView, isSessionEmpty } from '../webview-ui/src/session/reducer';
import type { RawMessage } from '../webview-ui/src/session/types';

const recall = (path: string): RawMessage =>
  ({
    type: 'system',
    subtype: 'memory_recall',
    mode: 'select',
    memories: [{ path, scope: 'personal', content: 'A fact.' }],
  }) as unknown as RawMessage;

const said = (text: string): RawMessage =>
  ({ type: 'user', parent_tool_use_id: null, message: { content: text } }) as unknown as RawMessage;

describe('isSessionEmpty', () => {
  it('is empty with nothing in the transcript at all', () => {
    expect(isSessionEmpty(buildSessionView([]))).toBe(true);
  });

  it('stays empty when the only line is the memory the session opened with', () => {
    // The regression this exists for: the auto-memory line arrives before the
    // user has said anything, and it used to take the Recent Sessions list
    // off the opening screen.
    const view = buildSessionView([recall('/home/user/.claude/memory/owner.md')]);
    expect(view.main).toHaveLength(1);
    expect(isSessionEmpty(view)).toBe(true);
  });

  it('is not empty once anything has been said', () => {
    expect(isSessionEmpty(buildSessionView([said('hello')]))).toBe(false);
  });

  it('is not empty when a recall is followed by a message', () => {
    const view = buildSessionView([recall('/home/user/.claude/memory/owner.md'), said('hello')]);
    expect(isSessionEmpty(view)).toBe(false);
  });

  it('keeps the recall first, which is what makes hiding it a DEFERRAL', () => {
    // The opening screen stopped drawing the recall above it on 2026-08-28 -
    // reported as a busy welcome for something nobody asked to see. That is
    // only acceptable because the fold is not dropped: it stays in the
    // transcript and appears at the TOP of it the moment the tab has anything
    // in it. If it ever stopped being first, hiding it on an empty tab would
    // be losing it rather than postponing it.
    const view = buildSessionView([recall('/home/user/.claude/memory/owner.md'), said('hello')]);
    expect(view.main[0]?.kind).toBe('memoryRecall');
  });
});
