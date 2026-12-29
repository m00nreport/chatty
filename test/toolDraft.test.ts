import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDraftStore, draftFrom, leavingHeight, partialStrings } from '../webview-ui/src/session/toolDraft';
import { buildSessionView, continuesRun, groupForDisplay } from '../webview-ui/src/session/reducer';
import { callKind } from '../webview-ui/src/session/reducer/toolDisplay';
import type { CallKind } from '../webview-ui/src/session/reducer/toolDisplay';
import type { ContentItem } from '../webview-ui/src/session/types';
import { SHOW_FILE_TOOL_PERMISSION } from '../src/previewNames';
import { PLAN_SERVER } from '../src/planNames';

/** Every prefix of a JSON text, the way the stream hands it over in pieces. */
const prefixes = (json: string) => Array.from({ length: json.length + 1 }, (_, at) => json.slice(0, at));

describe('reading a tool input that is still arriving', () => {
  it('reads finished and unfinished string values', () => {
    expect(partialStrings('{"file_path": "src/a.ts", "content": "one\\ntw')).toEqual({
      values: { file_path: 'src/a.ts', content: 'one\ntw' },
      open: 'content',
    });
  });

  it('decodes every escape, unicode included', () => {
    expect(partialStrings('{"content": "a\\"b\\\\c\\td\\u00e9\\/"}').values).toEqual({
      content: 'a"b\\c\td\u00e9/',
    });
  });

  it('never throws and never goes backwards on any prefix', () => {
    const json = JSON.stringify({
      file_path: 'C:\\work\\a.ts',
      edits: [{ old_string: 'x}', new_string: '{"y"' }],
      replace_all: false,
      content: 'line "one"\nline \\two\\\n\u0436\u00e9',
    });
    let seen = '';
    for (const prefix of prefixes(json)) {
      const content = partialStrings(prefix).values.content ?? '';
      expect(content.startsWith(seen)).toBe(true);
      seen = content;
    }
    // The whole text reads exactly as JSON.parse reads it.
    const whole = JSON.parse(json);
    expect(partialStrings(json)).toEqual({
      values: { file_path: whole.file_path, content: whole.content },
    });
  });

  it('holds back an escape that has not finished arriving', () => {
    expect(partialStrings('{"content": "a\\').values).toEqual({ content: 'a' });
    expect(partialStrings('{"content": "a\\u00').values).toEqual({ content: 'a' });
    // Half a surrogate pair waits for the other half, and is whole with it.
    expect(partialStrings('{"content": "a\\ud83d').values).toEqual({ content: 'a' });
    expect(partialStrings('{"content": "a\\ud83d\\ude00').values).toEqual({ content: 'a\u{1F600}' });
    // Not hex is never decoded into a character it is not.
    expect(partialStrings('{"content": "a\\uZZZZ"}').values).toEqual({ content: 'a' });
  });

  it('skips a value that is not a string, nested strings and all', () => {
    expect(partialStrings('{"edits": [{"a": "}, \\"x"}], "b": 2, "c": "d"}')).toEqual({
      values: { c: 'd' },
    });
  });

  it('has nothing to say before a key has finished', () => {
    expect(partialStrings('')).toEqual({ values: {} });
    expect(partialStrings('{"file_pa')).toEqual({ values: {} });
    expect(partialStrings('{"file_path"')).toEqual({ values: {} });
  });
});

