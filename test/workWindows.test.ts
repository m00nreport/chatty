import { describe, expect, it } from 'vitest';
import { continuesWork, takenIntoWindow, workRows, workWindows } from '../webview-ui/src/session/reducer';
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
const edit = (path: string): ContentItem => ({
  kind: 'edit',
  id: `e${next++}`,
  name: 'Edit',
  path,
  whole: false,
  added: 1,
  removed: 1,
  status: 'done',
  edits: [],
} as unknown as ContentItem);
const text = (words: string): ContentItem => ({ kind: 'text', id: `x${next++}`, text: words });
const thinking = (): ContentItem => ({ kind: 'thinking', id: `k${next++}`, text: 'hmm' });
const user = (words: string): ContentItem => ({ kind: 'user', id: `u${next++}`, text: words });
const noted = (): ContentItem => ({ kind: 'note', id: `n${next++}`, text: 'Background command "check" completed (exit code 0)', background: true });
const ended = (words = 'Done in 20s'): ContentItem => ({ kind: 'note', id: `n${next++}`, text: words });
const paused = (): ContentItem => ({
  kind: 'waiting',
  id: `w${next++}`,
  text: 'The 5-hour limit is 61% used',
  key: 'limit:five_hour',
  label: 'Near the limit',
  title: 'Resets at 18:00',
  tone: 'warn',
});

const shape = (nodes: RenderNode[]) =>
  nodes.map((node) => (node.kind === 'work' ? `work(${node.items.length}${node.live ? ', live' : ''})` : node.kind));

/**
 * The "compact work" switch: which items of a turn go into a window, which
 * one is live, and what the folded line says.
 */
