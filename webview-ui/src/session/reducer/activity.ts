/**
 * The live strip: what to say is happening, right now.
 *
 * Its own file because it reads the finished `SessionView` rather than the
 * stream - it is asked again on every render while a turn is in flight, and
 * everything it needs is already in the view the fold returned. The walk over
 * the agent tree lives here too, because the strip is what it exists for - and
 * `liveSubagents` below is the ONE thing the rest of the panel may ask, which
 * is why the walk itself is module-local and not in the barrel.
 */

import { stillQueued } from './grouping';
import { oneLineSummary } from './toolDisplay';
import { runningWorkflowAgents } from './workflowProgress';
import { callLabel } from '../callLabel';
import type {
  AgentNode,
  ContentItem,
  LiveActivity,
  LiveMood,
  LivePause,
  SessionView,
  WorkflowNode,
} from '../types';

/**
 * What the live strip narrates: a tool call, a file change, and thinking.
 *
 * A type guard, so `describeItem` takes only these. It used to take every
 * kind and list the ones with nothing to say - agents, workflows, plans,
 * answered questions, memory recalls, clears, file cards - a list every new
 * kind of transcript row had to join, though none of them could reach it.
 */
type ActivityItem = Extract<ContentItem, { kind: 'tool' | 'edit' | 'thinking' }>;

function isActivity(item: ContentItem): item is ActivityItem {
  return item.kind === 'tool' || item.kind === 'edit' || item.kind === 'thinking';
}

function describeItem(item: ActivityItem): string {
  if (item.kind === 'tool') {
    return item.summary ? `${item.name} ${item.summary}` : item.name;
  }
  if (item.kind === 'edit') {
    return `${item.name} ${item.path}`;
  }
  return oneLineSummary(item.text);
}

/**
 * Every Agent-tool subagent still working, at any depth.
 *
 * Deliberately NOT exported past this file. It answers half the question -
 * a Workflow's agents are nowhere in this tree - and a component that could
 * reach it would go on printing the half-answer, which is the bug
 * `liveSubagents` exists to end. Ask that instead.
 */
function runningAgents(nodes: AgentNode[]): AgentNode[] {
  return nodes.flatMap((node) => [
    ...(node.status === 'running' ? [node] : []),
    ...runningAgents(node.children),
  ]);
}

/**
 * Everything working right now, and the ONE number any label may print for it.
 *
 * There are two kinds of subagent and they arrive by different routes: an
 * Agent-tool one is a node in `view.agents`, a Workflow one is a
 * `task_progress` snapshot inside a `WorkflowNode` and appears nowhere in the
 * agent tree. Counting only the first is the bug this exists to prevent - it
 * shipped, and the two labels printed different numbers three lines apart.
 * The pin had been taught to fold workflow agents in and the strip had not,
 * because the two did the arithmetic separately.
 *
 * So no caller adds anything up: they read `count`, and the two lists beside it
 * are the same walk, handed back so nothing has to be re-derived to draw them.
 * `sessionTitle()` in the host is the same move for the same reason.
 *
 * `Stop all (N)` in the composer is the one number that is NOT this, and that
 * is deliberate rather than an oversight: it names what the Stop gesture
 * addresses - the turn and the Agent-tool subagents that outlive it, each
 * stopped by its own task id - and a workflow agent has no id of its own to
 * stop. See `interrupt()` in `App.tsx`.
 */
export type LiveSubagents = {
  /** Agent-tool subagents still running, at any depth. */
  agents: AgentNode[];
  /**
   * Workflow runs still going. Kept because a run BETWEEN phases can report
   * zero live agents and still be running, so the pin stays open on it rather
   * than blinking out mid-transition.
   */
  workflows: WorkflowNode[];
  /** Both kinds of subagent. The number every label prints. */
  count: number;
  /**
   * Whether there is any live work at all - `count`, OR a run between phases
   * with nothing to report yet. One field because both the pin's visibility
   * and the strip's are this same question, and hand-composing it twice is how
   * `count` came to be hand-composed twice.
   */
  active: boolean;
};