describe('a tool call the model is still writing', () => {
  it('names the file and counts what has been written so far', () => {
    const draft = draftFrom('Write', '{"file_path": "/repo/src/poem.md", "content": "a\\nb\\nc\\nd\\ne\\nf');
    expect(draft).toMatchObject({
      kind: 'edit',
      path: '/repo/src/poem.md',
      lines: 6,
      tail: ['c', 'd', 'e', 'f'],
      heading: 'Writing poem.md',
    });
  });

  it('does not count the newline a file ends on as a line', () => {
    expect(draftFrom('Write', '{"file_path": "a", "content": "a\\nb\\n')).toMatchObject({
      lines: 2,
      tail: ['a', 'b'],
    });
  });

  it('says it is writing a file before the path has arrived', () => {
    expect(draftFrom('Write', '')).toMatchObject({ kind: 'edit', path: '', lines: 0, heading: 'Writing a file' });
  });

  it('waits for the whole path rather than naming the file a piece at a time', () => {
    // It read "Writing po", then "Writing poem.m", on its way to the name.
    expect(draftFrom('Write', '{"file_path": "/repo/src/po')).toMatchObject({
      path: '',
      heading: 'Writing a file',
    });
    expect(draftFrom('Write', '{"file_path": "/repo/src/poem.md", "con')).toMatchObject({
      path: '/repo/src/poem.md',
      heading: 'Writing poem.md',
    });
  });

  it('reads an Edit as editing, by its new text', () => {
    const draft = draftFrom('Edit', '{"file_path": "C:\\\\repo\\\\a.ts", "old_string": "x", "new_string": "y\\nz');
    expect(draft).toMatchObject({ kind: 'edit', path: 'C:\\repo\\a.ts', lines: 2, heading: 'Editing a.ts' });
  });

  it('reads any other tool by the same field its finished row shows', () => {
    expect(draftFrom('Bash', '{"command": "npm run te')).toMatchObject({
      kind: 'tool',
      name: 'Bash',
      summary: 'npm run te',
      heading: 'Writing a command',
    });
  });

  it('shows nothing for the plan tools, which report into the pin', () => {
    expect(draftFrom('mcp__companion__set_plan', '{"items": [')).toBeUndefined();
  });
});