describe('work windows', () => {
  // A Code Mode script can run thirty commands at once: one row each was
  // thirty rows. Keyed by the first call, the run stays the element the lone
  // row it grew from was, so it does not enter again.
  it('draws a run of calls as one row, keyed by its first call', () => {
    const first = tool('Read', 'a');
    const rows = workRows([first, tool('Bash', 'b'), thinking(), tool('Grep', 'c')] as WorkItem[]);
    expect(rows.map((row) => row.kind)).toEqual(['toolGroup', 'thinking', 'tool']);
    expect(rows[0]!.id).toBe(first.id);
  });

  it('puts a turn\'s work in one window and leaves the answer after it', () => {
    const items = [user('go'), thinking(), text('Reading first.'), tool('Read', 'a.ts'), tool('Bash', 'npm test'), thinking(), text('All green.')];
    expect(shape(workWindows(items, false))).toEqual(['user', 'work(5)', 'text']);
  });

  it('keeps narration that more work followed inside, and the trailing text out', () => {
    const items = [user('go'), tool('Read', 'a.ts'), text('Now the tests.'), tool('Bash', 'npm test'), text('One more thing'), text('Done.')];
    const nodes = workWindows(items, false);
    expect(shape(nodes)).toEqual(['user', 'work(3)', 'text', 'text']);
  });

  it('cuts at anything that is not work', () => {
    const items: ContentItem[] = [user('go'), tool('Read', 'a.ts'), tool('Read', 'b.ts'), { kind: 'agent', id: 'ag' }, tool('Bash', 'x'), tool('Bash', 'y')];
    expect(shape(workWindows(items, false))).toEqual(['user', 'work(2)', 'agent', 'work(2)']);
  });

  // Standing alone, it cut the live window and folded it shut mid-turn, and
  // a finished turn came apart around it (measured and reported 2026-11-30).
  it('keeps a web call in its window, live and folded, as a row of its own', () => {
    const search = tool('WebSearch', 'q');
    const items = [user('go'), tool('Read', 'a.ts'), tool('Bash', 'x'), text('Checking the docs.'), search, tool('Read', 'b.ts'), text('Found it.')];
    expect(shape(workWindows(items, true))).toEqual(['user', 'work(5, live)', 'text']);
    const done = workWindows(items, false);
    expect(shape(done)).toEqual(['user', 'work(5)', 'text']);
    const window = done[1] as Extract<RenderNode, { kind: 'work' }>;
    expect(workRows(window.items).map((row) => row.kind), 'opened, it still shows its sources').toEqual(['toolGroup', 'text', 'tool', 'tool']);
    expect(workRows(window.items)[2]!.id).toBe(search.id);
  });

  it('draws a lone call, or a thought and its answer, as it always was', () => {
    expect(shape(workWindows([user('go'), tool('Bash', 'ls'), text('Here.')], false))).toEqual(['user', 'tool', 'text']);
    expect(shape(workWindows([user('go'), thinking(), text('Here.')], false))).toEqual(['user', 'thinking', 'text']);
    expect(shape(workWindows([user('go'), thinking(), text('a'), thinking()], false))).toEqual(['user', 'thinking', 'text', 'thinking']);
  });

  it('marks the last window live while the turn runs, past its narration only', () => {
    const working = [user('go'), tool('Read', 'a.ts'), tool('Bash', 'x'), text('Checking.')];
    expect(shape(workWindows(working, true))).toEqual(['user', 'work(2, live)', 'text']);
    const earlier = [user('go'), tool('Read', 'a.ts'), tool('Bash', 'x'), { kind: 'agent', id: 'ag' } as ContentItem];
    expect(shape(workWindows(earlier, true)), 'a window something else came after is done').toEqual(['user', 'work(2)', 'agent']);
    expect(shape(workWindows(working, false))).toEqual(['user', 'work(2)', 'text']);
  });

  // A limit warning between two calls folded the live window shut mid-turn,
  // and when its share ticked the line moved down and the two halves merged
  // into a window nobody had been watching (measured in the preview,
  // 2026-11-30).
  it('draws a line saying the turn paused after its window, not through it', () => {
    const items = [user('go'), tool('Read', 'a.ts'), tool('Grep', 'x'), paused(), tool('Read', 'b.ts'), text('Checking.')];
    expect(shape(workWindows(items, true))).toEqual(['user', 'work(3, live)', 'waiting', 'text']);
    expect(shape(workWindows(items.slice(0, 4), true)), 'nor does it end the live one').toEqual(['user', 'work(2, live)', 'waiting']);
  });

  // A background command finishing mid-turn is a note. Standing on its own
  // it split a turn into two windows, and after the window it was a line
  // nobody needed (both 2026-11-30): it is folded in with the work.
  it('folds a note in with the work, and leaves one after the answer out', () => {
    const items = [user('go'), tool('Read', 'a.ts'), tool('Bash', 'x'), noted(), tool('Grep', 'y'), text('Done.')];
    expect(shape(workWindows(items, true))).toEqual(['user', 'work(4, live)', 'text']);
    expect(shape(workWindows(items, false))).toEqual(['user', 'work(4)', 'text']);
    expect(shape(workWindows(items.slice(0, 4), true)), 'straight in while the turn works').toEqual(['user', 'work(3, live)']);
    expect(shape(workWindows([user('go'), tool('Read', 'a.ts'), tool('Bash', 'x'), noted(), text('Done.')], false)), 'and one just before the answer').toEqual(['user', 'work(3)', 'text']);
    expect(shape(workWindows([user('go'), tool('Read', 'a.ts'), tool('Bash', 'x'), text('Done.'), noted()], false))).toEqual(['user', 'work(2)', 'text', 'note']);
  });

  // The release review of ae89ce7..HEAD found every note joining a run: the
  // line a turn ends with went behind the fold, and a turn the CLI started
  // after a background task finished merged with the one before it.
  it('leaves the line a turn ends with outside, as it always was', () => {
    expect(shape(workWindows([user('go'), tool('Bash', 'a'), tool('Read', 'b'), tool('Bash', 'c'), ended('Interrupted after 31s')], false))).toEqual(['user', 'work(3)', 'note']);
    expect(shape(workWindows([user('go'), tool('Bash', 'a'), ended('Interrupted after 3s')], false)), 'a lone call stays a row').toEqual(['user', 'tool', 'note']);
  });

  it('keeps a turn the CLI starts after a background task apart from the last one', () => {
    const items = [user('go'), tool('Read', 'a'), tool('Bash', 'b'), text('All tests pass.'), ended(), noted(), tool('Read', 'c'), tool('Bash', 'd')];
    expect(shape(workWindows(items, true))).toEqual(['user', 'work(2)', 'text', 'note', 'note', 'work(2, live)']);
    expect(shape(workWindows([user('go'), tool('Read', 'a'), tool('Bash', 'b'), text('All tests pass.'), noted(), tool('Read', 'c')], true)), 'even with no line between').toEqual(['user', 'work(2)', 'text', 'note', 'tool']);
  });

  it('does not make a window of one call and a note', () => {
    expect(shape(workWindows([user('go'), tool('Bash', 'a'), noted()], true))).toEqual(['user', 'tool', 'note']);
  });

  it('does not count a note as a step or as narration', () => {
    expect(workSummary(workWindows([user('go'), tool('Bash', 'x'), noted(), tool('Bash', 'y')], false).find((node) => node.kind === 'work')!.items as WorkItem[], new Set())).toBe('Ran 2 commands');
  });

  it('leaves a pause where it was when no window forms around it', () => {
    expect(shape(workWindows([user('go'), tool('Read', 'a.ts'), paused(), text('Here.')], false))).toEqual(['user', 'tool', 'waiting', 'text']);
    expect(shape(workWindows([user('go'), paused(), tool('Read', 'a.ts'), tool('Bash', 'x')], false))).toEqual(['user', 'waiting', 'work(2)']);
    expect(shape(workWindows([user('go'), tool('Read', 'a.ts'), tool('Bash', 'x'), text('Done.'), paused()], false))).toEqual(['user', 'work(2)', 'text', 'waiting']);
  });

  it('keeps its key as the window grows, so the rows on screen stay where they are', () => {
    const first = [user('go'), tool('Read', 'a.ts'), tool('Bash', 'x')];
    const later = [...first, text('more'), tool('Bash', 'y')];
    const id = (nodes: RenderNode[]) => nodes.find((node) => node.kind === 'work')?.id;
    expect(id(workWindows(later, true))).toBe(id(workWindows(first, true)));
  });
});

