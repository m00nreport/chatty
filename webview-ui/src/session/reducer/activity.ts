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
import type {
  AgentNode,
  ContentItem,
  LiveActivity,
  LiveMood,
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
 * Two of the headings below - "Working" and "Waiting for Claude" - mean "the
 * transcript knows nothing more specific about this moment", and `liveHeading`
 * at the foot of this file replaces exactly those two and must replace nothing
 * else. Until 2026-08-29 they were exported constants (`WORKING_LABEL` and
 * `WAITING_LABEL`) for that one reason: `liveHeading` decided which moment it
 * had by comparing `activity.label` against them, and `test/reducer.test.ts` -
 * the only file that named them, grepped 2026-08-29 - hard-coded the same
 * literals a second time.
 *
 * That made copy load-bearing for logic. Rewording a heading the user READS
 * would silently switch the thinking and writing overrides off, and the only
 * warning would be a unit test complaining about a string - which reads as a
 * copy change to be re-blessed rather than as behaviour that has just been
 * lost. Changed before it cost anything, which is why there is no failure
 * story here to go with it.
 *
 * So every branch below now stamps `activity.source` instead (see
 * `LiveActivity` in `../types` for what the six values mean), the two
 * constants are gone, and the strings here are display text and nothing else -
 * written inline, at the one place each is produced, because there is no
 * longer anything else that has to agree with them.
 */

/**
 * The running commentary shown while a turn is in flight. Its job is to prove
 * the model is still doing something rather than hung, so it reports only what
 * is happening NOW: this turn's work, subagents included, and never the prose
 * already rendered in the transcript above it.
 */
export function describeActivity(view: SessionView, lineCount = 3, queued: readonly string[] = []): LiveActivity {
  // A turn starts at the user's last message, or at the line a timer drew
  // when it started one with no message (`wakeup`); anything before is
  // history. Without the second, every woken turn of a `/loop` was described
  // with the work of all the turns before it, back to the last thing typed.
  //
  // Not at a message still in the queue (`stillQueued`): its bubble is drawn
  // the moment it is sent, while the turn before it runs on. Started there,
  // a send made during a Bash call turned "Running Bash" into "Waiting for
  // Claude", with no calls counted and no lines, for as long as the call ran.
  // Walked past rather than filtered out first, which copied the whole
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
  // "Running Edit" is what is actually happening while one is in flight.
  const tools = thisTurn.filter((item) => item.kind === 'tool' || item.kind === 'edit');
  // Not a command once it runs in the background, which is what `taskId` on the
  // row says: it runs on beside the turn, often for longer, and "Running Bash"
  // over a model that has moved on to something else is the strip naming the
  // wrong thing. It has the pin above the composer instead. One the turn is
  // still waiting on IS the call being made. One from before a message folded into this turn counts
  // too - `runningBefore`.
  const running = [...tools].reverse().find(isRunningCall) ?? runningBefore(main, turnStart);

  // A pause wins the heading outright. It is the newest thing that happened,
  // and saying "Running Bash" through a two-minute retry is the exact
  // impression this frame exists to correct.
  const newest = thisTurn[thisTurn.length - 1];
  if (newest?.kind === 'waiting') {
    return {
      label: newest.label,
      // A line the CLI is working on rather than waiting out - a compaction in
      // progress - is the one pause the mascot squints for. Its failure
      // replaces it under the same key and is not busy.
      source: newest.busy ? 'compacting' : 'waiting',
      toolCount: tools.length,
      ...recentLines(activity, lineCount),
    };
  }

  // `source` moves with `label` on every arm, and is what anything downstream
  // is meant to branch on. The label is what the user reads; the source is what
  // the code reads, and keeping the two apart is why the pair is set together
  // here rather than recovered by comparing strings later.
  let label: string = 'Waiting for Claude';
  let source: LiveActivity['source'] = 'idle';
  if (running) {
    label = `Running ${running.name}`;
    source = 'tool';
  } else if (live.count > 0) {
    label = live.count === 1 ? 'Running subagent' : `Running ${live.count} subagents`;
    source = 'subagent';
  } else if (activity.length > 0 && activity[activity.length - 1].kind === 'thinking') {
    label = 'Thinking';
    source = 'thinking';
  } else if (activity.length > 0) {
    label = 'Working';
    source = 'busy';
  }

  return {
    label,
    source,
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

/**
 * What kind of moment this is, once the two live text buffers are taken into
 * account - and the ONE place that order is written. The mascot pulls this
 * face, and `liveHeading` below only words it, so the two cannot disagree.
 *
 * The buffers are the fastest thing the panel has. A thought and a paragraph both
 * reach the transcript only when their assistant message is COMPLETE, so
 * between the first token and that message `describeActivity` above has
 * nothing to go on and falls through to one of its two non-specific arms:
 * `source: 'busy'` when the turn has already done something, `source: 'idle'`
 * when it has not. Filling that gap is what these are for, and it is the ONLY
 * gap they may fill: a tool that is really running, a pause the CLI is really
 * taking and a subagent that is really working all outrank a paragraph the
 * reader can already watch arriving in the transcript below.
 *
 * That guard is not theoretical. Neither buffer is cleared by a tool call -
 * `liveThinking` survives until the reply starts or the turn does - so a
 * thought had immediately before a tool call was still in the buffer for as
 * long as that call ran, and it used to win outright. A minute of Bash under
 * a heading reading "Thinking" is the exact impression this strip exists to
 * correct.
 *
 * Takes two booleans rather than the two buffers. It only ever asked whether
 * each had a non-space character in it, and taking the strings meant the
 * caller had to hold the whole answer to ask - which is a subscription to
 * every revealed character, plus a scan of the answer per character.
 *
 * `busy` is "Working" - something was done this turn and nothing is in
 * flight, usually the model composing its next call - and `idle` is the wait
 * for the first word. Each has a face of its own; the names differ from the
 * sources only because `busy` reads badly as a face.
 *
 * `drafting` is the heading of a tool call the model is writing right now
 * (`session/toolDraft.ts`), and it outranks everything but a pause. Not a
 * buffer in the sense above: it is let go the moment the call is complete, so
 * it cannot linger into the work after it the way a thought does. A long Write
 * used to read "Thinking" for its whole minute - the thought before it was
 * still in the buffer, and nothing in the transcript said otherwise.
 */
export function liveMood(
  activity: LiveActivity,
  thinkingSaid: boolean,
  replySaid: boolean,
  drafting = ''
): LiveMood {
  if (drafting && !pausing(activity)) {
    return 'writing';
  }
  // The discriminant rather than the label. Asking `activity.source` what kind
  // of moment this is means a reworded heading stays a reworded heading, where
  // comparing the label made every one of these strings part of the logic.
  if (activity.source !== 'busy' && activity.source !== 'idle') {
    return activity.source;
  }
  if (thinkingSaid) {
    return 'thinking';
  }
  // The one state the transcript can never report while it is happening: the
  // reply is not an item until it is finished, so without this the strip said
  // "Working" - or, on a turn that answered without touching a tool, "Waiting
  // for Claude" - over a paragraph visibly being written.
  if (replySaid) {
    return 'writing';
  }
  return activity.source === 'busy' ? 'working' : 'idle';
}

/**
 * The heading: the turn's own label, unless `liveMood` says a buffer is
 * filling a gap the transcript cannot describe yet. A source that is itself
 * a thought already carries "Thinking" as its label, so the two buffer moods
 * are the only ones with words of their own here.
 */
export function liveHeading(
  activity: LiveActivity,
  thinkingSaid: boolean,
  replySaid: boolean,
  drafting = ''
): string {
  const mood = liveMood(activity, thinkingSaid, replySaid, drafting);
  if (mood === 'writing' && drafting) {
    return drafting;
  }
  return mood === 'thinking' ? 'Thinking' : mood === 'writing' ? 'Writing' : activity.label;
}

/** A pause the CLI is taking - the one thing newer than a call being written. */
function pausing(activity: LiveActivity): boolean {
  return activity.source === 'waiting' || activity.source === 'compacting';
}
