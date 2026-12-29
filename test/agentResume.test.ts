import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { buildSessionView } from '../webview-ui/src/session/reducer';
import { liveSubagents } from '../webview-ui/src/session/reducer/activity';
import { createSessionFold } from '../webview-ui/src/session/reducer/sessionFold';
import type { RawMessage, SessionView } from '../webview-ui/src/session/types';

/**
 * A finished subagent the main session wakes again with `SendMessage`.
 *
 * `fixtures/agent-resume-frames.json` is the stream (two long strings cut) recorded by
 * `scripts/probe-agent-resume.mjs` on CLI 2.1.316 (2026-11-01), trimmed to
 * the frames the fold reads. The agent finishes once, is sent a second task,
 * runs `echo two` and finishes again. The second run's task_* frames carry
 * the SendMessage call's id and the first run's task id; its own messages
 * carry the original Agent call as their parent.
 *
 * Reported the same day: the agent left the live pin after its first run and
 * never came back while it did the second.
 */
const frames = JSON.parse(
  readFileSync(path.join(__dirname, 'fixtures', 'agent-resume-frames.json'), 'utf8')
) as RawMessage[];

const AGENT_CALL = 'toolu_example01';
const SEND_CALL = 'toolu_example02';

/** The index of the first frame matching, so the test reads in the stream's own terms. */
function at(predicate: (frame: RawMessage) => boolean): number {
  const index = frames.findIndex(predicate);
  expect(index).toBeGreaterThanOrEqual(0);
  return index;
}

const task = (subtype: string, toolUseId: string) => (frame: RawMessage) =>
  frame.type === 'system' && frame.subtype === subtype && frame.tool_use_id === toolUseId;

const firstEnd = at(task('task_notification', AGENT_CALL));
const resumed = at(task('task_started', SEND_CALL));
const secondEnd = at(task('task_notification', SEND_CALL));
const echoCall = at(
  (frame) =>
    frame.type === 'assistant' &&
    frame.parent_tool_use_id === AGENT_CALL &&
    JSON.stringify(frame.message).includes('echo two')
);

it('is no longer offered Move to background once it is woken in the background', () => {
  // Its first run was one the turn waited on, which is what offers the button.
  // The second is not, and a press would name a call that ended long ago.
  const first = at(task('task_started', AGENT_CALL));
  expect(agentIn(buildSessionView(frames.slice(0, first + 1))).movable).toBe(true);
  expect(agentIn(buildSessionView(frames.slice(0, resumed + 1)))).toMatchObject({ status: 'running' });
  expect(agentIn(buildSessionView(frames.slice(0, resumed + 1))).movable).toBeUndefined();
});

function agentIn(view: SessionView) {
  const agent = view.agents.find((node) => node.id === AGENT_CALL);
  expect(agent).toBeDefined();
  return agent!;
}

describe('a subagent woken again with SendMessage', () => {
  it('is in the recording in the order the fix relies on', () => {
    expect(firstEnd).toBeLessThan(resumed);
    expect(resumed).toBeLessThan(echoCall);
    expect(echoCall).toBeLessThan(secondEnd);
  });

  it('is done between its two runs', () => {
    const view = buildSessionView(frames.slice(0, firstEnd + 1));
    expect(agentIn(view).status).toBe('done');
    expect(liveSubagents(view.agents, view.workflowsById).count).toBe(0);
  });

  it('is working again for the whole second run, under its first box', () => {
    for (const end of [resumed, echoCall, secondEnd - 1]) {
      const view = buildSessionView(frames.slice(0, end + 1));
      expect(view.agents).toHaveLength(1);
      expect(agentIn(view).status).toBe('running');
      expect(liveSubagents(view.agents, view.workflowsById).count).toBe(1);
    }
  });

  it('is done again when the second run reports its end', () => {
    const view = buildSessionView(frames.slice(0, secondEnd + 1));
    const agent = agentIn(view);
    expect(agent.status).toBe('done');
    // The second run's reading, not the first's.
    expect(agent.usage?.toolUses).toBe(1);
    expect(liveSubagents(view.agents, view.workflowsById).count).toBe(0);
  });

  it('gives the same answer when the frames arrive one at a time', () => {
    // The panel keeps its fold between frames and republishes only what a
    // frame touched; a status rewritten without marking would stay stale.
    const fold = createSessionFold();
    const seen: string[] = [];
    for (let end = 0; end < frames.length; end += 1) {
      const view = fold.view(frames.slice(0, end + 1));
      seen[end] = view.agents.find((node) => node.id === AGENT_CALL)?.status ?? 'absent';
    }
    expect(seen[firstEnd]).toBe('done');
    expect(seen[resumed]).toBe('running');
    expect(seen[echoCall]).toBe('running');
    expect(seen[secondEnd]).toBe('done');
  });

  it('names the agent on the SendMessage card, and settles it when it is delivered', () => {
    const view = buildSessionView(frames.slice(0, resumed + 2));
    const card = view.main.find((item) => item.kind === 'peer' && item.id === SEND_CALL);
    expect(card).toMatchObject({ kind: 'peer', out: true, name: 'counter' });
    // Its tool result says "Resuming agent": the message landed, whatever the
    // agent then does with it.
    expect(card).toMatchObject({ status: 'done' });
  });
});