describe('the line a folded window says', () => {
  const summary = (...items: ContentItem[]) => workSummary(items as WorkItem[], new Set());

  it('names the biggest groups and counts the rest', () => {
    expect(
      summary(tool('Bash'), tool('Bash'), tool('Bash'), tool('Read', 'a'), tool('Read', 'b'), edit('a'), tool('Grep'), tool('mcp__x__y'))
    ).toBe('Ran 3 commands, read 2 files, edited 1 file, and 2 more steps');
    expect(summary(tool('Read', 'a'), tool('Bash'), tool('Bash')), 'said in the order first done').toBe('Read 1 file and ran 2 commands');
  });

  it('counts a file once however often it was read or edited', () => {
    expect(summary(tool('Read', 'a'), tool('Read', 'a'), edit('b'), edit('b'))).toBe('Read 1 file and edited 1 file');
  });

  it('does not count thinking or narration as steps', () => {
    expect(summary(thinking(), tool('Bash'))).toBe('Ran 1 command');
  });

  it('says how many notes are folded in with the work, last', () => {
    expect(summary(thinking(), tool('Bash'), text('x'))).toBe('Ran 1 command - 1 note');
    expect(summary(text('a'), tool('Bash', 'x', 'error'), text('b'), tool('Read', 'r'))).toBe('Ran 1 command and read 1 file - 1 failed - 2 notes');
  });

  it('says what failed', () => {
    expect(summary(tool('Bash', 'x', 'error'), tool('Bash'))).toBe('Ran 2 commands - 1 failed');
  });

  it('names the web', () => {
    expect(summary(tool('Read', 'a'), tool('WebSearch', 'q'))).toBe('Read 1 file and checked the web');
    expect(summary(tool('WebFetch', 'u'), tool('WebFetch', 'v'))).toBe('Read 2 web pages');
  });

  it('falls back to a count for tools it has no words for', () => {
    expect(summary(tool('mcp__a__b'), tool('mcp__a__c'))).toBe('Used 2 tools');
  });
});

