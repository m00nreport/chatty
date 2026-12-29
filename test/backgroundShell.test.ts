import { describe, it, expect, vi } from 'vitest';
import type { Query } from '@anthropic-ai/claude-agent-sdk';
import { buildSessionView, describeActivity } from '../webview-ui/src/session/reducer';
import { createTaskOutputStore, liveShells, outputHeading, plainOutput } from '../webview-ui/src/session/taskOutput';
import { readTaskOutput } from '../src/sessionManager/queryControls';
import type { RawMessage } from '../webview-ui/src/session/types';

/**
 * A background Bash command and a Monitor, as the stream reports them.
 *
 * Measured with `scripts/probe-background-shell.mjs` against Claude Code
 * 2.1.288 (2026-10-03). Both are `task_type: 'local_bash'`, named by the tool
 * call's id, and `task_started` lands BEFORE the tool's immediate "running in
 * background" result. `task_notification` ends them. `getTaskOutput` read a
 * tail that grew a line every two seconds and closed with
 * `[exited with code 0]`; a made-up id was refused.
 */

const TU = 'toolu_example03';

const call = (name: string, input: Record<string, unknown>, id = TU): RawMessage => ({
  type: 'assistant',
  parent_tool_use_id: null,
  message: { id: `m-${id}`, content: [{ type: 'tool_use', id, name, input }] },
});

const started = (extra: Record<string, unknown> = {}, id = TU): RawMessage => ({
  type: 'system',
  subtype: 'task_started',
  task_id: 'bexample1',
  tool_use_id: id,
  description: 'Background loop',
  is_backgrounded: true,
  task_type: 'local_bash',
  ...extra,
});

const launched = (id = TU): RawMessage => ({
  type: 'user',
  parent_tool_use_id: null,
  message: {
    content: [{ type: 'tool_result', tool_use_id: id, content: 'Command running in background with ID: bexample1.' }],
  },
});

const ended = (id = TU): RawMessage => ({
  type: 'system',
  subtype: 'task_notification',
  task_id: 'bexample1',
  tool_use_id: id,
  status: 'completed',
  output_file: 'C:\\tmp\\bexample1.output',
  summary: 'Background command "Background loop" completed (exit code 0)',
});

const LOOP = { command: 'for i in 1 2 3; do echo line $i; sleep 2; done', run_in_background: true };

function tool(view: ReturnType<typeof buildSessionView>) {
  return view.main.find((item) => item.kind === 'tool');
}

describe('a background command in the transcript', () => {
  it('carries the task id that reads its output and stops it', () => {
    const view = buildSessionView([call('Bash', LOOP), started(), launched()]);
    expect(tool(view)).toMatchObject({ status: 'running', taskId: 'bexample1' });
  });

  it('does the same for a Monitor, which the CLI runs as the same kind of task', () => {
    const monitor = { description: 'count to four', timeout_ms: 60000, command: 'echo tick' };
    const view = buildSessionView([call('Monitor', monitor), started({ task_id: 'bu4pqd0f2' }), launched()]);
    expect(tool(view)).toMatchObject({ status: 'running', taskId: 'bu4pqd0f2' });
  });

  it('keeps the id once it has ended, so the last of the output can still be read', () => {
    const view = buildSessionView([call('Bash', LOOP), started(), launched(), ended()]);
    expect(tool(view)).toMatchObject({ status: 'done', taskId: 'bexample1' });
  });

  it('gives none to a task registered in the foreground', () => {
    // A Stop on a command the turn is blocked on would be a second, wrong way
    // to interrupt it.
    const view = buildSessionView([call('Bash', LOOP), started({ is_backgrounded: false })]);
    expect(tool(view)).not.toHaveProperty('taskId');
  });

  it('carries one for a command its timeout moved to the background', () => {
    // Measured on 2.1.288: `task_started` with `is_backgrounded: true` lands
    // before the "moved to the background" result, so the row never settles on
    // it. A newer CLI says it with `task_updated` - see below.
    const view = buildSessionView([
      call('Bash', { command: 'for i in 1 2 3 4 5 6 7 8; do echo tick $i; sleep 1; done', timeout: 3000 }),
      started(),
      {
        type: 'user',
        parent_tool_use_id: null,
        message: {
          content: [
            {
              type: 'tool_result',
              tool_use_id: TU,
              content: 'Command did not complete within its 3s timeout and was moved to the background (ID: bexample1).',
            },
          ],
        },
      },
    ]);
    expect(tool(view)).toMatchObject({ status: 'running', taskId: 'bexample1' });
  });

  it('leaves an ambient task alone, which the SDK says is not activity', () => {
    const view = buildSessionView([call('Bash', LOOP), started({ ambient: true }), launched()]);
    expect(tool(view)).not.toHaveProperty('taskId');
  });

  it('gives no task id to a subagent, whose own path already holds one', () => {
    const view = buildSessionView([
      call('Agent', { description: 'look', prompt: 'look', subagent_type: 'Explore' }, 'toolu_agent'),
      started({ task_id: 'a1', task_type: 'local_agent' }, 'toolu_agent'),
    ]);
    expect(view.main.some((item) => item.kind === 'tool' && 'taskId' in item)).toBe(false);
    expect(view.agents[0]).toMatchObject({ taskId: 'a1' });
  });
});

