import { describe, it, expect } from 'vitest';
import { buildSessionView, createSessionFold } from '../webview-ui/src/session/reducer';
import { createFoldState } from '../webview-ui/src/session/reducer/fold/state';
import { foldOne } from '../webview-ui/src/session/reducer/sessionFold';
import type { RawMessage, SessionView } from '../webview-ui/src/session/types';

/**
 * The incremental fold, held against the from-scratch one.
 *
 * `buildSessionView` folds every message on every call, which is what made a
 * subagent's progress snapshot cost a rebuild of the whole transcript
 * (measured 2026-09-01, +91% of main-thread time over 200 scrolled frames at
 * 317 rows, and it scales with the transcript). `createSessionFold` keeps its
 * state and folds only the tail.
 *
 * Keeping state between calls is the entire risk, so the guard is equivalence
 * rather than a list of cases: for every prefix of a stream, folding
 * incrementally must produce what folding that prefix from scratch produces.
 * A case-by-case test would only ever check the cases whoever wrote it thought
 * of, and every hazard here is of the form "a late frame rewrites something
 * arbitrarily far back" - `settle`, `promoteToAgent`, `dropByKey`,
 * `companion_history_end`. They are listed in `sessionFold.ts`'s header.
 *
 * **What equivalence CANNOT catch, stated so nobody trusts it further than it
 * goes.** `buildSessionView` is now defined in terms of the same `foldOne` and
 * `publish` the incremental fold uses, so it is an oracle for the CACHE and not
 * for the fold - a mistake in a fold is made identically by both sides and
 * compares equal. And `same()` round-trips through JSON, so it is blind to
 * identity: the bug where a published agent node was handed the LIVE bucket
 * array passed every equivalence test in this file and had to be caught in
 * review. The two blocks at the bottom are the ones that would have caught it,
 * and the under-marking sweep below is the one that catches the class.
 */

/** Structural equality, ignoring the identity choices the whole change is about. */
function same(a: SessionView, b: SessionView): void {
  expect(JSON.parse(JSON.stringify(a))).toEqual(JSON.parse(JSON.stringify(b)));
}

/**
 * Feed the stream one message at a time and check every prefix.
 *
 * Every prefix, not just the last: a fold that is right at the end and wrong
 * in the middle is a panel that draws the wrong thing for a second and then
 * corrects itself, which is exactly what nobody would report as a bug.
 */
function agreesAtEveryPrefix(stream: RawMessage[]): void {
  const fold = createSessionFold();
  const seen: RawMessage[] = [];
  for (const message of stream) {
    seen.push(message);
    // A NEW array each time, as `setMessages` produces - the fold must
    // recognise it as the old one plus a tail rather than by identity.
    const now = [...seen];
    same(fold.view(now), buildSessionView(now));
  }
}

const assistant = (parent: string | null, ...content: unknown[]): RawMessage => ({
  type: 'assistant',
  parent_tool_use_id: parent,
  message: { content },
});
const user = (parent: string | null, ...content: unknown[]): RawMessage => ({
  type: 'user',
  parent_tool_use_id: parent,
  message: { content },
});
const text = (body: string, parent: string | null = null) =>
  assistant(parent, { type: 'text', text: body });
const say = (body: string) => user(null, { type: 'text', text: body });
const toolUse = (id: string, name: string, input: unknown, parent: string | null = null) =>
  assistant(parent, { type: 'tool_use', id, name, input });
const toolResult = (id: string, content: unknown, parent: string | null = null) =>
  user(parent, { type: 'tool_result', tool_use_id: id, content });

