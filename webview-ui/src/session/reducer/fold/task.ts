/**
 * The task lifecycle frames - everything a dispatched agent or workflow
 * reports about itself after it was launched.
 *
 * Its own file because it is keyed on `subtype` rather than `type`, which no
 * other fold here is, and because it is the only place the CLI's own task id
 * appears - the one handle that can stop the work. `parseTaskUsage` lives
 * beside it rather than with the workflow reader: the shape it parses is the
 * one `task_progress` and `task_notification` share, and both of its callers
 * are in this file.
 */

import { text } from '../blocks';
import { settledStatusFrom } from '../statuses';
import { applyWorkflowProgress } from '../workflowProgress';
import { findToolRow, MAIN, settle } from './state';
import type { FoldState } from './state';
import type { AgentNode, RawMessage } from '../../types';

/**
 * `task_progress.usage` and `task_notification.usage` share this shape
 * (`{total_tokens, tool_uses, duration_ms}`), but RawMessage's `[key: string]:
 * unknown` gives no static guarantee of it. The SDK types declare all three
 * fields required together - only the whole `usage` key is ever optional
 * (on task_notification) - so the parse is atomic: any one field failing
 * means the frame is not what the protocol promises, and the whole reading
 * is discarded rather than half-applied over a good prior one.
 */
function parseTaskUsage(raw: unknown): AgentNode['usage'] {
  if (typeof raw !== 'object' || raw === null) {
    return undefined;
  }
  const { total_tokens, tool_uses, duration_ms } = raw as Record<string, unknown>;
  if (
    typeof total_tokens !== 'number' ||
    typeof tool_uses !== 'number' ||
    typeof duration_ms !== 'number'
  ) {
    return undefined;
  }
  return { tokens: total_tokens, toolUses: tool_uses, durationMs: duration_ms };
}

/**
 * A background command starting: a Bash with `run_in_background`, or a
 * Monitor - the CLI runs both as a backgrounded `local_bash` task, named by the
 * call that started it (measured, `scripts/probe-background-shell.mjs` and
 * `probe-background-edges.mjs`). One that began in the foreground and moved is
 * `movedToBackground`'s, except that an older CLI (2.1.288) announced a move at
 * the timeout with this same frame. An ambient task is housekeeping the SDK
 * says to keep out of activity, so it is not one.
 *
 * The one test for it: the fold stamps the row by it, and a `/clear` keeps
 * the row by it - two copies had already drifted apart once.
 */
export function isBackgroundShellStart(message: RawMessage): boolean {
  return (
    message.subtype === 'task_started' &&
    message.task_type === 'local_bash' &&
    message.is_backgrounded === true &&
    message.ambient !== true &&
    Boolean(text(message.tool_use_id)) &&
    Boolean(text(message.task_id))
  );
}

/**
 * The task a frame says has just gone to the background, or undefined: the
 * button, claude.ai, or a command that outlived its own timeout. The frame
 * carries the task id and no `tool_use_id` (measured on CLI 2.1.358,
 * `scripts/probe-background-now.mjs`), and arrives before the call's result.
 */
export function movedToBackground(message: RawMessage): string | undefined {
  if (message.subtype !== 'task_updated') {
    return undefined;
  }
  const patch = message.patch as { is_backgrounded?: unknown } | null | undefined;
  return patch?.is_backgrounded === true ? text(message.task_id) || undefined : undefined;
}

/**
 * Work the turn is waiting on, which the CLI registers as a task about three
 * seconds into a command and at once for a subagent. Until it has, a request
 * to move it is answered `false`, so this frame is also what offers the button.
 *
 * Offered in the main conversation only: a subagent whose command is moved
 * sits and polls for it, and moving the subagent is what frees the
 * conversation. The task is remembered wherever it runs, because a timeout
 * moves a subagent's command too.
 */
function noteForegroundTask(state: FoldState, message: RawMessage, toolUseId: string): void {
  const taskId = text(message.task_id);
  if (
    message.subtype !== 'task_started' ||
    message.is_backgrounded !== false ||
    message.ambient === true ||
    !taskId ||
    !toolUseId
  ) {
    return;
  }
  if (message.task_type === 'local_agent') {
    // Its task id is in `agentsByTask` already.
    const agent = state.agents.get(toolUseId);
    if (agent && state.agentParents.get(toolUseId) === MAIN) {
      agent.movable = true;
    }
  } else if (message.task_type === 'local_bash') {
    state.foregroundShells.set(taskId, toolUseId);
    const row = findToolRow(state, toolUseId);
    if (row?.key === MAIN) {
      row.item.movable = true;
      state.touched.buckets.add(row.key);
    }
  }
}

/**
 * From here the work is a background task like one that began as one: its
 * call's result does not settle it, its notification does, and a command's row
 * carries the task id that reads its output and stops it.
 */
function moveToBackground(state: FoldState, taskId: string): void {
  const toolUseId = state.foregroundShells.get(taskId) ?? state.agentsByTask.get(taskId);
  if (!toolUseId) {
    return;
  }
  state.foregroundShells.delete(taskId);
  state.backgroundAgents.add(toolUseId);
  const agent = state.agents.get(toolUseId);
  if (agent) {
    delete agent.movable;
    state.touched.agents.add(toolUseId);
    return;
  }
  const row = findToolRow(state, toolUseId);
  if (row) {
    delete row.item.movable;
    row.item.taskId = taskId;
    state.touched.buckets.add(row.key);
  }
}