/**
 * Narration stands in full at the foot until the next call takes it into the
 * window. The transcript draws it leaving from there, so the paragraph folds
 * away rather than vanishing from one frame to the next.
 */
describe('the narration a window has just taken in', () => {
  it('is the text that stood at the foot and is now a row of a window', () => {
    const said = text('Checking the client.');
    const items = [user('go'), tool('Read', 'a.ts'), tool('Grep', 'x'), said];
    const taken = takenIntoWindow(workWindows(items, true), workWindows([...items, tool('Read', 'b.ts')], true));
    expect(taken.map((item) => item.id)).toEqual([said.id]);
  });

  it('is nothing when the text stays out - an answer, or a turn that went on otherwise', () => {
    const items = [user('go'), tool('Read', 'a.ts'), tool('Grep', 'x'), text('Done.')];
    expect(takenIntoWindow(workWindows(items, true), workWindows(items, false))).toEqual([]);
    expect(takenIntoWindow(workWindows(items, true), workWindows([...items, user('next')], true))).toEqual([]);
  });

  it('matches by words too, since a replaced transcript numbers its texts again', () => {
    const before: RenderNode[] = [{ kind: 'text', id: 'x1', text: 'Old session.' }];
    const after: RenderNode[] = [{ kind: 'work', id: 'work-t1', live: true, items: [{ kind: 'text', id: 'x1', text: 'New session.' }] }];
    expect(takenIntoWindow(before, after)).toEqual([]);
  });
});

/**
 * A file change still being written draws no draft when its row will land in
 * a work window: the draft stood under the window and went as the row landed
 * inside it. The prediction has to agree with where the row actually goes.
 */
describe('whether the next edit lands in a work window', () => {
  it.each([
    ['nothing yet', () => []],
    ['a message', () => [user('go')]],
    ['a reply', () => [user('go'), text('first')]],
    ['a lone call', () => [user('go'), tool('Read', 'a.ts')]],
    ['a thought', () => [user('go'), thinking()]],
    ['a call that found sources', () => [user('go'), tool('WebSearch', 'x')]],
    ['a window', () => [user('go'), tool('Read', 'a.ts'), tool('Grep', 'b')]],
    ['a window and its answer', () => [user('go'), tool('Read', 'a.ts'), tool('Grep', 'b'), text('done')]],
    ['a window, then a message', () => [user('go'), tool('Read', 'a.ts'), tool('Grep', 'b'), user('more')]],
    ['a window, then a pause', () => [user('go'), tool('Read', 'a.ts'), tool('Grep', 'b'), paused()]],
    ['a lone call, then a pause', () => [user('go'), tool('Read', 'a.ts'), paused()]],
    ['a pause alone', () => [user('go'), paused()]],
    ['a window, then a note', () => [user('go'), tool('Read', 'a.ts'), tool('Grep', 'b'), noted()]],
  ])('agrees with the windows after %s', (_case, build) => {
    const items = build() as ContentItem[];
    const landing = edit('src/next.ts');
    const before = workWindows(items, true);
    const after = workWindows([...items, landing], true);
    const inWindow = after.some((node) => node.kind === 'work' && node.items.some((item) => item.id === landing.id));
    expect(continuesWork(before)).toBe(inWindow);
  });
});