/** A command and a subagent the turn waits on, both moved to the background while they run. */
const MOVED: RawMessage[] = [
  say('run the tests'),
  toolUse('t1', 'Bash', { command: 'npm test' }),
  toolUse('a1', 'Agent', { subagent_type: 'Explore', description: 'look' }),
  { type: 'system', subtype: 'task_started', task_id: 'k-a', tool_use_id: 'a1', task_type: 'local_agent', is_backgrounded: false },
  { type: 'system', subtype: 'task_started', task_id: 'k-t', tool_use_id: 't1', task_type: 'local_bash', is_backgrounded: false },
  { type: 'system', subtype: 'task_updated', task_id: 'k-t', patch: { is_backgrounded: true } },
  toolResult('t1', 'Command was manually backgrounded by user with ID: k-t.'),
  { type: 'system', subtype: 'task_updated', task_id: 'k-a', patch: { is_backgrounded: true } },
  toolResult('a1', 'Async agent launched successfully.'),
  text('going on'),
  { type: 'system', subtype: 'task_notification', task_id: 'k-t', tool_use_id: 't1', status: 'completed' },
  { type: 'system', subtype: 'task_notification', task_id: 'k-a', tool_use_id: 'a1', status: 'completed' },
];

describe('createSessionFold', () => {
  it('agrees at every prefix of work moved to the background', () => {
    agreesAtEveryPrefix(MOVED);
  });

  it('agrees with the from-scratch fold on an empty stream', () => {
    same(createSessionFold().view([]), buildSessionView([]));
  });

  it('agrees at every prefix of a plain conversation', () => {
    agreesAtEveryPrefix([
      say('hello'),
      assistant(null, { type: 'thinking', thinking: 'pondering' }),
      text('hi there'),
      { type: 'result', subtype: 'success', total_cost_usd: 0.01 },
      say('again'),
      text('and again'),
    ]);
  });

  it('agrees when a tool is settled long after it started', () => {
    // The hazard `settle` embodies: a frame that reaches back and rewrites a
    // row pushed arbitrarily earlier.
    agreesAtEveryPrefix([
      say('go'),
      toolUse('t1', 'Bash', { command: 'ls' }),
      text('while that runs, a paragraph'),
      text('and another'),
      toolUse('t2', 'Read', { file_path: '/tmp/a' }),
      toolResult('t2', 'contents'),
      toolResult('t1', 'listing'),
    ]);
  });

  it('agrees across a subagent that reports progress and then finishes', () => {
    // The frames this change exists for. `task_progress` draws no row and only
    // touches the agent's own node; `task_notification` settles it.
    agreesAtEveryPrefix([
      say('investigate'),
      toolUse('a1', 'Agent', { subagent_type: 'Explore', description: 'look', run_in_background: true }),
      toolResult('a1', 'running in the background'),
      toolUse('a1-t1', 'Bash', { command: 'grep -rn x' }, 'a1'),
      { type: 'system', subtype: 'task_progress', tool_use_id: 'a1', summary: 'searching', usage: { total_tokens: 100, tool_uses: 1, duration_ms: 900 } },
      toolResult('a1-t1', 'a match', 'a1'),
      { type: 'system', subtype: 'task_progress', tool_use_id: 'a1', summary: 'still searching', usage: { total_tokens: 300, tool_uses: 2, duration_ms: 1800 } },
      text('meanwhile, a paragraph on the main thread'),
      { type: 'system', subtype: 'task_notification', tool_use_id: 'a1', status: 'completed', usage: { total_tokens: 400, tool_uses: 3, duration_ms: 2700 } },
    ]);
  });

  it('agrees when a foreground dispatch settles on its own result', () => {
    agreesAtEveryPrefix([
      say('go'),
      toolUse('a2', 'Agent', { subagent_type: 'Explore', description: 'look', run_in_background: false }),
      toolUse('a2-t1', 'Read', { file_path: '/tmp/b' }, 'a2'),
      toolResult('a2-t1', 'contents', 'a2'),
      toolResult('a2', 'the answer'),
    ]);
  });

  it('agrees when a forked skill is promoted by its first nested frame', () => {
    // `promoteToAgent` replaces a row already pushed, in a bucket found by
    // scanning all of them - the second of the three hazards.
    agreesAtEveryPrefix([
      say('/code-review'),
      toolUse('s1', 'Skill', { skill: 'code-review' }),
      text('a paragraph after the call'),
      text('reviewing', 's1'),
      toolUse('s1-t1', 'Read', { file_path: '/tmp/c' }, 's1'),
      toolResult('s1-t1', 'contents', 's1'),
      toolResult('s1', 'done'),
    ]);
  });

  it('agrees across nested subagents', () => {
    agreesAtEveryPrefix([
      say('go'),
      toolUse('a1', 'Agent', { subagent_type: 'Explore', description: 'outer' }),
      toolUse('a2', 'Agent', { subagent_type: 'Explore', description: 'inner' }, 'a1'),
      toolUse('a2-t1', 'Bash', { command: 'ls' }, 'a2'),
      toolResult('a2-t1', 'listing', 'a2'),
      toolResult('a2', 'inner answer', 'a1'),
      toolResult('a1', 'outer answer'),
    ]);
  });

  it('agrees across file edits', () => {
    agreesAtEveryPrefix([
      say('fix it'),
      toolUse('e1', 'Edit', { file_path: '/tmp/a.ts', old_string: 'a', new_string: 'b' }),
      toolResult('e1', 'edited'),
      toolUse('e2', 'Write', { file_path: '/tmp/b.ts', content: 'hello' }),
      toolResult('e2', 'written'),
    ]);
  });

  it('agrees when a waiting notice is superseded by a later one', () => {
    // `dropByKey` splices a row out of the middle of a bucket.
    agreesAtEveryPrefix([
      say('go'),
      { type: 'system', subtype: 'api_retry', attempt: 1, delay_ms: 1000 },
      { type: 'system', subtype: 'api_retry', attempt: 2, delay_ms: 2000 },
      text('through at last'),
    ]);
  });

  it('agrees when history end settles everything still running', () => {
    // `foldHistoryEnd` rewrites status across every bucket and both node maps.
    agreesAtEveryPrefix([
      say('go'),
      toolUse('t1', 'Bash', { command: 'sleep 100' }),
      toolUse('a1', 'Agent', { subagent_type: 'Explore', description: 'look' }),
      { type: 'companion_history_end' },
    ]);
  });

  it('rebuilds from scratch when the transcript is replaced wholesale', () => {
    // The `history` frame path: `setMessages` takes a completely different
    // array, and nothing of the cached state may survive it.
    const fold = createSessionFold();
    const first = [say('one'), text('first answer')];
    same(fold.view(first), buildSessionView(first));
    const second = [say('two'), text('second answer'), text('and more')];
    same(fold.view(second), buildSessionView(second));
    same(fold.view(first), buildSessionView(first));
  });

  it('rebuilds when a message is removed from the middle and re-appended', () => {
    // The `memoryLoaded` path: filter-then-append, so the array is neither the
    // old one nor an extension of it.
    const recall = { type: 'system', subtype: 'memory_recall', companion_auto_memory: true, relevant_memories: [{ path: '/m/a.md', name: 'a', description: 'first' }] } as RawMessage;
    const fold = createSessionFold();
    const before = [recall, say('one'), text('an answer')];
    same(fold.view(before), buildSessionView(before));
    const after = [say('one'), text('an answer'), recall];
    same(fold.view(after), buildSessionView(after));
  });

  it('agrees when the same array is handed back twice', () => {
    const fold = createSessionFold();
    const stream = [say('one'), text('an answer')];
    const once = fold.view(stream);
    const twice = fold.view(stream);
    expect(twice).toBe(once);
    same(twice, buildSessionView(stream));
  });

  it('agrees on a long mixed stream, at every prefix', () => {
    const stream: RawMessage[] = [];
    for (let turn = 0; turn < 12; turn += 1) {
      stream.push(say(`question ${turn}`));
      if (turn % 3 === 0) {
        const id = `a${turn}`;
        stream.push(toolUse(id, 'Agent', { subagent_type: 'Explore', description: `look ${turn}`, run_in_background: true }));
        stream.push(toolResult(id, 'running in the background'));
        stream.push(toolUse(`${id}-t`, 'Bash', { command: 'ls' }, id));
        stream.push({ type: 'system', subtype: 'task_progress', tool_use_id: id, summary: `working ${turn}`, usage: { total_tokens: turn * 10, tool_uses: 1, duration_ms: turn * 100 } });
        stream.push(toolResult(`${id}-t`, 'listing', id));
        stream.push({ type: 'system', subtype: 'task_notification', tool_use_id: id, status: 'completed' });
      }
      if (turn % 4 === 0) {
        stream.push(toolUse(`e${turn}`, 'Edit', { file_path: `/tmp/${turn}.ts`, old_string: 'a', new_string: 'b' }));
        stream.push(toolResult(`e${turn}`, 'edited'));
      }
      stream.push(text(`answer ${turn}`));
      stream.push({ type: 'result', subtype: 'success', total_cost_usd: 0.01 * turn });
    }
    agreesAtEveryPrefix(stream);
  });
});

