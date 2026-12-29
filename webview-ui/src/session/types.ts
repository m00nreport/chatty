import type { DiffLine, EditPair } from '../diff';
import type { SentImage } from '../attachments';
import type { PlanItem, StepStats } from '../../../src/types';
import type { WebResult } from './webResult';
import type { WakeupLine } from './wakeup';

export type { SentImage, PlanItem, StepStats, WebResult };

/** A raw SDK message, typed loosely - we read only the few fields we render. */
export type RawMessage = {
  type?: string;
  subtype?: string;
  parent_tool_use_id?: string | null;
  /**
   * `model` is `'<synthetic>'` on an answer the CLI wrote itself. `id` is the
   * API response the frame came from - see `thoughtLast` in the fold.
   */
  message?: { id?: string; role?: string; model?: string; content?: unknown };
  [key: string]: unknown;
};

export type ItemStatus = 'running' | 'done' | 'error' | 'stopped';

export type ContentItem =
  /** `images` is present only on a turn the user attached pictures to. */
  | {
      kind: 'user';
      id: string;
      text: string;
      images?: SentImage[];
      /** Which turn this is, counting from the start. Absent inside a subagent. */
      turn?: number;
      /**
       * The uuid this panel stamped the send with, when it was this panel that
       * sent it. Absent on every REPLAYED bubble - a resumed transcript's user
       * messages were sent by a process that is gone - and on a prompt that
       * arrived over the bridge from the phone. Absence is what makes the
       * badge impossible to draw on a message that cannot be waiting, so it
       * needs no separate flag.
       */
      sendUuid?: string;
      /**
       * Sent while a turn was running, so the CLI folds it into that turn or
       * runs it after: `sentMidTurn` on a bubble this panel invented, the
       * SDK's `isQueuedCommand` on one read back from the transcript. The
       * text Claude writes once the CLI has taken it in is its `reply`.
       */
      midTurn?: true;
    }
  /**
   * A message that crossed between this session and another Claude session.
   *
   * Incoming by default, and then it is not a turn the user took and
   * deliberately not numbered: `Rewind` is an offer about something the person
   * said, and this is somebody else's send arriving mid-conversation.
   *
   * `out` is the same card mirrored, drawn for a `SendMessage` call. Its `id`
   * is the call's own `tool_use` id so the result can settle it, which is why
   * it carries a `status` and the incoming one does not.
   */
  | {
      kind: 'peer';
      id: string;
      text: string;
      /** Sent by this session rather than received. */
      out?: true;
      /** Present on an outgoing card only: whether the send has landed. */
      status?: ItemStatus;
      /** The other session's display name. Sender-asserted, so drawn as reported speech. */
      name: string;
      /**
       * The sender's session, when it is one this panel can open. Absent
       * whenever the sending host stamps none, which is every local terminal
       * session measured so far - see `reducer/fold/peer.ts`.
       */
      sessionId?: string;
    }
  /**
   * A file the model put in front of the user with `show_file`.
   *
   * Only the path, never the bytes: the card asks the host for the file when
   * it is drawn (`session/filePreviews.ts`), so a transcript holding ten
   * screenshots holds ten strings. `id` is the call's `tool_use` id, which is
   * what the result settles and what the host's answer is keyed on.
   */
  | { kind: 'preview'; id: string; path: string; caption?: string; status: ItemStatus }
  /**
   * `reply` marks what Claude said to a `midTurn` message: the first text
   * after the CLI took it in (`awaitingReply` in the fold state). It lands
   * between two calls, and a work window would otherwise take it in as
   * narration (reported 2026-12-02). Text here
   * includes the thinking blocks that are Claude talking to the user, told
   * from reasoning by `isProgressUpdate`.
   */
  | { kind: 'text'; id: string; text: string; reply?: true }
  | { kind: 'thinking'; id: string; text: string }
  /**
   * The CLI reporting something it did, e.g. a model switch, or the line a
   * turn ends with. Not a user turn. `background` marks a task that finished
   * beside the turn - a background command, a VS Code terminal command that
   * ended late: Compact work folds that one in with the work it came during.
   * `failed` marks code Claude ran that failed or was stopped
   * (`codeRunFailure`): drawn in the warning colour, and folded in too.
   */
  /**
   * `ended` is the line a turn's result leaves (`turnNote`): the one note that
   * says a turn is over, which the live strip reads - see `runningBefore`.
   */
  | { kind: 'note'; id: string; text: string; background?: true; failed?: true; ended?: true }
  /**
   * The CLI warning about the session itself - settings that did not load, a
   * hook that could not answer. Not a `waiting` line, which would take over
   * the live strip's heading: nothing is paused, the turn carries on.
   * `key` is what makes two of them the same warning; see `cliWarning.ts`.
   */
  | { kind: 'warning'; id: string; text: string; key: string }
  /**
   * The `/mcp` card. Carries nothing: what it shows is the tab's one MCP
   * reading in panel state, because the card is a live view of the servers
   * rather than a record of them.
   */
  | { kind: 'mcp'; id: string }
  /**
   * Where the conversation above was folded into a summary.
   *
   * A divider rather than a note, because that is what it is: everything
   * before it is no longer in the model's context, and the line is the only
   * thing on screen that says where the memory ends.
   *
   * `summary` is what the model now remembers instead - the text the CLI
   * replays right after the boundary, folded under the line rather than drawn
   * as a bubble. Absent until that row arrives, and on a compaction old
   * enough that the CLI wrote none.
   *
   * `anchorUuid` is the uuid the boundary named for that row, and the only
   * reason a display item carries a uuid at all: it is what lets the summary
   * be attached because the CLI said the two belong together, rather than
   * because it arrived next. Absent when the boundary named none, and then
   * arriving next is all there is to go on.
   */
  | {
      kind: 'compaction';
      id: string;
      text: string;
      title: string;
      summary?: string;
      anchorUuid?: string;
    }
  /**
   * Where `/clear` started a new conversation - see `conversationReset.ts`.
   *
   * `at` is the CLI's ISO time, kept raw so the clock is read where it is
   * drawn rather than inside the fold. `trigger` is the frame's own word for
   * what cleared it, absent from an older emitter.
   */
  | { kind: 'cleared'; id: string; at?: string; trigger?: string }
  /**
   * Where the CLI started a turn on a timer - a `ScheduleWakeup` or a
   * scheduled task - so the reply under it has something above it that is
   * not the previous turn. See `wakeup.ts`; `at` is ISO, as on `cleared`.
   */
  | ({ kind: 'wakeup'; id: string } & WakeupLine)
  /**
   * A stretch that is not a hang: a retry between attempts, a rate limit
   * reached, a compaction folding the conversation up. Kept in the transcript
   * rather than held as transient state, because a limit outlives the turn
   * that hit it - and because a slow turn is worth being able to explain
   * afterwards.
   *
   * Not all of these are the CLI being IDLE - a compaction is it working hard
   * - which is why the shared word is "not this turn's own work" rather than
   * "a pause". They draw the same line and win the live strip the same way,
   * which is what makes them one kind.
   */
  | {
      kind: 'waiting';
      id: string;
      text: string;
      /** See `WaitingLine.key`: one line per key in a row, the newest wins. */
      key?: string;
      /** Two or three words, for the live strip's heading. */
      label: string;
      title: string;
      tone: 'quiet' | 'warn' | 'danger';
      /** See `WaitingLine.busy`: the CLI working on this, not waiting it out. */
      busy?: true;
    }
  /**
   * `web` is present only on a WebSearch or WebFetch that has answered: what
   * the search found, taken from the sidecar beside the result rather than
   * parsed out of the prose in it. See `session/webResult.ts`.
   */
  | {
      kind: 'tool';
      id: string;
      name: string;
      summary: string;
      /** The input `summary` stands in for, in full - what the row opens onto. */
      detail: string;
      status: ItemStatus;
      web?: WebResult;
      /**
       * The CLI's task id when the call runs on in the background: a Bash
       * with `run_in_background` or moved there while it ran, or a Monitor. What reads its output and
       * what stops it - see `session/taskOutput.ts`.
       */
      taskId?: string;
      /**
       * The turn is waiting on this command and the CLI can move it to the
       * background: what draws the button for that. See `foldTaskLifecycle`.
       */
      movable?: true;
    }
  /**
   * A file this turn changed, as one row that opens to its diff.
   *
   * Everything here is computed from the tool call's own arguments - an
   * `Edit` carries both the text it replaced and the text it wrote - so the
   * transcript can show the change without reading anything off disk.
   */
  | {
      kind: 'edit';
      id: string;
      /** The tool that made it: Edit, Write, MultiEdit, NotebookEdit. */
      name: string;
      path: string;
      /** What the call replaced, kept so the editor can diff the real file. */
      edits: EditPair[];
      /**
       * The previous content is unknown. A `Write` carries only what it wrote,
       * so a rewrite cannot report the lines it removed and must not pretend to.
       */
      whole: boolean;
      /**
       * Set when the row is drawn from the diff the CLI reported in the
       * call's RESULT rather than from the call: a `Write` over an existing
       * file, whose result says what changed (`src/writePatch.ts`). Holds
       * where in the new file the change landed. `whole` stays true, because
       * that still decides what can be located and put back - the call
       * carries no old text to do either with.
       */
      patch?: { from: number; to: number };
      added: number;
      removed: number;
      lines: DiffLine[];
      status: ItemStatus;
    }
  /** Where a subagent was dispatched. The node itself lives in `agentsById`. */
  | { kind: 'agent'; id: string }
  /** Where a Workflow run was dispatched. The node itself lives in `workflowsById`. */
  | { kind: 'workflow'; id: string }
  /**
   * A plan that finished, left where it finished. The pin above the composer
   * is for the plan in flight; once every step is done it has nothing left to
   * say there, and dropping it silently loses what the work turned out to be.
   */
  | { kind: 'plan'; id: string; items: PlanItem[]; stats?: StepStats[] }
  /**
   * A question Claude stopped to ask, and what it was told.
   *
   * The card lives above the composer because the turn is blocked on it, and
   * it is taken away the moment it is answered - which left no trace at all
   * of a decision the rest of the session then rests on. So the answer lands
   * in the conversation at the point it was given, folded like a finished
   * plan.
   *
   * The panel is the source here rather than the stream, and that is not the
   * usual mistake: the `tool_use` block carries the questions but is emitted
   * before anyone has answered, and the answers exist because the user clicked
   * them in this panel. The tool result downstream is this same answer coming
   * back round.
   */
  | {
      kind: 'questions';
      id: string;
      items: AnsweredQuestion[];
      /** The user declined to choose, so Claude was told to decide. */
      skipped: boolean;
      /**
       * Nobody ever answered, which a reopened session is the only source of:
       * the card is the tool call itself and a window reload takes the process
       * holding it. Different from `skipped`, where the model was told.
       */
      unanswered?: boolean;
      /** Which subagent asked, when it was not the main thread. */
      agent?: string;
    }
  /**
   * Where the CLI's own memory recall supervisor folded memory files into the
   * turn - the other half of what silently changes what the model knows
   * between one message and the next, alongside `compaction`.
   */
  | {
      kind: 'memoryRecall';
      id: string;
      mode: 'select' | 'synthesize';
      memories: RecalledMemory[];
    };

