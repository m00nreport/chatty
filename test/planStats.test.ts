import { describe, expect, it } from 'vitest';
import {
  NO_PLAN_STATS,
  nextPlanStats,
  retimeSteps,
  statsFor,
  sumStats,
  type PlanStats,
} from '../src/planStats';
import type { PlanItem } from '../src/planTool';

/** A plan with one step in progress at `at`, the rest pending. */
function planOn(titles: string[], at: number): PlanItem[] {
  return titles.map((title, index) => ({
    title,
    status: index < at ? 'completed' : index === at ? 'in_progress' : 'pending',
  }));
}

const DONE = (titles: string[]): PlanItem[] =>
  titles.map((title) => ({ title, status: 'completed' as const }));

/** The three events one API call produces, as the SDK sends them. */
function apiCall(input: number, output: number) {
  return [
    { type: 'stream_event', event: { type: 'message_start', message: { usage: { input_tokens: input, output_tokens: 0 } } } },
    { type: 'stream_event', event: { type: 'message_delta', usage: { input_tokens: input, output_tokens: output } } },
    { type: 'stream_event', event: { type: 'message_stop' } },
  ];
}

/** A tool call, as one assistant message carrying one content block. */
function toolCall(name: string, input: unknown, parent: string | null = null) {
  return {
    type: 'assistant',
    parent_tool_use_id: parent,
    message: { content: [{ type: 'tool_use', id: 't1', name, input }] },
  };
}

/** Fold a run of messages against one unchanging plan. */
function fold(messages: unknown[], items: PlanItem[], startAt = 0): PlanStats {
  let state = NO_PLAN_STATS;
  messages.forEach((message, index) => {
    state = nextPlanStats(state, message, items, startAt + index);
  });
  return state;
}

describe('nextPlanStats - tokens', () => {
  it('charges a settled API call to the step in progress', () => {
    const items = planOn(['one', 'two'], 0);
    const state = fold(apiCall(100, 40), items);
    expect(state.steps.one.tokens).toBe(140);
    expect(state.steps.two).toBeUndefined();
  });

  it('counts nothing the cache did', () => {
    const items = planOn(['one'], 0);
    const state = fold(
      [
        { type: 'stream_event', event: { type: 'message_start', message: { usage: { input_tokens: 10, output_tokens: 0, cache_read_input_tokens: 720_000, cache_creation_input_tokens: 5000 } } } },
        { type: 'stream_event', event: { type: 'message_delta', usage: { input_tokens: 10, output_tokens: 7, cache_read_input_tokens: 720_000 } } },
        { type: 'stream_event', event: { type: 'message_stop' } },
      ],
      items
    );
    // 17, not 1.4M: the same rule liveTokens.ts holds, read through it.
    expect(state.steps.one.tokens).toBe(17);
  });

  it('charges a call that has not finished to nobody yet', () => {
    const items = planOn(['one'], 0);
    const state = fold(apiCall(100, 40).slice(0, 2), items);
    expect(state.steps.one?.tokens ?? 0).toBe(0);
  });

  it('drops tokens that settle while no step is in progress', () => {
    const state = fold(apiCall(100, 40), DONE(['one']));
    expect(state.steps.one?.tokens ?? 0).toBe(0);
  });

  it('adds a second call to the same step', () => {
    const items = planOn(['one'], 0);
    let state = fold(apiCall(100, 40), items);
    apiCall(10, 5).forEach((message, index) => {
      state = nextPlanStats(state, message, items, 100 + index);
    });
    expect(state.steps.one.tokens).toBe(155);
  });

  it('survives the reset a new turn makes, without charging a negative', () => {
    const items = planOn(['one'], 0);
    let state = fold(apiCall(100, 40), items);
    state = nextPlanStats(state, { type: 'result', subtype: 'success' }, items, 50);
    expect(state.steps.one.tokens).toBe(140);
    apiCall(20, 10).forEach((message, index) => {
      state = nextPlanStats(state, message, items, 60 + index);
    });
    expect(state.steps.one.tokens).toBe(170);
  });
});

describe('nextPlanStats - subagent totals', () => {
  const progress = (taskId: string, total: number) => ({
    type: 'system',
    subtype: 'task_progress',
    task_id: taskId,
    usage: { total_tokens: total },
  });

  it('charges the delta, not the running total, so a repeat costs nothing', () => {
    const items = planOn(['one'], 0);
    const state = fold([progress('a', 500), progress('a', 900), progress('a', 900)], items);
    expect(state.steps.one.agentTokens).toBe(900);
  });

  it('keeps a grand total out of the in-and-out figure', () => {
    const items = planOn(['one'], 0);
    const state = fold([...apiCall(100, 40), progress('a', 500)], items);
    expect(state.steps.one.tokens).toBe(140);
    expect(state.steps.one.agentTokens).toBe(500);
  });

  it('splits one agent across the steps it ran under', () => {
    let state = nextPlanStats(NO_PLAN_STATS, progress('a', 300), planOn(['one', 'two'], 0), 0);
    state = nextPlanStats(state, progress('a', 1000), planOn(['one', 'two'], 1), 10);
    expect(state.steps.one.agentTokens).toBe(300);
    expect(state.steps.two.agentTokens).toBe(700);
  });

  it('ignores a progress frame with no task id or no usage', () => {
    const items = planOn(['one'], 0);
    const state = fold(
      [
        { type: 'system', subtype: 'task_progress', usage: { total_tokens: 10 } },
        { type: 'system', subtype: 'task_progress', task_id: 'a' },
      ],
      items
    );
    expect(state.steps.one?.agentTokens ?? 0).toBe(0);
  });
});