describe('the draft store', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('holds the call being written and lets go when it is finished', () => {
    const store = createDraftStore();
    store.start(1, 't1', 'Write');
    store.append(1, '{"file_path": "a.md", "content": "x');
    expect(store.read()).toMatchObject({ path: 'a.md', lines: 1 });
    store.stop(1);
    expect(store.read()).toBeUndefined();
  });

  it('ignores pieces of a block it is not holding', () => {
    const store = createDraftStore();
    store.start(1, 't1', 'Write');
    store.append(2, '{"file_path": "b.md"');
    store.stop(2);
    expect(store.read()).toMatchObject({ path: '' });
  });

  it('lets go when the finished call arrives first', () => {
    const store = createDraftStore();
    store.start(0, 't1', 'Bash');
    store.settle(['t2']);
    expect(store.read()).toBeDefined();
    store.settle(['t1']);
    expect(store.read()).toBeUndefined();
  });

  it('tells its readers at most once per interval while text pours in', () => {
    const store = createDraftStore();
    const heard = vi.fn();
    store.subscribe(heard);
    store.start(0, 't1', 'Write');
    expect(heard).toHaveBeenCalledTimes(1);
    for (let piece = 0; piece < 50; piece += 1) {
      store.append(0, 'x');
    }
    expect(heard).toHaveBeenCalledTimes(1);
    vi.runOnlyPendingTimers();
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('hands back the same snapshot until something changes', () => {
    const store = createDraftStore();
    store.start(0, 't1', 'Write');
    store.append(0, '{"file_path": "a"');
    expect(store.read()).toBe(store.read());
  });

  it('stays quiet when cleared with nothing in it', () => {
    const store = createDraftStore();
    const heard = vi.fn();
    store.subscribe(heard);
    store.clear();
    expect(heard).not.toHaveBeenCalled();
  });
});

/**
 * Reported 2026-11-11: at the bottom of a long conversation the whole text
 * jumped up and back down every time a Bash call started. The finished row
 * lands ABOVE the draft it replaces, so for one `--motion` both were in the
 * transcript - the scroller followed the growth up, then slid back down as
 * the draft folded. Measured with `scripts/probe-bash-jump.mjs`: 26px up,
 * then 26px down over ~120ms, on every call.
 */
describe('how much of a let-go draft folds away', () => {
  const GAP = 12;

  it('none, when the row that replaced it is as tall: the swap moves nothing', () => {
    // A Bash draft and its row are the same line; the row brings a gap of its own.
    expect(leavingHeight(26, 26 + GAP)).toBe(0);
  });

  it('none, when the row is taller than the draft', () => {
    expect(leavingHeight(26, 120 + GAP)).toBe(0);
  });

  it('only the height the transcript did not gain', () => {
    // A 99px Write draft replaced by its 19px edit row.
    expect(leavingHeight(99, 19 + GAP)).toBe(99 - 19 - GAP);
  });

  it('all of it, when the call joined a closed run and added nothing', () => {
    expect(leavingHeight(26, 0)).toBe(26);
  });

  it('never more than itself, when the transcript shrank above it in the same commit', () => {
    // The window over a long transcript drops its oldest blocks while following.
    expect(leavingHeight(26, -4000)).toBe(26);
  });
});

/**
 * A call that will fold into a closed run draws no draft (2026-11-11, the
 * owner's choice): its line appeared while it was written and vanished into
 * "N tool calls" when it landed, and at the bottom of a long conversation that
 * moved the whole text up and back down on every call of a run. What a call
 * becomes is `callKind`, read by the fold for the finished frame and by the
 * draft from the name alone - so this runs the fold for a call of every kind.
 */
describe('what a call becomes', () => {
  /** The transcript item each kind lands as; none for a hidden one. */
  const ITEM: Record<CallKind, ContentItem['kind'] | undefined> = {
    hidden: undefined,
    agent: 'agent',
    workflow: 'workflow',
    edit: 'edit',
    preview: 'preview',
    peer: 'peer',
    row: 'tool',
  };
  const INPUTS: Record<string, Record<string, unknown>> = {
    [`mcp__${PLAN_SERVER}__advance_plan`]: {},
    MultiEdit: { file_path: 'a.md', edits: [{ old_string: 'x', new_string: 'y' }] },
    NotebookEdit: { notebook_path: 'a.ipynb', new_source: 'x' },
    Bash: { command: 'npm test' },
    Read: { file_path: 'a.ts' },
    Grep: { pattern: 'x' },
    WebSearch: { query: 'x' },
    Skill: { skill: 'simplify' },
    mcp__someserver__lookup: { id: 1 },
    Agent: { description: 'check it', subagent_type: 'general-purpose', prompt: 'x' },
    Task: { description: 'check it', subagent_type: 'general-purpose', prompt: 'x' },
    Workflow: { description: 'review', script: 'x' },
    Write: { file_path: 'a.md', content: 'x' },
    Edit: { file_path: 'a.md', old_string: 'x', new_string: 'y' },
    SendMessage: { to: 'other', message: 'hi' },
    [SHOW_FILE_TOOL_PERMISSION]: { path: 'shot.png' },
  };

  it.each(Object.keys(INPUTS))('agrees with the fold for %s', (name) => {
    const view = buildSessionView([
      { type: 'user', parent_tool_use_id: null, message: { role: 'user', content: 'go' } },
      {
        type: 'assistant',
        parent_tool_use_id: null,
        message: { content: [{ type: 'tool_use', id: 'c1', name, input: INPUTS[name] }] },
      },
    ]);
    const landed = view.main.find((item) => item.id === 'c1');
    expect(landed?.kind).toBe(ITEM[callKind(name)]);
  });

  it('is checked above for every kind there is', () => {
    expect(new Set(Object.keys(INPUTS).map(callKind))).toEqual(new Set(Object.keys(ITEM)));
  });

  it('is what the draft says about itself', () => {
    expect(draftFrom('Bash', '{"command":"ls"}')).toMatchObject({ kind: 'tool', row: true });
    expect(draftFrom('Agent', '{"description":"x"}')).toMatchObject({ kind: 'tool', row: false });
  });
});

describe('whether the next plain call joins the last block', () => {
  const tool = (id: string, web = false): ContentItem =>
    ({ kind: 'tool', id, name: 'Bash', summary: 'ls', detail: 'ls', status: 'done', ...(web ? { web: { mode: 'search', sources: [] } } : {}) }) as ContentItem;
  const said = (id: string): ContentItem => ({ kind: 'text', id, text: 'x' }) as ContentItem;

  it.each([
    ['nothing yet', []],
    ['a reply', [said('a')]],
    ['a lone call', [said('a'), tool('b')]],
    ['a run', [said('a'), tool('b'), tool('c')]],
    ['a call that found sources', [said('a'), tool('b', true)]],
    ['a reply after a run', [tool('b'), tool('c'), said('d')]],
  ])('agrees with the grouping after %s', (_case, items) => {
    const before = groupForDisplay(items as ContentItem[]);
    const after = groupForDisplay([...(items as ContentItem[]), tool('next')]);
    expect(continuesRun(before)).toBe(after.length === before.length);
  });
});