/**
 * Learn an agent's task id from a row of its own work, where the fold never
 * saw the `task_started` that would have told it.
 *
 * That is every agent in a reopened tab: the stored conversation has no task_*
 * frames, but each row `subagentHistory.ts` splices back carries the CLI's
 * `agentId`, which IS the task id (measured 2026-11-26: every drawn row of
 * every subagent file on a real session had it). Without it, a finished agent
 * woken again with `SendMessage` after a reopen matched no box - see
 * `foldTaskLifecycle` - and worked with nothing on screen saying so.
 *
 * Never overwrites: a live `task_started` is the better source and says the
 * same thing.
 */
export function rememberAgentId(state: FoldState, message: RawMessage, parentId: string | null): void {
  const agentId = text(message.agentId);
  if (parentId && agentId && state.agents.has(parentId) && !state.agentsByTask.has(agentId)) {
    state.agentsByTask.set(agentId, parentId);
  }
}

// Task lifecycle. These carry the CLI's own task id, which is the only
// handle that can stop the work, and say authoritatively whether it was
// backgrounded - better than inferring it from the dispatch arguments.
export function foldTaskLifecycle(state: FoldState, message: RawMessage): boolean {
  if (typeof message.subtype !== 'string' || !message.subtype.startsWith('task_')) {
    return false;
  }
  const moved = movedToBackground(message);
  if (moved !== undefined) {
    moveToBackground(state, moved);
    return true;
  }
  // The id this frame's work is filed under: its own `tool_use_id`, or - when
  // that names no agent - the agent the CLI knows by its `task_id`.
  //
  // The second is a subagent woken again after it finished. The main session
  // can hand one more work with `SendMessage`; measured 2026-11-01
  // (`scripts/probe-agent-resume.mjs`), that run reports `task_started`,
  // `task_progress` and `task_notification` under the SendMessage call's id
  // with the SAME `task_id` as the first, while everything it calls and says
  // still arrives with `parent_tool_use_id` set to the ORIGINAL Agent call.
  // Keyed by the frame's id alone there was no agent for that run: the box
  // stayed "done" while rows were added to it, and the live pin never showed
  // it working. Reported the same day.
  const ownId = text(message.tool_use_id);
  const toolUseId =
    ownId && !state.agents.has(ownId)
      ? (state.agentsByTask.get(text(message.task_id)) ?? ownId)
      : ownId;
  const agent = toolUseId ? state.agents.get(toolUseId) : undefined;
  // Starting, whether for the first time or again after it had finished.
  if (agent && message.subtype === 'task_started') {
    agent.status = 'running';
    // This run's own frame says whether it can be moved: `noteForegroundTask`.
    delete agent.movable;
  }
  // Every task_* frame that names an id can rewrite that node in place, and
  // none of them goes through `bucketFor`. Marked once here rather than at
  // each of the five writes below.
  //
  // Gated on which map actually holds the id: marking both meant a subagent's
  // progress rebuilt `workflowsById` - a new `WorkflowsContext` several times
  // a second - and a workflow's progress rebuilt the whole agent tree. Liberal
  // marking is the right instinct and this was it going too far, since these
  // two ids never name the same thing.
  if (toolUseId) {
    if (state.agents.has(toolUseId)) {
      state.touched.agents.add(toolUseId);
    }
    if (state.workflows.has(toolUseId)) {
      state.touched.workflows.add(toolUseId);
    }
  }
  if (agent && text(message.task_id)) {
    agent.taskId = text(message.task_id);
    state.agentsByTask.set(agent.taskId, agent.id);
  }
  // The row already stays running until the notification below, through
  // `backgroundAgents`; the task id is what reads its output and stops it.
  if (isBackgroundShellStart(message)) {
    const row = findToolRow(state, toolUseId);
    if (row) {
      row.item.taskId = text(message.task_id);
      delete row.item.movable;
      state.touched.buckets.add(row.key);
    }
  }
  noteForegroundTask(state, message, toolUseId);
  if (toolUseId && typeof message.is_backgrounded === 'boolean') {
    if (message.is_backgrounded) {
      state.backgroundAgents.add(toolUseId);
    } else {
      state.backgroundAgents.delete(toolUseId);
    }
  }
  // task_progress carries one of two unrelated shapes under the same
  // subtype: `workflow_progress` for a Workflow run (confirmed via
  // scripts/probe-workflow-nesting.mjs), or a plain `summary` one-liner
  // for an ordinary subagent when `agentProgressSummaries: true` is set.
  // Both are keyed by tool_use_id, present on this subtype even though
  // task_updated never carries it.
  if (message.subtype === 'task_progress' && toolUseId) {
    if (Array.isArray(message.workflow_progress)) {
      const workflow = state.workflows.get(toolUseId);
      if (workflow) {
        applyWorkflowProgress(workflow, message.workflow_progress);
      }
    } else if (agent) {
      if (typeof message.summary === 'string' && message.summary) {
        agent.progressSummary = message.summary;
      }
      const usage = parseTaskUsage(message.usage);
      if (usage) {
        agent.usage = usage;
      }
    }
  }
  if (message.subtype === 'task_notification' && toolUseId) {
    settle(state, toolUseId, settledStatusFrom(message.status));
    // The final reading is authoritative and overwrites the last live
    // one - but only when this frame actually carries usage, so a
    // notification without it (the replayed <task-notification> path
    // never has one) does not blank out a good live reading.
    if (agent) {
      const usage = parseTaskUsage(message.usage);
      if (usage) {
        agent.usage = usage;
      }
    }
  }
  return true;
}
