/**
 * A workflow agent's own work, for the row that is open on it.
 *
 * The stream never carries it (see `src/workflowAgentTranscript.ts`), so an
 * open row asks the host for the agent's transcript and keeps asking while
 * the agent runs. Each answer carries only what was written since the last,
 * from the byte offset the last one ended at, and the frames go into a store
 * of their own rather than the panel's state - the same arrangement as a
 * background command's output in `taskOutput.ts`, for the same reason: the
 * one row watching re-renders and nothing else does.
 */

import { createContext, useContext, useEffect, useSyncExternalStore } from 'react';
import type { WorkflowAgentChunk } from '../../../src/workflowAgentTranscript';
import { noSubscription } from './externalStore';
import type { RawMessage } from './types';

/** How often an open row asks again while its agent runs. */
const POLL_MS = 2000;

/** What a row has: the frames so far and where the next read starts, or the word that there is no file. */
export type WorkflowAgentWork = { frames: RawMessage[]; next: number } | 'unavailable';

export type WorkflowAgentStore = {
  get(agentId: string): WorkflowAgentWork | undefined;
  /**
   * Ask the host for what is new. One read in flight per agent: asked again
   * while one is out, it asks once more the moment that answer lands - so the
   * read that goes out when an agent finishes is never swallowed by one
   * already on its way, which is how the last lines of a finished agent were
   * lost while two reads raced.
   */
  ask(agentId: string): void;
  /** The answer to a read that started at byte `from`; no chunk when there was nothing to read. */
  take(agentId: string, from: number, chunk: WorkflowAgentChunk | undefined): void;
  /**
   * A row watching this agent; call what it returns when the row closes. When
   * the last one does, what was read is let go - reopening reads it again in
   * a few milliseconds, and a long session would otherwise keep every agent
   * anyone ever opened.
   */
  watch(agentId: string): () => void;
  subscribe(listener: () => void): () => void;
};

export function createWorkflowAgentStore(read: (agentId: string, from: number) => void): WorkflowAgentStore {
  const work = new Map<string, WorkflowAgentWork>();
  /** Reads out, by agent, and whether another was wanted while it was. */
  const inFlight = new Map<string, boolean>();
  const watchers = new Map<string, number>();
  const listeners = new Set<() => void>();
  const put = (agentId: string, value: WorkflowAgentWork) => {
    work.set(agentId, value);
    for (const listener of listeners) {
      listener();
    }
  };
  const sofar = (agentId: string) => {
    const held = work.get(agentId);
    return held === undefined || held === 'unavailable' ? undefined : held;
  };
  const ask = (agentId: string) => {
    if (inFlight.has(agentId)) {
      inFlight.set(agentId, true);
      return;
    }
    inFlight.set(agentId, false);
    read(agentId, sofar(agentId)?.next ?? 0);
  };
  const apply = (agentId: string, from: number, chunk: WorkflowAgentChunk | undefined) => {
    const held = sofar(agentId);
    if (!chunk) {
      // A refused read marks the agent only while it has nothing to show: a
      // file not created yet, or a read that failed once, must not blank out
      // what is already drawn.
      if (!held) {
        put(agentId, 'unavailable');
      }
      return;
    }
    if (chunk.reset) {
      put(agentId, { frames: chunk.frames as RawMessage[], next: chunk.next });
      return;
    }
    // A row closed and reopened while a read was out gets that old answer
    // against an emptied entry; without this it would draw from the middle.
    if (from !== (held?.next ?? 0)) {
      return;
    }
    if (held && chunk.frames.length === 0 && chunk.next === held.next) {
      return;
    }
    // Appended to the same array's elements, so the row's fold sees an
    // extension of what it folded and folds only the new lines.
    const frames =
      chunk.frames.length > 0 ? [...(held?.frames ?? []), ...(chunk.frames as RawMessage[])] : held?.frames ?? [];
    put(agentId, { frames, next: chunk.next });
  };
  return {
    get: (agentId) => work.get(agentId),
    ask,
    take(agentId, from, chunk) {
      const again = inFlight.get(agentId);
      inFlight.delete(agentId);
      // An answer for a row closed meanwhile is let go with it.
      if (!watchers.has(agentId)) {
        return;
      }
      apply(agentId, from, chunk);
      if (again) {
        ask(agentId);
      }
    },
    watch(agentId) {
      watchers.set(agentId, (watchers.get(agentId) ?? 0) + 1);
      return () => {
        const left = (watchers.get(agentId) ?? 1) - 1;
        if (left > 0) {
          watchers.set(agentId, left);
          return;
        }
        watchers.delete(agentId);
        work.delete(agentId);
      };
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** The store. Null where nothing provides one, and then no work ever arrives. */
export const WorkflowAgentContext = createContext<WorkflowAgentStore | null>(null);

/**
 * What an agent has done so far, asking for it on mount, every two seconds
 * while `live`, and once more when it stops being live - which is when its
 * last lines are written.
 *
 * Mounted only while the row is open, so a closed row costs nothing.
 */
export function useWorkflowAgentWork(agentId: string, live: boolean): WorkflowAgentWork | undefined {
  const store = useContext(WorkflowAgentContext);
  const work = useSyncExternalStore(store?.subscribe ?? noSubscription, () => store?.get(agentId));
  // Before the effect that asks, so the first answer finds the row watching.
  useEffect(() => store?.watch(agentId), [store, agentId]);
  useEffect(() => {
    if (!store) {
      return;
    }
    store.ask(agentId);
    if (!live) {
      return;
    }
    // Not while the tab is hidden, the same rule as a background command's
    // poll: the next tick after it is shown again catches up.
    const timer = setInterval(() => {
      if (document.visibilityState !== 'hidden') {
        store.ask(agentId);
      }
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [store, agentId, live]);
  return work;
}