/** One memory file (or a synthesized digest of several) folded into a turn. */
export type RecalledMemory = {
  path: string;
  scope: 'personal' | 'team' | 'organization';
  content?: string;
};

/** One question with what it was answered with. Empty when it was skipped. */
export type AnsweredQuestion = {
  question: string;
  /** The short chip the card showed above the question, e.g. "Auth method". */
  header?: string;
  answer: string;
};

/** One subagent: the Agent tool_use that started it, plus everything it produced. */
export type AgentNode = {
  id: string;
  /** Which user turn dispatched this subagent, so progress can be scoped to it. */
  turn: number;
  label: string;
  subagentType: string;
  /**
   * The skill this box is a forked run of, without its slash - `code-review`.
   *
   * Set only for a `Skill` call that turned out to be forked, which is not
   * the same as every `Skill` call: an INLINE skill loads its instructions
   * into the thread that asked for them and does its work there, so it has no
   * box and never reaches here. The two are indistinguishable at the
   * `tool_use` - the difference only shows up as `status: 'inline' | 'forked'`
   * in the result - which is why the box is opened by work arriving nested
   * under the call rather than by the call itself. See `promoteToAgent`.
   *
   * A fork is not a `Task` subagent and must not read as one: one is a
   * command a person invoked, the other is work the model chose to fan out.
   */
  skill?: string;
  /**
   * `input.model` on the dispatching `tool_use`, present only when the
   * caller explicitly overrode it - which the Agent tool's own guidance
   * treats as the exception, not the norm. Absent means the subagent
   * inherited the session's default model; that is a fact about the wire
   * data, not "unknown", so it is never backfilled with a guess.
   */
  model?: string;
  /** `input.effort` on the same `tool_use`: an override like `model`, absent on the same terms. */
  effort?: string;
  /** The CLI's own id for this task, needed to stop it. */
  taskId?: string;
  /** The turn is waiting on it and it can go to the background, as on a tool row. */
  movable?: true;
  status: ItemStatus;
  items: ContentItem[];
  children: AgentNode[];
  /**
   * A present-tense one-liner from `task_progress.summary` (needs
   * `agentProgressSummaries: true`), refreshed every ~30s while the subagent
   * runs. Absent when the option is off, or before the first one arrives.
   */
  progressSummary?: string;
  /**
   * Token/tool/time totals for this subagent. Live from `task_progress.usage`
   * while it runs (same ~30s cadence as progressSummary), overwritten by the
   * final, authoritative `task_notification.usage` on settle. Absent until
   * the first one arrives.
   */
  usage?: { tokens: number; toolUses: number; durationMs: number };
};

