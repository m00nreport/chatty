import { describe, expect, it } from 'vitest';
import { holdsOpenRow, isRowOpen, rememberRow } from '../webview-ui/src/components/openRows';
import type { WorkItem } from '../webview-ui/src/session/reducer';

/**
 * A row the reader opened stays open when it is drawn again somewhere else:
 * a lone call grown into a run, or a Thinking taken into a work window, which
 * closed mid-sentence (measured in the preview, 2026-11-30).
 */
describe('rows the reader opened', () => {
  it('remembers a thought by its words, since its id starts again after a /clear', () => {
    const thought = { kind: 'thinking', id: 'k1', text: 'Start with the handler.' } as const;
    rememberRow(thought, true);
    expect(isRowOpen({ ...thought, id: 'k9' })).toBe(true);
    expect(isRowOpen({ kind: 'thinking', id: 'k1', text: 'Something else entirely.' })).toBe(false);
    rememberRow(thought, false);
    expect(isRowOpen(thought)).toBe(false);
  });

  it('says a window holds an open row only when one of its rows is open', () => {
    const call = { kind: 'tool', id: 'call-7', name: 'Read', summary: 'a.ts', detail: 'a.ts', status: 'done' } as const;
    const said = { kind: 'text', id: 'x1', text: 'Reading.' } as const;
    const items = [call, said] as WorkItem[];
    expect(holdsOpenRow(items)).toBe(false);
    rememberRow(call, true);
    expect(holdsOpenRow(items)).toBe(true);
    rememberRow(call, false);
  });
});