/**
 * Two different contracts, and only one of them is negotiable.
 *
 * **What a published view may never do** is semantics: once handed out it
 * describes the moment it was made, forever. Any rewrite of this fold - to
 * persistent structures, to immutable folds - still has to hold it.
 *
 * **What it re-uses** is a performance contract: it says the cache kept an
 * identity. That is policy, not truth, and a rewrite satisfying the spirit
 * could legitimately fail the letter. Asserted anyway, because without them
 * the whole change could be a no-op that passes everything above - but
 * whoever does that rewrite may delete those and keep the rest.
 */
describe('createSessionFold identity', () => {
  const base: RawMessage[] = [
    { type: 'user', parent_tool_use_id: null, message: { content: [{ type: 'text', text: 'go' }] } },
    assistant(null, { type: 'tool_use', id: 'a1', name: 'Agent', input: { subagent_type: 'Explore', description: 'look', run_in_background: true } }),
    toolResult('a1', 'running in the background'),
    text('a paragraph on the main thread'),
  ];

  it('keeps the main transcript array when only a subagent reported progress', () => {
    const fold = createSessionFold();
    const before = fold.view([...base]);
    const after = fold.view([
      ...base,
      { type: 'system', subtype: 'task_progress', tool_use_id: 'a1', summary: 'searching', usage: { total_tokens: 10, tool_uses: 1, duration_ms: 100 } },
    ]);
    expect(after.main).toBe(before.main);
  });

  it('still reports the progress on the agent it belongs to', () => {
    const fold = createSessionFold();
    fold.view([...base]);
    const after = fold.view([
      ...base,
      { type: 'system', subtype: 'task_progress', tool_use_id: 'a1', summary: 'searching', usage: { total_tokens: 10, tool_uses: 1, duration_ms: 100 } },
    ]);
    expect(after.agentsById.a1?.progressSummary).toBe('searching');
  });

  it('replaces the main transcript array when a row was actually added', () => {
    const fold = createSessionFold();
    const before = fold.view([...base]);
    const after = fold.view([...base, text('one more paragraph')]);
    expect(after.main).not.toBe(before.main);
  });

  it('gives a subagent box a NEW items array when a row lands in it', () => {
    // The bug this exists for, found in review and invisible to every
    // equivalence test above: `publish` handed the node the LIVE bucket. A
    // memoized `ContentItemList` compares that prop, so once the box had
    // mounted its rows never changed again - the subagent froze at whatever it
    // held first, until something forced a rebuild from scratch.
    const stream = [...base, toolUse('a1-t1', 'Bash', { command: 'ls' }, 'a1')];
    const fold = createSessionFold();
    const before = fold.view([...stream]);
    const held = before.agentsById.a1?.items;
    const after = fold.view([...stream, toolUse('a1-t2', 'Read', { file_path: '/tmp/x' }, 'a1')]);
    expect(after.agentsById.a1?.items).not.toBe(held);
    expect(after.agentsById.a1?.items).toHaveLength(2);
    // And the view already handed out still describes the moment it was made:
    // a live array does not merely fail to change, it changes RETROACTIVELY.
    expect(held).toHaveLength(1);
  });

  it('leaves the workflow map alone when only a subagent reported progress', () => {
    // Marking both maps for every task_* frame rebuilt `workflowsById` several
    // times a second during a background run, which is a new `WorkflowsContext`
    // and every workflow anchor re-rendering for nothing.
    const fold = createSessionFold();
    const before = fold.view([...base]);
    const after = fold.view([
      ...base,
      { type: 'system', subtype: 'task_progress', tool_use_id: 'a1', summary: 'searching', usage: { total_tokens: 10, tool_uses: 1, duration_ms: 100 } },
    ]);
    expect(after.workflowsById).toBe(before.workflowsById);
  });

  it('settles a row IN PLACE, so a row object is not a change signal', () => {
    // Pinned because a component built on the opposite. `FileEdit` asked the
    // host where an edit landed from an effect keyed on `[item, locate]`, and
    // that worked only because the fold used to re-allocate every item on
    // every arriving frame. It does not any more: the array is new, the row
    // inside it is the same object with a new `status`. An effect that wants
    // to know a row settled has to key on the FIELD.
    const stream = [...base, toolUse('t1', 'Bash', { command: 'ls' })];
    const fold = createSessionFold();
    const before = fold.view([...stream]);
    const row = before.main.find((item) => item.id === 't1');
    expect(row && 'status' in row ? row.status : undefined).toBe('running');
    const after = fold.view([...stream, toolResult('t1', 'listing')]);
    expect(after.main.find((item) => item.id === 't1')).toBe(row);
    expect(row && 'status' in row ? row.status : undefined).toBe('done');
  });

  it('replaces the main array when a row already in it was settled', () => {
    // The trap the whole publication step exists for: the fold mutates the
    // item in place, so keeping the array here would leave the old status on
    // screen with no way for anything to notice.
    const stream = [...base, toolUse('t1', 'Bash', { command: 'ls' })];
    const fold = createSessionFold();
    const before = fold.view([...stream]);
    const after = fold.view([...stream, toolResult('t1', 'listing')]);
    expect(after.main).not.toBe(before.main);
    const settled = after.main.find((item) => item.id === 't1');
    expect(settled && 'status' in settled ? settled.status : undefined).toBe('done');
  });
});

