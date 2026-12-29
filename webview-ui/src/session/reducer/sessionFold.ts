/**
 * One message onto the fold, and the fold that keeps its state between calls.
 *
 * `buildSessionView` in `index.ts` is a pure function of the whole message
 * array and re-runs over every message every time it is called. That used to
 * be once per arriving frame, which is what this file replaced. Measured
 * 2026-09-01 with
 * `scripts/probe-scroll-fps.mjs`, 200 scrolled frames at 317 rows: 758ms of
 * main-thread time idle against 1451ms while one subagent reported progress,
 * and the gap scales with the transcript - at ~80 rows it cannot be told from
 * noise. A `task_progress` snapshot draws no row at all; it changes one field
 * of one node, and it arrives several times a second.
 *
 * So the state is kept and only the tail is folded. Two things make that safe
 * rather than clever, and both are load-bearing:
 *
 * - **The cache is used only when the array handed in is the previous array
 *   plus a tail**, checked element by element. A restored history replaces the
 *   array wholesale; the memory row is filtered out of the middle and
 *   re-appended. Neither is an extension, and both rebuild from scratch. The
 *   check is a pointer compare per message against a fold that allocates per
 *   message, so it stays cheap even when it fails.
 * - **Publication is copy-on-write, driven by what the fold says it touched.**
 *   The folds mutate their own objects - eleven functions do, and rewriting
 *   them all was the alternative - so an unchanged bucket can keep its array
 *   only if nothing wrote into it. `state.touched` is marked liberally for
 *   exactly that reason: over-marking costs a re-render nobody needed,
 *   under-marking leaves a row on screen with a value that changed underneath
 *   it, and nothing able to notice.
 *
 * `test/sessionFold.test.ts` holds this to the from-scratch fold at EVERY
 * prefix of a stream rather than at a list of cases. Every hazard here has the
 * shape "a late frame rewrites something arbitrarily far back" - `settle`,
 * `promoteToAgent`, `dropLast`, `companion_history_end` - and a case list only
 * ever covers the ones whoever wrote it thought of.
 */

import { MAIN, bucketAt, clearTouched, createFoldState, promoteToAgent } from './fold/state';
import type { FoldState } from './fold/state';
import {
  foldCliWarning,
  foldCompacting,
  foldCompaction,
  foldCompactionSummary,
  foldConversationReset,
  foldMemoryRecall,
  foldWaiting,
  foldWakeup,
} from './fold/notices';
import { foldAssistant } from './fold/assistant';
import {
  foldCompanionNote,
  foldMcpCard,
  foldHistoryEnd,
  foldPeerFrame,
  foldPlan,
  foldQuestions,
  foldSessionEnd,
} from './fold/panelFrames';
import { foldTakenSend, foldUser } from './fold/user';
import { foldTaskLifecycle, rememberAgentId } from './fold/task';
import { foldResult } from './fold/result';
import type { AgentNode, RawMessage, SessionView } from '../types';

/**
 * One frame onto the state.
 *
 * The order is the whole of the reading: each `fold*` returns whether it
 * claimed the frame, and the two type checks in the middle are the frames no
 * claimant wants. Lifted out of the loop so the from-scratch fold and the
 * incremental one cannot drift - they were the same fifty lines twice for
 * about ten minutes, which was ten minutes too long.
 */
