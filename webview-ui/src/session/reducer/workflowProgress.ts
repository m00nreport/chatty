/**
 * What a Workflow run reports about itself, and what "still running" means for
 * one of its agents.
 *
 * Its own file because a Workflow is the one thing in the stream that never
 * appears in the conversation: nothing it does carries a
 * `parent_tool_use_id`, so none of the folds beside this one ever sees it.
 * Everything the panel knows about a run arrives as `task_progress` snapshots
 * and is applied here.
 */

import { keepCounts } from '../../../../src/workflowCounts';
import { text } from './blocks';
import type { WorkflowAgentProgress, WorkflowNode, WorkflowPhase } from '../types';

/**
 * Fold one `task_progress.workflow_progress` snapshot into a `WorkflowNode`.
 *
 * Each snapshot repeats every phase/agent seen so far in the run with
 * updated fields, not a diff - confirmed via
 * `scripts/probe-workflow-nesting.mjs`, where the same `agentId` reappeared
 * across messages with `state` moving from `'start'` to `'done'` and the
 * result/token/duration fields filling in. Upserting by index/agentId on
 * every message is therefore safe - except for the running totals, which the
 * CLI sometimes reports as 0 mid-run and `keepCounts` holds steady.
 */
export function applyWorkflowProgress(workflow: WorkflowNode, entries: unknown[]): void {
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') {
      continue;
    }
    const e = entry as Record<string, unknown>;
    if (e.type === 'workflow_phase' && typeof e.index === 'number') {
      // A nested workflow() call (kind: 'child') arrives as a phase entry
      // whose title already has the SDK's own "▸ " text prefix baked in -
      // stripped here so the UI can signal nesting through kind and layout
      // instead of showing raw formatting meant for a plain-text list.
      const phase: WorkflowPhase = {
        index: e.index,
        title: text(e.title).replace(/^▸\s*/, ''),
        ...(typeof e.kind === 'string' && e.kind ? { kind: e.kind } : {}),
      };
      const at = workflow.phases.findIndex((p) => p.index === phase.index);
      if (at >= 0) {
        workflow.phases[at] = phase;
      } else {
        workflow.phases.push(phase);
      }
      continue;
    }
    // An entry with an index and no agentId is real, not malformed: an agent is
    // QUEUED that way before it starts - no agentId, no startedAt. Dropping
    // them left the slot holding the attempt before the wait, still running and
    // still counting.
    if (e.type === 'workflow_agent' && (text(e.agentId) || typeof e.index === 'number')) {
      const progress: WorkflowAgentProgress = {
        agentId: text(e.agentId),
        ...(typeof e.index === 'number' ? { index: e.index } : {}),
        label: text(e.label),
        phaseIndex: typeof e.phaseIndex === 'number' ? e.phaseIndex : 0,
        model: typeof e.model === 'string' ? e.model : undefined,
        state: text(e.state),
        attempt: typeof e.attempt === 'number' ? e.attempt : 1,
        promptPreview: typeof e.promptPreview === 'string' ? e.promptPreview : undefined,
        resultPreview: typeof e.resultPreview === 'string' ? e.resultPreview : undefined,
        tokens: typeof e.tokens === 'number' ? e.tokens : undefined,
        toolCalls: typeof e.toolCalls === 'number' ? e.toolCalls : undefined,
        durationMs: typeof e.durationMs === 'number' ? e.durationMs : undefined,
        startedAt: typeof e.startedAt === 'number' ? e.startedAt : undefined,
      };
      // By the runtime's own slot where there is one: a snapshot holds one
      // entry for an index, so replacing by it cannot lose a row. A retry keeps its index and mints a new
      // agentId; matched by agentId alone, the attempt it replaced stayed on
      // as a row that never finished.
      const at = workflow.agents.findIndex((a) =>
        progress.index !== undefined && a.index !== undefined
          ? a.index === progress.index
          : a.agentId === progress.agentId
      );
      if (at >= 0) {
        workflow.agents[at] = keepCounts(workflow.agents[at], progress);
      } else {
        workflow.agents.push(progress);
      }
    }
  }
  // A snapshot can land on a run that has already settled, and would put back
  // the in-flight rows its settle closed.
  settleWorkflowAgents(workflow);
}

/**
 * Whether a workflow agent's own `state` (a loose string - see
 * WorkflowAgentProgress) means it is finished: what settleWorkflowAgents
 * leaves alone. 'stopped' is ours, not the runtime's - what it writes on an
 * agent whose run ended under it. The panel reads `workflowAgentPhase`.
 */
export function isWorkflowAgentDone(state: string): boolean {
  return state === 'done' || state === 'error' || state === 'failed' || state === 'stopped';
}

export type WorkflowAgentPhase = 'running' | 'queued' | 'done' | 'failed' | 'stopped';

/**
 * Where one agent is, in the panel's own words - the row's mark, its first
 * fact and whether it counts as working all read this one answer. A state
 * nobody has observed yet is in flight rather than printed raw. 'queued' is
 * reported but not started, which the runtime says by sending no agentId, so it is
 * not counted as running.
 */
export function workflowAgentPhase(agent: WorkflowAgentProgress): WorkflowAgentPhase {
  if (agent.state === 'error' || agent.state === 'failed') {
    return 'failed';
  }
  if (agent.state === 'done' || agent.state === 'stopped') {
    return agent.state;
  }
  return agent.agentId ? 'running' : 'queued';
}

/**
 * Close every agent of a workflow that is no longer running.
 *
 * A finished run does not guarantee a final entry for each of its agents, and
 * a reopened one is the case that always lacks it: the stored snapshot is
 * whatever the run looked like last, `companion_history_end` settles the
 * workflow, and nothing ever settled the rows under it - so after a reload
 * an agent the snapshot caught mid-flight kept "1 subagent working" up for
 * good, and a running row's clock would have counted from its `startedAt`
 * forever. Called wherever a workflow stops running, and after a snapshot
 * lands on one that already has.
 *
 * `as` defaults to the run's own outcome: 'done' only for a run that finished
 * by itself, whose final entry for the straggler simply never came. A run that
 * was stopped, or that a reload or the CLI ending cut off, did not finish
 * these agents, and a tick on them would say it had.
 */
export function settleWorkflowAgents(workflow: WorkflowNode, as: string = workflow.status): void {
  if (workflow.status === 'running') {
    return;
  }
  for (const agent of workflow.agents) {
    if (!isWorkflowAgentDone(agent.state)) {
      agent.state = as;
    }
  }
}

/**
 * Every workflow agent still running, across every workflow - the workflow
 * equivalent of runningAgents. Everything a Workflow run does is otherwise
 * invisible outside its own WorkflowBlock, so without this the live pin's "N
 * subagents working" count went blind the moment work moved from the Agent
 * tool into a Workflow.
 */
export function runningWorkflowAgents(workflows: WorkflowNode[]): WorkflowAgentProgress[] {
  return workflows.flatMap((workflow) =>
    workflow.agents.filter((agent) => workflowAgentPhase(agent) === 'running')
  );
}