/**
 * The standing guard on `state.touched`, in the spirit of `src/survivesReload.ts`.
 *
 * The whole publication step trusts eleven folds to SAY what they changed. The
 * only thing enforcing that today is a comment reading "mark liberally" - and
 * it has already been got wrong twice inside one change: once by marking too
 * much (every `task_*` frame marked both node maps, rebuilding `workflowsById`
 * several times a second) and once by marking correctly and then publishing a
 * live array anyway.
 *
 * So this sweeps rather than lists. It fingerprints every bucket and every node
 * before a frame and after it, and fails when something changed that the fold
 * did not mark. A fold added next month is covered the day it is added, by the
 * streams that already exist - nobody has to remember to add it here.
 *
 * Under-marking is the direction that matters: a row whose value changed while
 * its bucket keeps its published identity is a stale row on screen with nothing
 * able to notice. Over-marking only costs a re-render, so it is not asserted.
 */
describe('touched covers everything the folds changed', () => {
  const print = (value: unknown) => JSON.stringify(value ?? null);

  /** Every bucket and node, by key, as a string. */
  function fingerprint(state: ReturnType<typeof createFoldState>): Map<string, string> {
    const out = new Map<string, string>();
    for (const [key, bucket] of state.buckets) {
      out.set(`bucket:${key}`, print(bucket));
    }
    for (const [id, agent] of state.agents) {
      // `items` and `children` are assigned at publication, never by a fold.
      out.set(`agent:${id}`, print({ ...agent, items: undefined, children: undefined }));
    }
    for (const [id, workflow] of state.workflows) {
      out.set(`workflow:${id}`, print(workflow));
    }
    return out;
  }

  function sweep(stream: RawMessage[]): void {
    const state = createFoldState();
    for (const message of stream) {
      const before = fingerprint(state);
      foldOne(state, message);
      const after = fingerprint(state);
      for (const [key, value] of after) {
        if (before.get(key) === value) {
          continue;
        }
        const [kind, id] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];
        const marked =
          kind === 'bucket'
            ? state.touched.buckets.has(id)
            : kind === 'agent'
              ? state.touched.agents.has(id) || state.touched.buckets.has(id)
              : state.touched.workflows.has(id);
        expect(
          marked,
          `${key} changed but was not marked, folding ${print(message).slice(0, 120)}`
        ).toBe(true);
      }
      // Publication is what clears the marks; the fold under test does not.
      state.touched.buckets.clear();
      state.touched.agents.clear();
      state.touched.workflows.clear();
    }
  }

  it('marks everything a plain conversation changes', () => {
    sweep([say('hello'), text('hi'), { type: 'result', subtype: 'success' }]);
  });

  it('marks everything a settled tool changes', () => {
    sweep([say('go'), toolUse('t1', 'Bash', { command: 'ls' }), text('a paragraph'), toolResult('t1', 'listing')]);
  });

  it('marks everything a move to the background changes', () => {
    sweep(MOVED);
  });

  it('marks everything a subagent changes', () => {
    sweep([
      say('go'),
      toolUse('a1', 'Agent', { subagent_type: 'Explore', description: 'look', run_in_background: true }),
      toolResult('a1', 'running in the background'),
      toolUse('a1-t1', 'Bash', { command: 'ls' }, 'a1'),
      { type: 'system', subtype: 'task_progress', tool_use_id: 'a1', summary: 'searching', usage: { total_tokens: 10, tool_uses: 1, duration_ms: 100 } },
      toolResult('a1-t1', 'listing', 'a1'),
      { type: 'system', subtype: 'task_notification', tool_use_id: 'a1', status: 'completed' },
    ]);
  });

  it('marks everything a forked skill changes', () => {
    sweep([
      say('/code-review'),
      toolUse('s1', 'Skill', { skill: 'code-review' }),
      text('reviewing', 's1'),
      toolResult('s1', 'done'),
    ]);
  });

  it('marks everything a waiting notice and its replacement change', () => {
    sweep([
      say('go'),
      { type: 'system', subtype: 'api_retry', attempt: 1, delay_ms: 1000 },
      { type: 'system', subtype: 'api_retry', attempt: 2, delay_ms: 2000 },
      text('through at last'),
    ]);
  });

  it('marks everything history end changes', () => {
    sweep([
      say('go'),
      toolUse('t1', 'Bash', { command: 'sleep 100' }),
      toolUse('a1', 'Agent', { subagent_type: 'Explore', description: 'look' }),
      { type: 'companion_history_end' },
    ]);
  });

  it('marks everything a workflow changes', () => {
    sweep([
      say('go'),
      toolUse('wf1', 'Workflow', { name: 'review' }),
      { type: 'system', subtype: 'task_progress', tool_use_id: 'wf1', summary: 'reviewing', workflow_progress: [{ type: 'workflow_phase', index: 1, title: 'Review' }] },
      { type: 'system', subtype: 'task_notification', tool_use_id: 'wf1', status: 'completed' },
    ]);
  });

  it('marks everything the long mixed stream changes', () => {
    const stream: RawMessage[] = [];
    for (let turn = 0; turn < 8; turn += 1) {
      stream.push(say(`question ${turn}`));
      const id = `a${turn}`;
      stream.push(toolUse(id, 'Agent', { subagent_type: 'Explore', description: `look ${turn}`, run_in_background: true }));
      stream.push(toolResult(id, 'running in the background'));
      stream.push({ type: 'system', subtype: 'task_progress', tool_use_id: id, summary: `working ${turn}`, usage: { total_tokens: turn, tool_uses: 1, duration_ms: turn } });
      stream.push(toolUse(`e${turn}`, 'Edit', { file_path: `/tmp/${turn}.ts`, old_string: 'a', new_string: 'b' }));
      stream.push(toolResult(`e${turn}`, 'edited'));
      stream.push(text(`answer ${turn}`));
      stream.push({ type: 'system', subtype: 'task_notification', tool_use_id: id, status: 'completed' });
    }
    sweep(stream);
  });
});