export function foldOne(state: FoldState, message: RawMessage): void {
  const parentId = message.parent_tool_use_id ?? null;

  // Work nested under a call that has no box yet. Only a forked skill does
  // this, and only its first frame does any work here - everything after it
  // finds the box already open. Before this, those frames went into a bucket
  // nothing attached and were dropped without trace (measured 2026-08-29,
  // `scripts/probe-skill-fork.mjs`).
  if (parentId) {
    promoteToAgent(state, parentId, state.turns);
    rememberAgentId(state, message, parentId);
  }

  foldTakenSend(state, message);
  if (foldWaiting(state, message, parentId)) {
    return;
  }
  if (foldCompacting(state, message)) {
    return;
  }
  if (foldCompaction(state, message)) {
    return;
  }
  if (foldConversationReset(state, message)) {
    return;
  }
  if (foldCompactionSummary(state, message)) {
    return;
  }
  if (foldMemoryRecall(state, message)) {
    return;
  }
  if (foldWakeup(state, message)) {
    return;
  }
  if (foldCliWarning(state, message)) {
    return;
  }

  if (message.type === 'assistant') {
    foldAssistant(state, message, parentId);
    return;
  }

  if (foldPeerFrame(state, message)) {
    return;
  }
  if (foldHistoryEnd(state, message)) {
    return;
  }
  if (foldSessionEnd(state, message)) {
    return;
  }
  if (foldPlan(state, message, parentId)) {
    return;
  }
  if (foldCompanionNote(state, message, parentId)) {
    return;
  }
  if (foldMcpCard(state, message)) {
    return;
  }
  if (foldQuestions(state, message, parentId)) {
    return;
  }

  if (message.type === 'user') {
    foldUser(state, message, parentId);
    return;
  }

  if (foldTaskLifecycle(state, message)) {
    return;
  }

  foldResult(state, message);
}

/**
 * Turn the state into what the panel draws, keeping the identity of everything
 * this pass did not change.
 *
 * `previous` absent means publish everything, which is what the from-scratch
 * fold wants and what the first call of an incremental one does.
 *
 * It also CLOSES the pass: `state.touched` is emptied here, so this must be
 * called exactly once per fold pass. Leaving the clear to the caller would make
 * that a two-call protocol whose only failure mode is silent - touched
 * accumulates, everything stays dirty, and the optimisation quietly dies with
 * every test still passing.
 */
