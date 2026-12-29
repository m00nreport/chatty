/**
 * The state one fold carries, and the three things every frame does to it.
 *
 * Its own file because the folds beside it are only separable at all if the
 * state they share has a name. In one function these were closures over
 * locals; here they are one object passed along, which is the same thing said
 * out loud - and `settle` in particular is reached from three different frame
 * kinds that have nothing else in common.
 */

import { settleWorkflowAgents } from '../workflowProgress';
import type { WebResult } from '../../webResult';
import type { WritePatch } from '../../../../../src/writePatch';
import type {
  AgentNode,
  ContentItem,
  ItemStatus,
  RawMessage,
  SessionView,
  WorkflowNode,
} from '../../types';

/** The bucket key for the main thread, as opposed to any subagent's. */
export const MAIN = '__main__';

/**
 * Whether a bubble is a turn the session can be rewound to.
 *
 * Two flags say no, for two different reasons:
 *
 * - `isQueuedCommand`: a message the CLI folded into a turn already running.
 *   It never started one, so the CLI took no checkpoint for it (0 of 54 here,
 *   measured 2026-09-22). The SDK's own flag: since 0.3.274
 *   `getSessionMessages` returns most folded sends with it, and the ones it
 *   misses are put back wearing the same flag by `src/foldedSends.ts` and
 *   `src/peerMessages.ts` - so one name means "folded", whoever restored the
 *   row. `rewindTargets` in `src/rewind.ts` reads the same field.
 * - `offChain` (`src/apiErrorBranch.ts`): a turn a connection error orphaned
 *   from the transcript's own parent chain. It DID start a turn, and the
 *   picker still cannot offer it, because `rewindTargets()` reads the chain
 *   these rows are missing from.
 *
 * One predicate rather than the test written at each fold: `foldUser` and
 * `foldPeer` both count turns, they were checking different flags, and the
 * next splice would have half-landed. Numbering a bubble that is not a rewind
 * point puts every later turn out of step with the picker, and a Rewind on a
 * repeated label then restores files to the wrong turn.
 */
export function isRewindPoint(message: RawMessage): boolean {
  return message.isQueuedCommand !== true && message.offChain !== true;
}