/**
 * Work the turn is waiting on, moved to the background while it runs - by the
 * button, or by the command's own timeout. Frames as
 * `scripts/probe-background-now.mjs` measured them on CLI 2.1.358: about 3s in,
 * a `task_started` with `is_backgrounded: false`; then a `task_updated` that
 * names the task and NOT the call; then the call's result, which says only
 * that it was moved.
 */
describe('a command moved to the background while it runs', () => {
  const FOREGROUND = { command: 'npm test' };
  const waitedOn = started({ is_backgrounded: false });
  const moved = (task = 'bexample1'): RawMessage => ({
    type: 'system',
    subtype: 'task_updated',
    task_id: task,
    patch: { is_backgrounded: true },
  });

  it('can be moved once the CLI has registered it, and not before', () => {
    // A press before that frame was answered `false` and did nothing.
    expect(tool(buildSessionView([call('Bash', FOREGROUND)]))).not.toHaveProperty('movable');
    const view = buildSessionView([call('Bash', FOREGROUND), waitedOn]);
    expect(tool(view)).toMatchObject({ status: 'running', movable: true });
    expect(liveShells(view.main)).toEqual([]);
  });

  it('runs on as a background command, past the result that says it was moved', () => {
    const view = buildSessionView([call('Bash', FOREGROUND), waitedOn, moved(), launched()]);
    expect(tool(view)).toMatchObject({ status: 'running', taskId: 'bexample1' });
    expect(tool(view)).not.toHaveProperty('movable');
    expect(liveShells(view.main)).toHaveLength(1);
    expect(tool(buildSessionView([call('Bash', FOREGROUND), waitedOn, moved(), launched(), ended()]))).toMatchObject({
      status: 'done',
    });
  });

  it('settles as before when nobody moves it', () => {
    const view = buildSessionView([call('Bash', FOREGROUND), waitedOn, ended(), launched()]);
    expect(tool(view)).toMatchObject({ status: 'done' });
    expect(tool(view)).not.toHaveProperty('taskId');
  });

  it('is not offered on a command a subagent is waiting on', () => {
    // The subagent would only sit and poll for it: moving the subagent is what
    // frees the conversation.
    const agent = 'toolu_agent';
    const inner = { ...call('Bash', FOREGROUND, 'toolu_inner'), parent_tool_use_id: agent };
    const view = buildSessionView([
      call('Agent', { description: 'look', prompt: 'look', subagent_type: 'Explore' }, agent),
      inner,
      started({ is_backgrounded: false, owned_by_subagent: true }, 'toolu_inner'),
    ]);
    expect(view.agents[0].items[0]).toMatchObject({ kind: 'tool', status: 'running' });
    expect(view.agents[0].items[0]).not.toHaveProperty('movable');
  });

  it('moves a subagent the same way, whose box then waits for its own end', () => {
    const agent = 'toolu_agent';
    const running = [
      call('Agent', { description: 'look', prompt: 'look', subagent_type: 'Explore' }, agent),
      started({ task_id: 'a1', task_type: 'local_agent', is_backgrounded: false }, agent),
    ];
    expect(buildSessionView(running).agents[0]).toMatchObject({ status: 'running', movable: true });

    const after = buildSessionView([...running, moved('a1'), launched(agent)]).agents[0];
    expect(after).toMatchObject({ status: 'running', taskId: 'a1' });
    expect(after.movable).toBeUndefined();
    const done = { ...ended(agent), task_id: 'a1' };
    expect(buildSessionView([...running, moved('a1'), launched(agent), done]).agents[0].status).toBe('done');
  });
});

describe('the background commands still running', () => {
  it('are the running rows that carry a task id, and only those', () => {
    const second = 'toolu_second';
    const view = buildSessionView([
      call('Bash', LOOP),
      started(),
      launched(),
      call('Bash', LOOP, second),
      started({ task_id: 'b2' }, second),
      launched(second),
      ended(second),
      call('Bash', { command: 'ls' }, 'toolu_plain'),
    ]);
    expect(liveShells(view.main).map((shell) => shell.taskId)).toEqual(['bexample1']);
  });
});

