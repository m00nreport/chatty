/**
 * Background commands: a Bash run with `run_in_background`, one moved to the
 * background while it ran, and a Monitor.
 *
 * The row for one already stays running until the CLI says it ended (through
 * `backgroundAgents` in the fold); what it lacked was any way to see what the
 * command was printing, or to stop it short of the whole turn. The CLI's
 * `get_task_output` answers the first - measured with
 * `scripts/probe-background-shell.mjs`, a tail that grew a line every two
 * seconds and closed with `[exited with code 0]` - and `stopTask` the second,
 * both keyed by the task id the fold stamps on the row.
 *
 * Read only while a row is open: the readings go into a store of their own
 * rather than the panel's state, so the one row watching re-renders and
 * nothing else does.
 */

import { useContext, useEffect, useSyncExternalStore, createContext } from 'react';
import type { TaskOutputReading } from '../../../src/types';
import type { ToolItem } from './reducer';
import type { ContentItem } from './types';
import { formatBytes } from '../../../src/byteSize';
import { noSubscription } from './externalStore';

/** How often an open row asks again while its command runs. */
const TASK_OUTPUT_POLL_MS = 2000;

/**
 * The main thread's background commands still running, oldest first.
 *
 * The main thread only: a subagent's background command is its own, drawn in
 * that subagent's box, and one started by a subagent that finishes first is
 * stopped with it.
 */
export function liveShells(main: ContentItem[]): ToolItem[] {
  return main.filter(
    (item): item is ToolItem => item.kind === 'tool' && item.taskId !== undefined && item.status === 'running'
  );
}

/**
 * The escape sequences a terminal program writes, in the order they are
 * tried: CSI (colour, cursor), OSC (window title, links) closed by BEL or ST,
 * an OSC the 8 KiB cut left unterminated at the very end, a charset selection
 * such as the `ESC ( B` that `tput sgr0` writes, and any other two-byte escape.
 */
const ESCAPES =
  /\u001b\[[0-?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b\][^\u0007\u001b]*$|\u001b[()*+][0-9A-Za-z]|\u001b[@-Z\\-_]/g;

/**
 * The output as text. The SDK says to render it as plain text, escape
 * sequences included in what it sends: those are dropped, and a line redrawn
 * with carriage returns - a progress bar - keeps only its last drawing. A
 * return at the very END of a line is the program about to redraw it, so it is
 * not taken for a redraw that already happened, which would blank the line.
 */
export function plainOutput(raw: string): string {
  return raw
    .replace(ESCAPES, '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => {
      const drawn = line.replace(/\r+$/, '');
      return drawn.slice(drawn.lastIndexOf('\r') + 1);
    })
    .join('\n');
}

/**
 * The label over the output: plain while it is the whole thing, and saying how
 * much it is the end of once the CLI has cut it to its last 8 KiB.
 */
export function outputHeading(reading: TaskOutputReading | undefined): string {
  if (!reading?.truncated) {
    return 'output';
  }
  const shown = new TextEncoder().encode(reading.output).length;
  return `output, last ${formatBytes(shown)} of ${formatBytes(reading.totalBytes)}`;
}

/**
 * What a row has to show: a reading, or the word that none is coming - the CLI
 * refused the read (the session ended, the task is not this process's), and
 * "Reading..." would otherwise stand there for good.
 */
export type TaskOutputState = TaskOutputReading | 'unavailable';

export type TaskOutputStore = {
  get(taskId: string): TaskOutputState | undefined;
  set(taskId: string, reading: TaskOutputReading): void;
  /** A refused read. Marks the task only while it has no reading to show. */
  refuse(taskId: string): void;
  subscribe(listener: () => void): () => void;
};

export function createTaskOutputStore(): TaskOutputStore {
  const readings = new Map<string, TaskOutputState>();
  const listeners = new Set<() => void>();
  const put = (taskId: string, state: TaskOutputState) => {
    // An idle command answers the same reading every two seconds; telling
    // the row about it would redraw the same text for nothing.
    if (sameReading(readings.get(taskId), state)) {
      return;
    }
    readings.set(taskId, state);
    for (const listener of listeners) {
      listener();
    }
  };
  return {
    get: (taskId) => readings.get(taskId),
    set: put,
    refuse(taskId) {
      if (!readings.has(taskId)) {
        put(taskId, 'unavailable');
      }
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/**
 * The store, and the way to ask the host for a reading into it. Stopping the
 * command is `StopTaskContext`'s, the same route a subagent's Stop takes.
 * Null where nothing provides one, and then no output ever arrives.
 */
export const ShellTaskContext = createContext<{
  store: TaskOutputStore;
  read: (taskId: string) => void;
} | null>(null);

/**
 * The newest reading for a task, asking for it while `live` and once more when
 * it stops being live - which is when the exit code is written.
 *
 * Mounted only while the row is open, so a closed row costs nothing.
 */
export function useTaskOutput(taskId: string, live: boolean): TaskOutputState | undefined {
  const context = useContext(ShellTaskContext);
  const reading = useSyncExternalStore(
    context?.store.subscribe ?? noSubscription,
    () => context?.store.get(taskId)
  );
  useEffect(() => {
    if (!context) {
      return;
    }
    context.read(taskId);
    if (!live) {
      return;
    }
    // Not while the tab is hidden: the panel stays alive behind other tabs,
    // and a dev server left running would be read for hours with nobody
    // looking. The next tick after it is shown again reads it.
    const timer = setInterval(() => {
      if (document.visibilityState !== 'hidden') {
        context.read(taskId);
      }
    }, TASK_OUTPUT_POLL_MS);
    return () => clearInterval(timer);
  }, [context, taskId, live]);
  return reading;
}

function sameReading(previous: TaskOutputState | undefined, next: TaskOutputState): boolean {
  if (previous === undefined || previous === 'unavailable' || next === 'unavailable') {
    return previous === next;
  }
  return (
    previous.output === next.output &&
    previous.totalBytes === next.totalBytes &&
    previous.truncated === next.truncated
  );
}