/**
 * The same wake, in a tab that was reopened between the two runs.
 *
 * A reopened fold never saw the first run's `task_started`, so it did not know
 * the agent's task id, and the second run's frames - filed under the
 * SendMessage call - matched no box. The box stayed "done" and the live pin
 * stayed empty for the whole run. Reported 2026-11-26 from a screenshot: the
 * model said it had resumed the agent and the panel showed nothing working.
 *
 * What the reopened tab DOES have is the subagent's stored transcript, spliced
 * in by `subagentHistory.ts`, and every row of it carries the CLI's `agentId`
 * - the same id as the task id (measured 2026-11-26 over a real session:
 * every drawn row of every subagent file had it).
 */
describe('a subagent woken again after the tab was reopened', () => {
  const taskId = String(frames[firstEnd].task_id);
  // What the reopen hands the fold for the first run: the call, the
  // subagent's own rows with their `agentId` and the parent stamped by the
  // host, and the call's result - no task_* frame and no `tool_use_result`,
  // which `getSessionMessages` drops.
  const reply = frames.findIndex(
    (frame, index) => index < firstEnd && frame.type === 'assistant' && frame.parent_tool_use_id === AGENT_CALL
  );
  const result = frames.findIndex(
    (frame, index) => index > firstEnd && frame.type === 'user' && JSON.stringify(frame.message).includes(AGENT_CALL)
  );
  const { tool_use_result: _dropped, ...storedResult } = frames[result];
  const history: RawMessage[] = [frames[0], { ...frames[reply], agentId: taskId }, storedResult as RawMessage];
  const live = frames.slice(result + 1);
  const reopened = [...history, ...live];
  const shift = history.length - (result + 1);

  it('is done when the tab reopens', () => {
    const view = buildSessionView(history);
    expect(agentIn(view).status).toBe('done');
  });

  it('is working again for the whole second run, under its first box', () => {
    for (const end of [resumed, echoCall, secondEnd - 1]) {
      const view = buildSessionView(reopened.slice(0, end + shift + 1));
      expect(view.agents).toHaveLength(1);
      expect(agentIn(view).status).toBe('running');
      expect(liveSubagents(view.agents, view.workflowsById).count).toBe(1);
    }
    const view = buildSessionView(reopened.slice(0, secondEnd + shift + 1));
    expect(agentIn(view).status).toBe('done');
  });

  it('gives the same answer when the frames arrive one at a time', () => {
    const fold = createSessionFold();
    const seen: string[] = [];
    for (let end = 0; end < reopened.length; end += 1) {
      const view = fold.view(reopened.slice(0, end + 1));
      seen[end] = view.agents.find((node) => node.id === AGENT_CALL)?.status ?? 'absent';
    }
    expect(seen[resumed + shift]).toBe('running');
    expect(seen[secondEnd - 1 + shift]).toBe('running');
    expect(seen[secondEnd + shift]).toBe('done');
  });

  it('names the agent on the SendMessage card', () => {
    const view = buildSessionView(reopened.slice(0, resumed + shift + 2));
    const card = view.main.find((item) => item.kind === 'peer' && item.id === SEND_CALL);
    expect(card).toMatchObject({ kind: 'peer', out: true, name: 'counter', status: 'done' });
  });
});
