import { describe, it, expect } from 'vitest';
import { applyWorkflowProgress } from '../webview-ui/src/session/reducer/workflowProgress';
import { mergeWorkflowSnapshot } from '../src/workflowCounts';
import type { WorkflowNode } from '../webview-ui/src/session/types';

/**
 * A workflow agent's token figure blinked out and back (reported 2026-11-21).
 * Sampled off the live run: 190,310, then 0, then 201,650. Each snapshot
 * replaces the entry whole, and the row draws nothing for 0.
 */
describe("a workflow agent's running totals", () => {
  const run = (): WorkflowNode =>
    ({ id: 'w1', status: 'running', phases: [], agents: [] }) as unknown as WorkflowNode;
  const entry = (agentId: string, tokens: number | undefined, toolCalls?: number) => ({
    type: 'workflow_agent',
    index: 0,
    agentId,
    label: 'Correctness',
    state: 'progress',
    ...(tokens === undefined ? {} : { tokens }),
    ...(toolCalls === undefined ? {} : { toolCalls }),
  });

  it('keeps the figure when a snapshot reports 0 for the same agent', () => {
    const workflow = run();
    applyWorkflowProgress(workflow, [entry('a1', 190_310, 12)]);
    applyWorkflowProgress(workflow, [entry('a1', 0, 0)]);
    expect(workflow.agents[0]).toMatchObject({ tokens: 190_310, toolCalls: 12 });
    applyWorkflowProgress(workflow, [entry('a1', 201_650, 13)]);
    expect(workflow.agents[0]).toMatchObject({ tokens: 201_650, toolCalls: 13 });
  });

  it('keeps it when a snapshot leaves the figure out', () => {
    const workflow = run();
    applyWorkflowProgress(workflow, [entry('a1', 5_000)]);
    applyWorkflowProgress(workflow, [entry('a1', undefined)]);
    expect(workflow.agents[0].tokens).toBe(5_000);
  });

  it('starts again for a retry, which keeps the slot under a new agent id', () => {
    const workflow = run();
    applyWorkflowProgress(workflow, [entry('a1', 190_310)]);
    applyWorkflowProgress(workflow, [entry('a2', 0)]);
    expect(workflow.agents).toHaveLength(1);
    expect(workflow.agents[0]).toMatchObject({ agentId: 'a2', tokens: 0 });
  });

  it('takes the newest of everything else', () => {
    const workflow = run();
    applyWorkflowProgress(workflow, [entry('a1', 100)]);
    applyWorkflowProgress(workflow, [{ ...entry('a1', 0), state: 'done', resultPreview: 'ok' }]);
    expect(workflow.agents[0]).toMatchObject({ state: 'done', resultPreview: 'ok', tokens: 100 });
  });
});

/**
 * The host keeps the last snapshot of a run for a reopen. Stored as it came,
 * a reload landing on a 0 reading drew that agent with no figure for good.
 */
describe('the snapshot the host stores for a reopen', () => {
  const agent = (index: number, agentId: string, tokens?: number) => ({
    type: 'workflow_agent',
    index,
    agentId,
    state: 'progress',
    ...(tokens === undefined ? {} : { tokens }),
  });
  const phase = { type: 'workflow_phase', index: 0, title: 'Review' };

  it("keeps each agent's totals from the snapshot before", () => {
    const merged = mergeWorkflowSnapshot([phase, agent(0, 'a1', 190_310), agent(1, 'a2', 50)], [phase, agent(0, 'a1', 0), agent(1, 'a2', 80)]);
    expect(merged).toEqual([phase, { ...agent(0, 'a1', 190_310), toolCalls: undefined }, { ...agent(1, 'a2', 80), toolCalls: undefined }]);
  });

  it('starts again for a retry in the same slot', () => {
    expect(mergeWorkflowSnapshot([agent(0, 'a1', 190_310)], [agent(0, 'a2', 0)])).toEqual([agent(0, 'a2', 0)]);
  });

  it('takes the first snapshot as it is', () => {
    const first = [phase, agent(0, 'a1', 5)];
    expect(mergeWorkflowSnapshot(undefined, first)).toEqual(first);
  });
});