export type FoldState = {
  /** The main thread's items and each agent's, keyed by the agent's tool_use id. */
  buckets: Map<string, ContentItem[]>;
  agents: Map<string, AgentNode>;
  /** Every Workflow tool_use, keyed by its own id - a flat map, never nested. */
  workflows: Map<string, WorkflowNode>;
  /** Which bucket each Agent tool_use was started from, so the tree can be assembled. */
  agentParents: Map<string, string>;
  /**
   * Every `Skill` tool_use seen, keyed by its id, valued with the skill's own
   * name. Recorded at the call and read only if work later arrives nested
   * under it - see `promoteToAgent` for why the box cannot be opened at the
   * call itself.
   */
  skillCalls: Map<string, string>;
  /**
   * Agents dispatched to the background - and every Workflow run, which has
   * no run_in_background flag to check and is always backgrounded - answer
   * their tool_result immediately with "running in the background" /
   * "launched in the background", so that result says nothing about whether
   * the work finished. Their real outcome arrives later as a
   * task_notification.
   */
  backgroundAgents: Set<string>;
  /**
   * Which agent the CLI knows by each task id - written where an agent's
   * `taskId` is set, or from the `agentId` on a reopened agent's own rows
   * (`rememberAgentId`), and the one answer to "whose task is this". A subagent
   * woken again with `SendMessage` reports under a different `tool_use_id`
   * with the same task id; see `foldTaskLifecycle`.
   */
  agentsByTask: Map<string, string>;
  /**
   * The call behind each command the turn is waiting on, by task id. The frame
   * that says such a task went to the background names only the task. An
   * agent's is in `agentsByTask`.
   */
  foregroundShells: Map<string, string>;
  status: SessionView['status'];
  error: string | undefined;
  counter: number;
  turns: number;
  results: number;
  /**
   * Which incoming messages from other sessions have already been drawn, by
   * the harness's own `msg_id`. Three carriers reach the same card and two of
   * them can be in one array - see `fold/peer.ts`.
   */
  peerSeen: Set<string>;
  /**
   * The main-thread rows drawn from the CLI's "Failed to authenticate" answer,
   * by item id, until something proves the sign-in works again - see
   * `foldAssistant`.
   */
  authFailureRows: string[];
  /**
   * The CLI has taken in a message sent mid-turn, and the main thread's next
   * text is what Claude said to it (`reply`), however many calls come first:
   * a Code Mode script goes on making calls after the message went in, and
   * Claude may look before it answers. A line of narration standing in full
   * costs a line; an answer folded away was reported three times. Set where the message was taken in: at a `command_lifecycle`
   * `started` naming a bubble this panel sent while a turn ran, or at the
   * bubble itself when it is the transcript's own folded row, which already
   * stands where the CLI took it in. Cleared by the next text, by the
   * result, and by a Stop's line in a transcript, which has no result.
   */
  awaitingReply: boolean;
  /**
   * The response whose newest block is a thought, by thread (`MAIN` or an
   * agent's id). The CLI sends each block of a response as a frame of its
   * own, and a second thought straight after the first is Claude talking to
   * the user - see `isProgressUpdate`.
   */
  thoughtLast: Map<string, string>;
  /**
   * A thought in this session took time to arrive, so one that did not is an
   * update rather than a response handed over whole - see `isProgressUpdate`.
   */
  thoughtsTimed: boolean;
  /**
   * What this fold changed, so a caller that keeps the state between calls can
   * republish only that.
   *
   * The fold mutates its own objects, which is safe only because the state is
   * normally thrown away. `createSessionFold` keeps it, and hands out a new
   * array for a touched bucket and a new node for a touched agent - leaving
   * everything else with the identity it had, which is what lets the memo on
   * `ContentItemList` hold across an arriving frame.
   *
   * Marked LIBERALLY on purpose. Over-marking costs a re-render that was not
   * needed; under-marking leaves a changed row on screen with its old value
   * and nothing able to notice. When in doubt, mark.
   */
  touched: Touched;
  /**
   * A `/clear` has been folded and the CLI's receipt for it - a result of no
   * turns - is still to come. That receipt draws no "Done", and it cannot be
   * recognised by what sits last in the bucket: a message typed after the
   * `/clear` is kept below the cleared line, and the receipt lands under it.
   */
  clearReceiptDue: boolean;
};

/** Everything one fold pass changed, by bucket key and by node id. */
export type Touched = {
  buckets: Set<string>;
  agents: Set<string>;
  workflows: Set<string>;
};

export function clearTouched(state: FoldState): void {
  state.touched.buckets.clear();
  state.touched.agents.clear();
  state.touched.workflows.clear();
}

export function createFoldState(): FoldState {
  return {
    buckets: new Map<string, ContentItem[]>([[MAIN, []]]),
    agents: new Map<string, AgentNode>(),
    workflows: new Map<string, WorkflowNode>(),
    agentParents: new Map<string, string>(),
    skillCalls: new Map<string, string>(),
    backgroundAgents: new Set<string>(),
    agentsByTask: new Map<string, string>(),
    foregroundShells: new Map<string, string>(),
    status: 'idle',
    error: undefined,
    counter: 0,
    turns: 0,
    results: 0,
    peerSeen: new Set<string>(),
    authFailureRows: [],
    awaitingReply: false,
    thoughtLast: new Map<string, string>(),
    thoughtsTimed: false,
    touched: {
      buckets: new Set<string>(),
      agents: new Set<string>(),
      workflows: new Set<string>(),
    },
    clearReceiptDue: false,
  };
}

/**
 * The bucket to push into, marked as touched by the asking.
 *
 * Every fold that draws a row goes through here, so marking at this one point
 * covers all of them. The few that rewrite or remove a row in place rather
 * than push - `settle` and `promoteToAgent` among them; grep
 * `touched.buckets.add` for the rest - mark the bucket for themselves.
 * `dropLast` does not, and relies on its callers having come through here.
 */
export function bucketFor(state: FoldState, parentId: string | null | undefined): ContentItem[] {
  const key = parentId ?? MAIN;
  state.touched.buckets.add(key);
  let bucket = state.buckets.get(key);
  if (!bucket) {
    bucket = [];
    state.buckets.set(key, bucket);
  }
  return bucket;
}