export function liveSubagents(
  agents: AgentNode[],
  workflowsById: Record<string, WorkflowNode>
): LiveSubagents {
  const all = Object.values(workflowsById);
  const live = runningAgents(agents);
  const workflows = all.filter((workflow) => workflow.status === 'running');
  const count = live.length + runningWorkflowAgents(all).length;
  return { agents: live, workflows, count, active: count > 0 || workflows.length > 0 };
}

/**
 * Every subagent nested under this one, at any depth - not just its direct
 * children. A collapsed row only ever showed its OWN tool count, so a subagent
 * that quietly spawned a fan-out of its own looked identical to one with
 * nothing running inside it.
 */
export function countDescendants(node: AgentNode): number {
  return node.children.length + node.children.reduce((sum, child) => sum + countDescendants(child), 0);
}

/**
 * What the main thread is doing, as the transcript knows it. Its job is to
 * prove the model is still doing something rather than hung, so it reports
 * only what is happening NOW, and never the prose already rendered above it.
 *
 * The transcript is half of the answer: it hears of a thought or a paragraph
 * only once a whole block is finished, and it does not know that a card is
 * waiting or that Stop was pressed. `liveMood` below puts the halves together,
 * and branches on `source` and `pause`, never on the words: the label is copy,
 * and rewording it must not switch anything off (it did, until 2026-08-29).
 *
 * `turnRunning` is false once the turn's result is in and only work it left
 * behind keeps the strip up.
 */
export function describeActivity(
  view: SessionView,
  { lineCount = 3, queued = [], turnRunning = true }: { lineCount?: number; queued?: readonly string[]; turnRunning?: boolean } = {}
): LiveActivity {
  // A turn starts at the user's last message, or at the line a timer drew
  // when it started one with no message (`wakeup`); anything before is
  // history. Without the second, every woken turn of a `/loop` was described
  // with the work of all the turns before it, back to the last thing typed.
  //
  // Not at a message still in the queue (`stillQueued`): its bubble is drawn
  // the moment it is sent, while the turn before it runs on. Started there,
  // a send made during a Bash call turned "Running a command" into "Waiting
  // for Claude", with no calls counted and no lines, for as long as the call
  // ran. Walked past rather than filtered out first, which copied the whole
  // transcript on every fold to skip what can only sit at its end.
  const main = view.main;
  let turnStart = main.length - 1;
  while (
    turnStart >= 0 &&
    (stillQueued(main[turnStart], queued) || !startsTurn(main[turnStart]))
  ) {
    turnStart -= 1;
  }
  const thisTurn = main.slice(turnStart + 1).filter((item) => !stillQueued(item, queued));
  const live = liveSubagents(view.agents, view.workflowsById);
  // Main-thread work only. A subagent's tool calls belong to that subagent and
  // are already reported on its own row and in the live pin, so counting them
  // here too made the strip claim the main agent had made ten calls when it had
  // made none of them.
  const activity = thisTurn.filter(isActivity);
  // A file change is a tool call like any other: it belongs in the count, and
  // "Editing a file" is what is actually happening while one is in flight.
  const tools = thisTurn.filter((item) => item.kind === 'tool' || item.kind === 'edit');
  // Not a command once it runs in the background, which is what `taskId` on the
  // row says: it runs on beside the turn, often for longer, and "Running a
  // command" over a model that has moved on to something else is the strip
  // naming the wrong thing. It has the pin above the composer instead. One the
  // turn is still waiting on IS the call being made. One from before a message
  // folded into this turn counts too - `runningBefore`.
  const runningNow = tools.filter(isRunningCall);
  const before = runningNow.length === 0 ? runningBefore(main, turnStart) : undefined;
  const running = before ? [before] : runningNow;

  // The newest thing that happened, when it is a pause. A line that only warns
  // is not one: "The 7-day limit is 27% used" stops nothing.
  const newest = thisTurn[thisTurn.length - 1];
  const pause: LivePause | undefined =
    newest?.kind === 'waiting' && (newest.busy || newest.pause)
      ? {
          id: newest.id,
          label: newest.label,
          ...(newest.busy ? { busy: true as const } : {}),
          ...(newest.retryMs ? { retryMs: newest.retryMs } : {}),
        }
      : undefined;

  // `source` moves with `label` on every arm, and is what anything downstream
  // is meant to branch on.
  let label = WAITING;
  let source: LiveActivity['source'] = 'idle';
  // What the turn cannot go on without. A subagent in the background is not
  // that: Claude works on beside it, and until 2026-12-29 the strip said
  // "Running 3 subagents" over a session that was thinking, writing or
  // editing - what the pin above it already says, in place of what nothing
  // else does. Once the turn is over the subagents are all there is to wait for.
  const awaited = turnRunning
    ? view.agents.filter((agent) => agent.status === 'running' && agent.movable).length
    : live.active
      ? Math.max(1, live.count)
      : 0;
  if (running.length > 0) {
    label = callLabel(running.map((item) => item.name));
    source = 'tool';
  } else if (awaited > 0) {
    // No number: the pin above says how many, counts more kinds of them than
    // this can, and two figures for one thing have disagreed on screen before.
    label = awaited === 1 ? 'Waiting for a subagent' : 'Waiting for subagents';
    source = 'subagent';
  } else if (activity.length > 0 && activity[activity.length - 1].kind === 'thinking') {
    label = 'Thinking';
    source = 'thinking';
  }

  return {
    label,
    source,
    ...(pause ? { pause } : {}),
    running: running.map((item) => item.id),
    toolCount: tools.length,
    ...recentLines(activity, lineCount),
  };
}

