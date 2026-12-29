import { describe, expect, it } from 'vitest';
import { LONG_RUNNING_MS, longRunning } from '../webview-ui/src/session/longRunning';
import { workSummary } from '../webview-ui/src/session/workSummary';
import type { WorkItem } from '../webview-ui/src/session/reducer';

const call = (id: string, status: 'running' | 'done') => ({ id, status });

describe('longRunning', () => {
  it('names a call only once it has run for a second', () => {
    const started = new Map<string, number>();
    expect([...longRunning([call('a', 'running')], 0, LONG_RUNNING_MS, started).ids]).toEqual([]);
    expect(longRunning([call('a', 'running')], 400, LONG_RUNNING_MS, started).wakeAt).toBe(1000);
    expect([...longRunning([call('a', 'running')], 1000, LONG_RUNNING_MS, started).ids]).toEqual(['a']);
  });

  it('never names a quick one, and forgets it once it is done', () => {
    const started = new Map<string, number>();
    longRunning([call('a', 'running')], 0, LONG_RUNNING_MS, started);
    const done = longRunning([call('a', 'done')], 300, LONG_RUNNING_MS, started);
    expect([...done.ids]).toEqual([]);
    expect(done.wakeAt).toBeUndefined();
    expect(started.has('a')).toBe(false);
  });

  it('keeps a call\'s start wherever it is drawn next', () => {
    // The lone row became "2 tool calls": a second reader of the same id.
    const started = new Map<string, number>();
    longRunning([call('a', 'running')], 0, LONG_RUNNING_MS, started);
    const later = longRunning([call('a', 'running'), call('b', 'running')], 1200, LONG_RUNNING_MS, started);
    expect([...later.ids]).toEqual(['a']);
    expect(later.wakeAt).toBe(2200);
  });
});

describe('a work window line with calls in flight', () => {
  const bash = (id: string, status: 'running' | 'done') =>
    ({ kind: 'tool', id, name: 'Bash', summary: '', detail: '', status }) as unknown as WorkItem;

  it('says running only for the calls the caller names', () => {
    const items = [bash('a', 'done'), bash('b', 'running')];
    expect(workSummary(items, new Set())).toBe('Ran 2 commands');
    expect(workSummary(items, new Set(['b']))).toBe('Ran 2 commands · 1 running');
  });
});