/**
 * Take the newest item matching `match` out of a bucket. For the lines that
 * keep one of a kind in the conversation, the newest winning: a keyed pause,
 * a CLI warning, the `/mcp` card. The earlier one is REMOVED rather than the
 * new one suppressed, so the line ends up beside the work in hand.
 *
 * Scanning backwards because the previous one is nearly always the last of
 * its kind, and there is at most one to find. No `touched` mark of its own:
 * every caller reaches the bucket through `bucketFor`, which marks it.
 */
export function dropLast(bucket: ContentItem[], match: (item: ContentItem) => boolean): void {
  const at = lastIndex(bucket, match);
  if (at >= 0) {
    bucket.splice(at, 1);
  }
}

/** Where the last item that matches is, or -1. */
export function lastIndex(bucket: readonly ContentItem[], match: (item: ContentItem) => boolean): number {
  for (let at = bucket.length - 1; at >= 0; at -= 1) {
    if (match(bucket[at])) {
      return at;
    }
  }
  return -1;
}

/** Read a bucket without claiming to have changed it. */
export function bucketAt(state: FoldState, key: string): ContentItem[] {
  return state.buckets.get(key) ?? [];
}

/**
 * The next id for an item the panel invented rather than the SDK. Counted per
 * fold and per block, including blocks that go on to produce no item at all -
 * the number is a position in the stream, not a count of what was drawn.
 */
export function nextId(state: FoldState): string {
  return `i${state.counter++}`;
}

/**
 * `web` arrives here rather than at the call because a search has nothing to
 * show until it has answered: the row is drawn the moment the tool is
 * invoked, carrying only the query, and what it found lands one message
 * later with the result that settles it.
 */
/**
 * Turn a `Skill` row into a box, the first time work arrives nested under it.
 *
 * **Why this is not done at the `tool_use`, where every other box is opened.**
 * A skill runs one of two ways and the call looks identical either way: an
 * INLINE skill loads its instructions into the thread that asked and does the
 * work there, a FORKED one (`context: fork` in its frontmatter) runs in an
 * agent of its own. The only place the difference is stated is the tool_result
 * - `status: 'inline' | 'forked'` - which arrives when the work is already
 * over, and that is far too late to have been drawing it. Opening a box at the
 * call would give every inline skill an empty one saying "No output yet."
 *
 * So the box is opened by evidence instead: a frame whose `parent_tool_use_id`
 * is this call, which only a fork ever produces. Measured with
 * `scripts/probe-skill-fork.mjs` (2026-08-29) - a model-invoked forked skill
 * puts its whole inner conversation on the stream that way, six frames for a
 * three-step skill, and before this they were filed into a bucket that nothing
 * ever attached and silently dropped.
 *
 * The row keeps its position: the tool item is REPLACED in place by the anchor,
 * so the box sits where the call was rather than at the end of the turn.
 */
export function promoteToAgent(state: FoldState, toolUseId: string, turn: number): void {
  if (state.agents.has(toolUseId) || state.workflows.has(toolUseId)) {
    return;
  }
  const skill = state.skillCalls.get(toolUseId);
  if (skill === undefined) {
    return;
  }
  const row = findToolRow(state, toolUseId);
  if (row) {
    const { key, bucket, index, item: previous } = row;
    state.touched.buckets.add(key);
    state.touched.agents.add(toolUseId);
    state.agents.set(toolUseId, {
      id: toolUseId,
      turn,
      label: `/${skill}`,
      // Not a `subagent_type`: a fork has none, and the field is what the row
      // says out loud. "forked skill" is the honest reading of what this is,
      // and keeps it from being mistaken for a Task the model chose to run.
      subagentType: 'forked skill',
      skill,
      // Carried over rather than assumed running: a fork whose result already
      // landed is promoted by replayed frames, and would otherwise spin
      // forever.
      status: previous.status,
      items: [],
      children: [],
    });
    state.agentParents.set(toolUseId, key);
    bucket[index] = { kind: 'agent', id: toolUseId };
  }
}

/**
 * The Agent-tool subagent the CLI knows by this task id, if one was started
 * here. It is also the id `SendMessage` addresses a subagent by.
 */