/** A message, or the line a timer drew when it started a turn with none. */
function startsTurn(item: ContentItem): boolean {
  return item.kind === 'user' || item.kind === 'wakeup';
}

/** The line a turn's result leaves: the end of that turn. */
function endsTurn(item: ContentItem): boolean {
  return item.kind === 'note' && item.ended === true;
}

/** A call or a file change still running, as the strip names one. */
function isRunningCall(item: ContentItem): item is Extract<ContentItem, { kind: 'tool' | 'edit' }> {
  return (item.kind === 'tool' || item.kind === 'edit') && item.status === 'running' && !(item.kind === 'tool' && item.taskId);
}

/**
 * A call still running from before the message the turn is counted from,
 * when the CLI folded that message into the turn that is still going. In
 * Code Mode a message ends the script's Poll while one of its commands still
 * runs - a build, for minutes - and counted from the message, the strip said
 * "Waiting for Claude" over it, with the window holding the call folded shut
 * above (scripts/probe-codemode-reply.mjs, 2026-12-13). Only the label
 * reaches back; the count and the lines still start at the message.
 */
function runningBefore(
  main: readonly ContentItem[],
  turnStart: number
): Extract<ContentItem, { kind: 'tool' | 'edit' }> | undefined {
  let at = turnStart;
  while (at >= 0 && foldedIntoRunningTurn(main, at)) {
    for (at -= 1; at >= 0 && !startsTurn(main[at]!); at -= 1) {
      const item = main[at]!;
      // Not past the end of a turn: a call it left running - cut off by a
      // Stop - is not this turn's.
      if (endsTurn(item)) {
        return undefined;
      }
      if (isRunningCall(item)) {
        return item;
      }
    }
  }
  return undefined;
}

/**
 * A message sent mid-turn whose turn has not ended since: a result leaves its
 * `ended` note after it, and one sent at the very end of a turn is run as a
 * turn of its own once that result is in. Only that note: a "Plan dismissed"
 * or a command's output is a plain note too, and written mid-turn it switched
 * the reach-back off while the call still ran.
 */
function foldedIntoRunningTurn(main: readonly ContentItem[], at: number): boolean {
  const item = main[at];
  if (item?.kind !== 'user' || item.midTurn !== true) {
    return false;
  }
  return !main.slice(at + 1).some(endsTurn);
}

