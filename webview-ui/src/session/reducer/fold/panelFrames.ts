/**
 * The frames the panel writes into the stream itself - seven of them, and the
 * number is re-derived from the exports below rather than remembered, because
 * it said three while there were four.
 *
 * Its own file because none of these comes from the SDK: `companion_*` is our
 * own namespace, put there so that a plan, an answered question card, a
 * message from another session, the end of a replayed history, the end of
 * the CLI process, a note of the panel's own and the `/mcp` card land at the
 * point in the conversation where they happened rather than being drawn
 * somewhere off to the side. Grouped together so that the boundary between
 * what the CLI said and what we said is a file boundary.
 */

import { foldPeer } from './peer';
import { settleWorkflowAgents } from '../workflowProgress';
import { bucketFor, dropLast, nextId, settlesByResult } from './state';
import type { FoldState } from './state';
import type { AnsweredQuestion, PlanItem, RawMessage, StepStats } from '../../types';

/**
 * Not from the SDK: the panel writes one after replaying a stored session.
 *
 * A transcript read off disk ends wherever it ended, and the messages that
 * would have settled its last tool calls are simply not there - so a
 * subagent that finished yesterday came back marked running, with a Stop
 * button offering to stop it. Nothing from history is running.
 */
export function foldHistoryEnd(state: FoldState, message: RawMessage): boolean {
  if (message.type !== 'companion_history_end') {
    return false;
  }
  // Everything, marked as touched: this frame can rewrite any row of any
  // bucket and any node, so nothing may keep its published identity.
  for (const key of state.buckets.keys()) {
    state.touched.buckets.add(key);
  }
  for (const [id, agent] of state.agents) {
    state.touched.agents.add(id);
    if (agent.status === 'running') {
      agent.status = 'done';
    }
  }
  // Workflows too, and they are the case that hid: everything a run
  // reports arrives as `task_progress`, which is never written to the
  // transcript at all (measured across every session on this machine:
  // the only system subtypes stored are stop_hook_summary, api_error,
  // compact_boundary, turn_duration and local_command). So a reopened
  // workflow has no frame that could ever settle it, and one that
  // finished yesterday came back reading "running".
  for (const [id, workflow] of state.workflows) {
    state.touched.workflows.add(id);
    // An agent still unfinished here was cut off, not finished: the stored
    // snapshot is rewritten on every frame, and an agent's end is reported
    // at once, so one mid-flight in the last snapshot
    // is one the reload (or the CLI ending) killed.
    if (workflow.status === 'running') {
      workflow.status = 'done';
      settleWorkflowAgents(workflow, 'stopped');
    }
  }
  for (const bucket of state.buckets.values()) {
    for (const item of bucket) {
      if (settlesByResult(item) && item.status === 'running') {
        item.status = 'done';
      }
    }
  }
  return true;
}

/**
 * Not from the SDK: the host posts one when the CLI process has ended, cleanly
 * or not - from the session manager's own `ended` and `error`, because
 * `sessionError` alone is also posted with the CLI still alive.
 *
 * A Workflow runs inside that process and dies with it, and nothing else would
 * ever say so: its own task_notification never comes, so the run stayed
 * "running" with its agents counting up their time for as long as the tab was
 * open. The run and its unfinished agents read as stopped - not done, since
 * they did not finish. Other running rows are left as they were; this frame
 * exists for the workflow, which is the one thing here with a clock.
 */
export function foldSessionEnd(state: FoldState, message: RawMessage): boolean {
  if (message.type !== 'companion_session_end') {
    return false;
  }
  for (const [id, workflow] of state.workflows) {
    if (workflow.status === 'running') {
      workflow.status = 'stopped';
      settleWorkflowAgents(workflow);
      state.touched.workflows.add(id);
    }
  }
  return true;
}

// Not from the SDK: the panel puts one of these in the stream when a plan
// finishes, so it lands at the point in the conversation where it did.
export function foldPlan(
  state: FoldState,
  message: RawMessage,
  parentId: string | null
): boolean {
  if (message.type !== 'companion_plan' || !Array.isArray(message.items)) {
    return false;
  }
  bucketFor(state, parentId).push({
    kind: 'plan',
    id: nextId(state),
    items: message.items as PlanItem[],
    ...(Array.isArray(message.stats) ? { stats: message.stats as StepStats[] } : {}),
  });
  return true;
}

/**
 * A line the panel writes about something the READER did, so the transcript
 * says it happened.
 *
 * The panel's own frame, like the two beside it. It exists because dismissing
 * a plan runs no turn - so nothing is sent, nothing comes back, and the pin
 * simply vanished with no record that anyone meant it. Reported that way
 * (2026-08-28): "I dismissed the plan and the model wrote nothing."
 *
 * Drawn as a `note`, the same kind the CLI's own reports use for a model
 * switch: it is not a user turn and must not be counted as one, which is
 * exactly what a note already is.
 */
export function foldCompanionNote(
  state: FoldState,
  message: RawMessage,
  parentId: string | null
): boolean {
  if (message.type !== 'companion_note' || typeof message.text !== 'string' || !message.text) {
    return false;
  }
  bucketFor(state, parentId).push({ kind: 'note', id: nextId(state), text: message.text });
  return true;
}

/**
 * The panel's own: the `/mcp` card, where the reader asked for it. One card
 * in the conversation - it shows the servers as they are now, so asking
 * again moves it rather than leaving two that say the same thing.
 */
export function foldMcpCard(state: FoldState, message: RawMessage): boolean {
  if (message.type !== 'companion_mcp') {
    return false;
  }
  const bucket = bucketFor(state, undefined);
  dropLast(bucket, (item) => item.kind === 'mcp');
  bucket.push({ kind: 'mcp', id: nextId(state) });
  return true;
}

// Also the panel's own: what a question card was answered with, written in
// when the card is dismissed so it lands where the question was asked.
export function foldQuestions(
  state: FoldState,
  message: RawMessage,
  parentId: string | null
): boolean {
  if (message.type !== 'companion_questions' || !Array.isArray(message.items)) {
    return false;
  }
  bucketFor(state, parentId).push({
    kind: 'questions',
    id: nextId(state),
    items: message.items as AnsweredQuestion[],
    skipped: message.skipped === true,
    // Asked and never answered, which only a reopened session produces: the
    // host builds this frame from a tool call the transcript has no result
    // for. Not the same as skipped - skipping told the model to decide.
    unanswered: message.unanswered === true,
    ...(typeof message.agent === 'string' && message.agent
      ? { agent: message.agent }
      : {}),
  });
  return true;
}

/**
 * A message another session sent, as the panel read it off its own transcript
 * while the turn was still running - the only carrier that arrives in time to
 * be drawn where it landed. `src/peerMessages.ts` records why the stream
 * cannot answer this and `fold/peer.ts` builds the card.
 */
export function foldPeerFrame(state: FoldState, message: RawMessage): boolean {
  return message.type === 'companion_peer' && foldPeer(state, message);
}