export function agentByTaskId(state: FoldState, taskId: string): AgentNode | undefined {
  const id = taskId ? state.agentsByTask.get(taskId) : undefined;
  return id ? state.agents.get(id) : undefined;
}

/**
 * The row of this kind with this id, wherever it is, with what it takes to
 * rewrite or replace it in place. The caller marks the bucket touched. One
 * walk for every kind, so a fold that needs "the peer card for this call"
 * does not write a second one beside it.
 */
export function findRow<K extends ContentItem['kind']>(
  state: FoldState,
  id: string,
  kind: K
): { key: string; bucket: ContentItem[]; index: number; item: Extract<ContentItem, { kind: K }> } | undefined {
  for (const [key, bucket] of state.buckets) {
    const index = bucket.findIndex((item) => item.kind === kind && item.id === id);
    if (index >= 0) {
      return { key, bucket, index, item: bucket[index] as Extract<ContentItem, { kind: K }> };
    }
  }
  return undefined;
}

/** The tool row with this call id - see `findRow`. */
export function findToolRow(state: FoldState, toolUseId: string) {
  return findRow(state, toolUseId, 'tool');
}

/**
 * The transcript rows a `tool_result` settles: each one IS a tool call, keyed
 * by its `tool_use` id. One predicate for both places that settle them - here
 * and `foldHistoryEnd` - because the list was written twice and had already
 * drifted: a `preview` added here and not there stayed "running" for good in
 * a reopened session whose transcript held its call and no result.
 */
export function settlesByResult(
  item: ContentItem
): item is Extract<ContentItem, { kind: 'tool' | 'edit' | 'peer' | 'preview' }> {
  return item.kind === 'tool' || item.kind === 'edit' || item.kind === 'peer' || item.kind === 'preview';
}

/**
 * Redraw a `Write` row from what its result says it changed.
 *
 * The row was built from the call, which carries the whole new content and
 * nothing of the old, so it counted every line as added. The result of a
 * Write over an EXISTING file carries the real diff, and this puts it on the
 * row: the lines, both counts, and where the change landed. Only a row still
 * drawn whole is touched - an `Edit` has both sides already - and `whole`
 * itself is left alone, because it also decides what can be located and put
 * back, and the call still holds no old text to do either with.
 */
export function applyWritePatch(state: FoldState, toolUseId: string, patch: WritePatch): void {
  const row = findRow(state, toolUseId, 'edit');
  if (!row || !row.item.whole) {
    return;
  }
  row.item.lines = patch.lines;
  row.item.added = patch.added;
  row.item.removed = patch.removed;
  row.item.patch = { from: patch.from, to: patch.to };
  state.touched.buckets.add(row.key);
}

/** Why a file change did not happen, on the row that shows what it would have been. */
export function noteFailedEdit(state: FoldState, toolUseId: string, error: string | undefined): void {
  const row = error ? findRow(state, toolUseId, 'edit') : undefined;
  if (row) {
    row.item.error = error;
    state.touched.buckets.add(row.key);
  }
}

export function settle(
  state: FoldState,
  toolUseId: string,
  next: ItemStatus,
  web?: WebResult
): void {
  for (const [key, bucket] of state.buckets) {
    for (const item of bucket) {
      // A `peer` item is settled the same way, but only an OUTGOING one has an
      // id a tool result can name: an incoming card's id is this fold's own
      // counter, which never collides with a `tool_use` id.
      if (settlesByResult(item) && item.id === toolUseId) {
        item.status = next;
        if (web && item.kind === 'tool') {
          item.web = web;
        }
        // The row was rewritten in place, so the bucket holding it has to be
        // republished or the old status stays on screen.
        state.touched.buckets.add(key);
      }
    }
  }
  const agent = state.agents.get(toolUseId);
  if (agent) {
    agent.status = next;
    state.touched.agents.add(toolUseId);
  }
  const workflow = state.workflows.get(toolUseId);
  if (workflow) {
    workflow.status = next;
    state.touched.workflows.add(toolUseId);
    // Its agents too: a run's end does not bring a last entry for each
    // (reported live 2026-08-25 as a done run with one row stuck at 'start').
    settleWorkflowAgents(workflow);
  }
}