/**
 * One `phase(...)` call inside a running Workflow script - or, when `kind` is
 * `'child'`, an entire nested `workflow()` call (one level of nesting only,
 * confirmed 2026-08-26: a child workflow trying to nest another throws).
 * `title` has already had the SDK's own literal `"▸ "` text prefix stripped
 * (its convention for showing nesting in a plain-text `/workflows` list) -
 * this UI signals nesting through `kind` and real layout instead.
 */
export type WorkflowPhase = {
  index: number;
  title: string;
  kind?: string;
};

/**
 * One `agent()` call inside a running Workflow script, as the workflow
 * runtime reports it in repeated `task_progress` snapshots. Its own tool
 * calls and reasoning never reach the stream; an open row reads them off the
 * agent's transcript instead (`workflowAgentWork.ts`). An empty `agentId` is
 * the runtime's way of saying queued - reported, not started.
 */
export type WorkflowAgentProgress = {
  agentId: string;
  /**
   * This agent's place in the run: a retry keeps the index and gets a new
   * agentId.
   */
  index?: number;
  label: string;
  phaseIndex: number;
  model?: string;
  /** Whatever the runtime sends - e.g. 'start' | 'done'. Kept loose on purpose. */
  state: string;
  attempt: number;
  promptPreview?: string;
  resultPreview?: string;
  tokens?: number;
  toolCalls?: number;
  /** Only on a finished entry. A running one has `startedAt` instead. */
  durationMs?: number;
  /** Epoch ms, from the CLI on this machine. What a running row's time counts from. */
  startedAt?: number;
};

