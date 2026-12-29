import { describe, expect, it } from 'vitest';
import { continuesWork, takenIntoWindow, workWindows } from '../webview-ui/src/session/reducer';
import type { RenderNode, WorkItem } from '../webview-ui/src/session/reducer';
import { workSummary } from '../webview-ui/src/session/workSummary';
import type { ContentItem } from '../webview-ui/src/session/types';

let next = 0;
const tool = (name: string, detail = '', status: 'running' | 'done' | 'error' = 'done'): ContentItem => ({
  kind: 'tool',
  id: `t${next++}`,
  name,
  summary: detail,
  detail,
  status,
});
const text = (words: string): ContentItem => ({ kind: 'text', id: `x${next++}`, text: words });
const user = (words: string): ContentItem => ({ kind: 'user', id: `u${next++}`, text: words });

const shape = (nodes: RenderNode[]) =>
  nodes.map((node) => (node.kind === 'work' ? `work(${node.items.length}${node.live ? ', live' : ''})` : node.kind));

describe('code Claude ran that failed, in a work window', () => {
  const failure = (): ContentItem => ({
    kind: 'note',
    id: `f${next++}`,
    text: 'Code that Claude ran failed with this error: TypeError: x',
    failed: true,
  });

  it('joins the window between calls rather than cutting it in two', () => {
    const nodes = workWindows([user('go'), tool('Bash', 'a'), tool('Read', 'b'), failure(), tool('Bash', 'c'), text('Done.')], false);
    expect(shape(nodes)).toEqual(['user', 'work(4)', 'text']);
  });

  it('joins after narration too, and keeps the live window live until the next call', () => {
    const items = [user('go'), tool('Bash', 'a'), tool('Read', 'b'), text('Checking the result.'), failure()];
    expect(shape(workWindows(items, true))).toEqual(['user', 'work(2, live)', 'text', 'note']);
    expect(continuesWork(workWindows(items, true))).toBe(true);
    expect(shape(workWindows([...items, tool('Bash', 'c')], true))).toEqual(['user', 'work(5, live)']);
  });

  it('lets the narration behind it fold away into the window rather than vanish', () => {
    // takenIntoWindow walks back from the foot to the narration; a failed
    // note at the foot stands after the window like a pause and must not end
    // the walk, or the paragraph goes between two frames.
    const items = [user('go'), tool('Bash', 'a'), tool('Read', 'b'), text('Checking the result.'), failure()];
    const before = workWindows(items, true);
    const after = workWindows([...items, tool('Bash', 'c')], true);
    expect(takenIntoWindow(before, after).map((item) => item.text)).toEqual(['Checking the result.']);
  });

  it('after the answer, stays after the answer', () => {
    const nodes = workWindows([user('go'), tool('Bash', 'a'), tool('Read', 'b'), text('All done.'), failure()], false);
    expect(shape(nodes)).toEqual(['user', 'work(2)', 'text', 'note']);
  });

  it('is counted as failed on the folded line, and not as a note', () => {
    const items = [tool('Bash', 'a'), tool('Bash', 'b'), failure()] as WorkItem[];
    expect(workSummary(items, new Set())).toBe('Ran 2 commands - 1 failed');
  });

  it('on its own, with no work before it, stands where it is', () => {
    expect(shape(workWindows([user('go'), failure(), text('Sorry.')], false))).toEqual(['user', 'note', 'text']);
  });
});