export function publish(state: FoldState, previous: SessionView | undefined): SessionView {
  const { touched } = state;

  /**
   * Which agent nodes have to be rebuilt: the ones that changed, the ones
   * whose own bucket changed, and every ancestor of those - a parent holds its
   * children by reference, so a new child means a new parent.
   */
  const dirty = new Set<string>(touched.agents);
  for (const key of touched.buckets) {
    if (state.agents.has(key)) {
      dirty.add(key);
    }
  }
  // Terminates on any graph, cyclic or not: every step adds a parent the
  // condition then refuses to visit again, so the walk consumes from a finite
  // set. No bound is needed and one would only be able to under-mark.
  for (const id of [...dirty]) {
    let parent = state.agentParents.get(id);
    while (parent && parent !== MAIN && !dirty.has(parent)) {
      dirty.add(parent);
      parent = state.agentParents.get(parent);
    }
  }

  /**
   * Built once per publication and memoised, because `agents` and
   * `agentsById` are two views of the same nodes and must hand back the same
   * objects - the tree is what `LiveAgents` walks and the map is what an
   * `AgentAnchor` looks its node up in.
   *
   * Rebuilding rather than mutating is what makes this idempotent: the
   * from-scratch fold used to push into `children` cumulatively, which was
   * correct exactly once per state.
   */
  // Built only when something moved: on the frame this whole change exists
  // for, nothing did, and a pass over every agent to rebuild an index nobody
  // reads is exactly the kind of work being removed.
  const treeMoved = previous === undefined || dirty.size > 0;
  const childrenOf = new Map<string, string[]>();
  const roots: string[] = [];
  if (treeMoved) {
    for (const id of state.agents.keys()) {
      const parentKey = state.agentParents.get(id) ?? MAIN;
      if (state.agents.has(parentKey)) {
        const held = childrenOf.get(parentKey);
        if (held) {
          held.push(id);
        } else {
          childrenOf.set(parentKey, [id]);
        }
      } else {
        roots.push(id);
      }
    }
  }

  const built = new Map<string, AgentNode>();
  const build = (id: string): AgentNode => {
    const held = built.get(id);
    if (held) {
      return held;
    }
    const kept = previous?.agentsById[id];
    if (kept && !dirty.has(id)) {
      built.set(id, kept);
      return kept;
    }
    const agent = state.agents.get(id) as AgentNode;
    const node: AgentNode = {
      ...agent,
      // COPIED when this bucket was written to, for the same reason `main` is
      // below: the bucket is the live array the fold keeps pushing into, and
      // `AgentBlock` hands it to a memoized `ContentItemList`, so publishing
      // the reference means the prop never changes again and the box freezes
      // at whatever it held when it first mounted.
      //
      // Not copied when it was not. Most dirty nodes are dirty only because a
      // DESCENDANT moved and a parent holds its children by reference - their
      // own rows did not change, and on a progress frame five levels deep that
      // was five whole item-array copies for five untouched buckets.
      items:
        touched.buckets.has(id) || !kept ? [...bucketAt(state, id)] : kept.items,
      children: (childrenOf.get(id) ?? []).map(build),
    };
    built.set(id, node);
    return node;
  };

  const agents = treeMoved ? roots.map(build) : previous.agents;
  let agentsById = previous?.agentsById ?? {};
  if (treeMoved) {
    agentsById = {};
    for (const id of state.agents.keys()) {
      agentsById[id] = build(id);
    }
  }

  let workflowsById = previous?.workflowsById ?? {};
  if (previous === undefined || touched.workflows.size > 0) {
    workflowsById = {};
    for (const [id, workflow] of state.workflows) {
      const kept = previous?.workflowsById[id];
      workflowsById[id] =
        kept && !touched.workflows.has(id)
          ? kept
          : // `phases` and `agents` are copied too, not just the node around
            // them: `applyWorkflowProgress` upserts into both arrays IN PLACE,
            // and `settle` rewrites every agent's state on a run that
            // finished. A spread of the node alone shares them with the live
            // state - the same mistake `items` above documents, which has not
            // shown yet only because `WorkflowBlock` is not memoized.
            { ...workflow, phases: [...workflow.phases], agents: [...workflow.agents] };
    }
  }

  // The one that pays for all of this: a frame that changed nothing in the
  // main transcript hands back the very same array, and `ContentItemList`
  // bails out of rendering the whole session.
  const main =
    previous === undefined || touched.buckets.has(MAIN) ? [...bucketAt(state, MAIN)] : previous.main;

  clearTouched(state);

  /**
   * The whole view object back, unchanged, when nothing in it moved.
   *
   * Without this, a frame that correctly reused `main`, `agents`, `agentsById`
   * and `workflowsById` still handed back a fresh wrapper - and `App.tsx`
   * memoises `describeActivity` and `isSessionEmpty` on `view`, so five full
   * passes over the transcript ran anyway, several times a second.
   *
   * The four scalars are COMPARED rather than inferred from `touched`: nothing
   * marks them, because `status`, `turns` and `results` are written by folds
   * that have no bucket or node to name.
   */
  if (
    previous !== undefined &&
    main === previous.main &&
    agents === previous.agents &&
    agentsById === previous.agentsById &&
    workflowsById === previous.workflowsById &&
    state.status === previous.status &&
    state.error === previous.error &&
    state.turns === previous.turns &&
    state.results === previous.results
  ) {
    return previous;
  }

  return {
    main,
    agents,
    agentsById,
    workflowsById,
    status: state.status,
    error: state.error,
    turns: state.turns,
    results: state.results,
  };
}

/** A fold that keeps its state, so an arriving frame costs only itself. */
export type SessionFold = { view(messages: readonly RawMessage[]): SessionView };

export function createSessionFold(): SessionFold {
  let folded: readonly RawMessage[] = [];
  let state = createFoldState();
  let published: SessionView | undefined;

  /** Element by element, because "same length plus one" is not the same claim. */
  const extendsFolded = (messages: readonly RawMessage[]): boolean => {
    if (messages.length < folded.length) {
      return false;
    }
    for (let at = 0; at < folded.length; at += 1) {
      if (messages[at] !== folded[at]) {
        return false;
      }
    }
    return true;
  };

  return {
    view(messages) {
      if (published && messages === folded) {
        return published;
      }
      let from = folded.length;
      if (!published || !extendsFolded(messages)) {
        state = createFoldState();
        published = undefined;
        from = 0;
      }
      for (let at = from; at < messages.length; at += 1) {
        foldOne(state, messages[at]);
      }
      folded = messages;
      published = publish(state, published);
      return published;
    },
  };
}