describe('what the live strip says about a background command', () => {
  it('names it while the call is being made', () => {
    expect(describeActivity(buildSessionView([call('Bash', LOOP)])).label).toBe('Running a command');
  });

  it('stops naming it once it runs on as a task beside the turn', () => {
    const view = buildSessionView([call('Bash', LOOP), started(), launched()]);
    expect(describeActivity(view).label).not.toBe('Running a command');
  });
});

describe('the output as it is drawn', () => {
  it('drops colour and cursor escapes, which the SDK says to render as plain text', () => {
    expect(plainOutput('\u001b[32mok\u001b[0m line\n\u001b]0;title\u0007next')).toBe('ok line\nnext');
  });

  it('keeps only the last redraw of a progress line', () => {
    expect(plainOutput('fetch 10%\rfetch 55%\rfetch 100%\ndone')).toBe('fetch 100%\ndone');
  });

  it('keeps a progress line whose return is still waiting for the next redraw', () => {
    expect(plainOutput('progress 40%\r')).toBe('progress 40%');
  });

  it('drops the charset escape `tput sgr0` writes, and an OSC the cut left open', () => {
    expect(plainOutput('\u001b[1mbold\u001b(B\u001b[m done')).toBe('bold done');
    expect(plainOutput('line\n\u001b]8;;https://example.com/a-link-cut-sh')).toBe('line\n');
  });

  it('reads Windows line endings as line endings, not as redraws', () => {
    expect(plainOutput('line 1\r\nline 2\r\n')).toBe('line 1\nline 2\n');
  });

  it('says how much a cut tail is the end of, and nothing while it is whole', () => {
    expect(outputHeading(undefined)).toBe('output');
    expect(outputHeading({ output: 'line 1\n', truncated: false, totalBytes: 7 })).toBe('output');
    expect(outputHeading({ output: 'x'.repeat(8192), truncated: true, totalBytes: 1_258_291 })).toBe(
      'output, last 8.0 KB of 1.2 MB'
    );
  });
});

describe('the store the output readings land in', () => {
  it('hands back the newest reading per task and tells its readers', () => {
    const store = createTaskOutputStore();
    const heard = vi.fn();
    const stop = store.subscribe(heard);
    store.set('b1', { output: 'line 1\n', truncated: false, totalBytes: 7 });
    store.set('b1', { output: 'line 1\nline 2\n', truncated: false, totalBytes: 14 });
    expect(store.get('b1')?.totalBytes).toBe(14);
    expect(store.get('b2')).toBeUndefined();
    expect(heard).toHaveBeenCalledTimes(2);
    stop();
    store.set('b1', { output: '', truncated: false, totalBytes: 0 });
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('tells nobody about a reading identical to the last, which an idle command repeats', () => {
    const store = createTaskOutputStore();
    const heard = vi.fn();
    store.subscribe(heard);
    store.set('b1', { output: 'ready\n', truncated: false, totalBytes: 6 });
    store.set('b1', { output: 'ready\n', truncated: false, totalBytes: 6 });
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('says a refused read is unavailable, but never over a reading it already has', () => {
    const store = createTaskOutputStore();
    store.refuse('gone');
    expect(store.get('gone')).toBe('unavailable');
    store.set('kept', { output: 'line 1\n', truncated: false, totalBytes: 7 });
    store.refuse('kept');
    expect(store.get('kept')).toMatchObject({ totalBytes: 7 });
  });
});

describe('reading a task’s output from the CLI', () => {
  it('passes the answer through under our own names', async () => {
    const query = {
      getTaskOutput: vi.fn(async () => ({ output: 'line 1\n', total_bytes: 7, truncated: false })),
    } as unknown as Query;
    expect(await readTaskOutput(query, 'bexample1')).toEqual({ output: 'line 1\n', totalBytes: 7, truncated: false });
  });

  it('answers nothing when the CLI refuses, as it does for an id it does not know', async () => {
    const query = {
      getTaskOutput: vi.fn(async () => {
        throw new Error('get_task_output: no shell or Monitor task with that task_id in this session');
      }),
    } as unknown as Query;
    expect(await readTaskOutput(query, 'zzzzzzzz')).toBeUndefined();
  });

  it('drops a reply that names another task, which another client of the session asked for', async () => {
    const answer = { output: 'theirs\n', total_bytes: 7, truncated: false, task_id: 'other' };
    const query = { getTaskOutput: vi.fn(async () => answer) } as unknown as Query;
    expect(await readTaskOutput(query, 'mine')).toBeUndefined();
    expect(await readTaskOutput(query, 'other')).toEqual({ output: 'theirs\n', totalBytes: 7, truncated: false });
  });

  it('answers nothing from an SDK that has no such method, or no session', async () => {
    expect(await readTaskOutput({} as Query, 'b1')).toBeUndefined();
    expect(await readTaskOutput(undefined, 'b1')).toBeUndefined();
  });
});