describe('nextPlanStats - files', () => {
  it('records the file a change touched, once', () => {
    const items = planOn(['one'], 0);
    const state = fold(
      [
        toolCall('Edit', { file_path: '/a.ts', old_string: 'x', new_string: 'y' }),
        toolCall('Edit', { file_path: '/a.ts', old_string: 'y', new_string: 'z' }),
        toolCall('Write', { file_path: '/b.ts', content: 'hi' }),
      ],
      items
    );
    expect(state.steps.one.files).toEqual(['/a.ts', '/b.ts']);
  });

  it('reads MultiEdit and NotebookEdit too', () => {
    const items = planOn(['one'], 0);
    const state = fold(
      [
        toolCall('MultiEdit', { file_path: '/a.ts', edits: [] }),
        toolCall('NotebookEdit', { notebook_path: '/n.ipynb', new_source: 'x' }),
      ],
      items
    );
    expect(state.steps.one.files).toEqual(['/a.ts', '/n.ipynb']);
  });

  it('ignores tools that change nothing', () => {
    const items = planOn(['one'], 0);
    const state = fold(
      [toolCall('Read', { file_path: '/a.ts' }), toolCall('Bash', { command: 'ls' })],
      items
    );
    expect(state.steps.one?.files ?? []).toEqual([]);
  });

  it("counts a subagent's edit under the step that spawned it", () => {
    const items = planOn(['one'], 0);
    const state = fold([toolCall('Write', { file_path: '/a.ts', content: 'x' }, 'agent-1')], items);
    expect(state.steps.one.files).toEqual(['/a.ts']);
  });

  it('is unmoved by a message that is not a message', () => {
    const items = planOn(['one'], 0);
    const state = fold([undefined, null, 42, 'text', {}, { type: 'assistant' }], items);
    expect(state.steps.one?.files ?? []).toEqual([]);
  });
});

describe('nextPlanStats - time', () => {
  it('times a step from the moment it opens to the moment it closes', () => {
    let state = nextPlanStats(NO_PLAN_STATS, {}, planOn(['one', 'two'], 0), 1000);
    state = nextPlanStats(state, {}, planOn(['one', 'two'], 1), 4000);
    expect(state.steps.one.ms).toBe(3000);
  });

  it('closes the last step when the plan finishes', () => {
    let state = nextPlanStats(NO_PLAN_STATS, {}, planOn(['one'], 0), 1000);
    state = nextPlanStats(state, {}, DONE(['one']), 2500);
    expect(state.steps.one.ms).toBe(1500);
  });

  it('adds the time up when a step is opened again', () => {
    let state = nextPlanStats(NO_PLAN_STATS, {}, planOn(['one', 'two'], 0), 0);
    state = nextPlanStats(state, {}, planOn(['one', 'two'], 1), 1000);
    state = nextPlanStats(state, {}, planOn(['one', 'two'], 0), 2000);
    state = nextPlanStats(state, {}, DONE(['one', 'two']), 2500);
    expect(state.steps.one.ms).toBe(1500);
    expect(state.steps.two.ms).toBe(1000);
  });

  it('does not run the clock backwards', () => {
    let state = nextPlanStats(NO_PLAN_STATS, {}, planOn(['one', 'two'], 0), 5000);
    state = nextPlanStats(state, {}, planOn(['one', 'two'], 1), 1000);
    expect(state.steps.one.ms).toBe(0);
  });

  it('keeps what a surviving step already earned when the plan is re-recorded', () => {
    let state = nextPlanStats(NO_PLAN_STATS, {}, planOn(['one', 'two'], 0), 0);
    state = nextPlanStats(state, {}, planOn(['one', 'extra', 'two'], 1), 1000);
    expect(state.steps.one.ms).toBe(1000);
    expect(state.steps.extra.ms).toBe(0);
  });
});

describe('retimeSteps', () => {
  it('closes the open step without charging the message again', () => {
    const items = planOn(['one'], 0);
    let state = fold(apiCall(100, 40), items, 1000);
    state = retimeSteps(state, DONE(['one']), 5000);
    expect(state.steps.one.tokens).toBe(140);
    expect(state.steps.one.ms).toBe(4000);
  });
});

describe('statsFor and sumStats', () => {
  it('lines the figures up with the plan, zero where nothing was recorded', () => {
    const items = planOn(['one', 'two'], 0);
    const state = fold(apiCall(100, 40), items);
    const list = statsFor(state, DONE(['one', 'two']));
    expect(list).toHaveLength(2);
    expect(list[0].tokens).toBe(140);
    expect(list[1]).toEqual({ ms: 0, tokens: 0, agentTokens: 0, files: [] });
  });

  it('counts the open step, so a live figure is not zero until it closes', () => {
    const items = planOn(['one'], 0);
    let state = nextPlanStats(NO_PLAN_STATS, {}, items, 1000);
    state = nextPlanStats(state, {}, items, 3000);
    expect(statsFor(state, items, 4000)[0].ms).toBe(3000);
  });

  it('adds the steps up, and counts a file touched twice once', () => {
    const total = sumStats([
      { ms: 1000, tokens: 10, agentTokens: 5, files: ['/a.ts'] },
      { ms: 500, tokens: 3, agentTokens: 0, files: ['/a.ts', '/b.ts'] },
    ]);
    expect(total).toEqual({ ms: 1500, tokens: 13, agentTokens: 5, files: ['/a.ts', '/b.ts'] });
  });

  it('sums nothing to zero rather than to NaN', () => {
    expect(sumStats([])).toEqual({ ms: 0, tokens: 0, agentTokens: 0, files: [] });
  });
});