/** One Workflow tool_use, plus the live phase/agent progress folded from `task_progress`. */
export type WorkflowNode = {
  id: string;
  turn: number;
  label: string;
  status: ItemStatus;
  phases: WorkflowPhase[];
  agents: WorkflowAgentProgress[];
};

export type SessionStatus = 'idle' | 'running' | 'ended' | 'error';

export type SessionView = {
  /** Main-thread content only. Subagent chatter lives in `agents`, never here. */
  main: ContentItem[];
  /** Root subagents, each nesting its own descendants. */
  agents: AgentNode[];
  /** Every subagent by id, so a placeholder in the transcript can resolve it. */
  agentsById: Record<string, AgentNode>;
  /** Every Workflow run by id, so a placeholder in the transcript can resolve it. */
  workflowsById: Record<string, WorkflowNode>;
  status: SessionStatus;
  error?: string;
  /** How many user turns this session has seen; the last one is the current turn. */
  turns: number;
  /**
   * How many turns have finished. `status` cannot stand in for this: two
   * results in a row carrying the same subtype leave it unchanged, so an
   * effect watching only the status misses the second one.
   */
  results: number;
};

/** What to show the user while a turn is still in flight. */
export type LiveActivity = {
  /** What is happening right now, e.g. "Running Bash" or "Thinking". */
  label: string;
  /**
   * WHICH branch of `describeActivity` produced that label - what KIND of
   * moment this is, as opposed to what it is called on screen.
   *
   * `liveHeading` is the reason it exists. It may replace the label only when
   * the transcript knew nothing specific, and it used to decide that by
   * comparing `label` against the two display strings that mean exactly that
   * ("Working" and "Waiting for Claude", exported from `activity.ts` as
   * `WORKING_LABEL` / `WAITING_LABEL` for no other purpose). That made copy
   * load-bearing for logic: rewording a heading the user READS would have
   * switched the thinking and writing overrides off without touching a line of
   * logic, and the only warning would have been a unit test complaining about
   * a string - which reads as a copy change to re-bless rather than as
   * behaviour that has just been lost. Replaced with this discriminant
   * 2026-08-29, before it cost anything.
   *
   * The seven, in the order `describeActivity` tries them: `waiting` is a
   * moment the CLI itself reported spending on something other than this
   * turn - a retry, a rate limit - and it wins outright; `compacting` is the
   * one such moment that is the CLI working hard rather than waiting, told
   * apart so the mascot can squint for it; `tool` is a call in flight;
   * `subagent` is one or more subagents still running; `thinking` is the
   * newest item on this turn being a thought; `busy` is work already done this
   * turn with nothing in flight; `idle` is a turn that has produced nothing at
   * all yet. The last two are the pair that means "nothing more specific is
   * known", and are the only two `liveHeading` is allowed to override.
   */
  source: 'waiting' | 'compacting' | 'tool' | 'subagent' | 'thinking' | 'busy' | 'idle';
  /** Tool calls in the CURRENT turn, subagents included. */
  toolCount: number;
  /** Most recent activity, newest last - the lines that scroll and fade. */
  lines: string[];
  /** The id of the item each of `lines` stands for: what the strip keys them by. */
  lineIds: string[];
};

/**
 * Which face the live strip's mascot pulls - `liveMood` in
 * `session/reducer/activity.ts` picks it, `components/Mascot.tsx` draws it.
 * Every source is a mood of its own, except `busy`, which reads as `working`;
 * `writing` is the one moment only a buffer can report.
 */
export type LiveMood = Exclude<LiveActivity['source'], 'busy'> | 'working' | 'writing';