/**
 * The newest lines, and the item each one stands for - what the strip keys
 * them by, so a line that is still in view stays the element it was. Keyed by
 * where it sat in the window, every line was new on every call and played its
 * entrance again: three entrances per call once three lines showed (measured
 * in the preview, 2026-11-30).
 */
function recentLines(activity: ActivityItem[], lineCount: number): Pick<LiveActivity, 'lines' | 'lineIds'> {
  const recent = activity.slice(-lineCount).flatMap((item) => {
    const line = describeItem(item);
    return line ? [{ id: item.id, line }] : [];
  });
  return { lines: recent.map((entry) => entry.line), lineIds: recent.map((entry) => entry.id) };
}

/** What a card on screen is waiting for, by the card. */
export type Asking = 'permission' | 'plan' | 'answer';

/** What the panel knows about this moment and the transcript does not. */
export type LiveNow = {
  /**
   * Whether each live buffer has a word in it. A boolean and not the text:
   * taking the strings meant a subscription to every revealed character, and a
   * scan of the whole answer for each one, to ask only this.
   */
  thinking?: boolean;
  reply?: boolean;
  /** The heading of a tool call the model is writing right now (`session/toolDraft.ts`). */
  drafting?: string;
  /** A card is up, and nothing behind it moves until the reader answers. */
  asking?: Asking;
  /** Stop was pressed and the CLI has not said it has stopped. */
  stopping?: boolean;
  /** The pause drawn last is over: a new request is going (`nextPauseOver`). */
  pauseOver?: boolean;
};

const WAITING = 'Waiting for Claude';

const ASKING: Record<Asking, string> = {
  permission: 'Waiting for your permission',
  plan: 'Waiting for you to approve the plan',
  answer: 'Waiting for your answer',
};

/**
 * What kind of moment this is - and the ONE place that order is written. The
 * mascot pulls this face, and `liveHeading` below only words it, so the two
 * cannot disagree.
 *
 * What the reader has to act on, or has just done, comes first: "Running a
 * command" over a command that is waiting for permission to run was untrue
 * until 2026-12-29, and the one moment the panel needs its reader looked like
 * every other. Then a pause the CLI is taking, until its next request says the
 * pause is over. A compaction is taken off the transcript by its own end.
 *
 * Then the call being written, which is newer than anything finished; then a
 * call that is running and a subagent the turn is held by. A thought still in
 * the buffer is older than both. The two buffers fill the gap that is left:
 * a thought and a paragraph reach the transcript only once they are whole.
 */
export function liveMood(activity: LiveActivity, now: LiveNow = {}): LiveMood {
  if (now.stopping) {
    return 'stopping';
  }
  if (now.asking) {
    return 'asking';
  }
  if (activity.pause?.busy) {
    return 'compacting';
  }
  if (activity.pause && !now.pauseOver) {
    return 'waiting';
  }
  if (now.drafting) {
    return 'writing';
  }
  if (activity.source === 'tool' || activity.source === 'subagent') {
    return activity.source;
  }
  if (now.thinking) {
    return 'thinking';
  }
  // Over a finished thought as well: the thought is the newest ITEM until the
  // reply after it is whole, so the strip said "Thinking" over a paragraph
  // being written.
  if (now.reply) {
    return 'writing';
  }
  return activity.source;
}

/** The heading for that moment. */
export function liveHeading(activity: LiveActivity, now: LiveNow = {}): string {
  const mood = liveMood(activity, now);
  switch (mood) {
    case 'stopping':
      return 'Stopping';
    case 'asking':
      return ASKING[now.asking!];
    case 'waiting':
    case 'compacting':
      return activity.pause!.label;
    case 'writing':
      return now.drafting || 'Writing';
    case 'thinking':
      return 'Thinking';
    case 'idle':
      return WAITING;
    default:
      return activity.label;
  }
}
