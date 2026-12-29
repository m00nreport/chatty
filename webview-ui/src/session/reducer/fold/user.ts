/**
 * The user frame, which is three unrelated things wearing one type.
 *
 * Its own file because `type: 'user'` covers what the person actually typed,
 * what the CLI said about itself in the person's voice, and every tool result
 * coming back - and telling them apart is the whole of the work here. The two
 * tag patterns below are the CLI's, not ours; they are the only handle on the
 * second case.
 */

import { TERMINAL_LATE_END_TAG, isTerminalLateEnd } from '../../../../../src/terminalNames';
import { TASK_NOTIFICATION_TAG, isStopLine, isTaskNotification } from '../../../../../src/plumbingTurns';
import { asBlocks, text } from '../blocks';
import { settledStatusFrom } from '../statuses';
import { errorFrom, patchFrom, webFrom } from '../transcriptMemory';
import { foldPeer } from './peer';
import { sendRefused } from '../teams';
import { MAIN, applyWritePatch, bucketFor, findRow, isRewindPoint, nextId, noteFailedEdit, settle } from './state';
import type { FoldState } from './state';
import type { RawMessage, SentImage } from '../../types';

/**
 * A `command_lifecycle` `started` frame naming a bubble this panel sent while
 * a turn ran: the moment the CLI took it in, which is where Claude's answer to
 * it begins (`awaitingReply`). The bubble stands where it was typed, which can
 * be before text Claude was already writing; this frame is the CLI's own word
 * on where the message went in. Observes only - the wakeup fold reads the same
 * frames.
 */
export function foldTakenSend(state: FoldState, message: RawMessage): void {
  if (message.type !== 'command_lifecycle' || message.state !== 'started' || typeof message.command_uuid !== 'string') {
    return;
  }
  const uuid = message.command_uuid;
  const bubble = (state.buckets.get(MAIN) ?? []).find((item) => item.kind === 'user' && item.sendUuid === uuid);
  if (bubble?.kind === 'user' && bubble.midTurn === true) {
    state.awaitingReply = true;
  }
}

/**
 * The CLI reports its own actions - a model switch, a slash command's output -
 * as a user message wrapping the text in this tag. Rendering it verbatim put
 * `<local-command-stdout>Set model to sonnet</local-command-stdout>` in the
 * transcript as if the user had typed it, and counted it as a turn.
 */
const LOCAL_OUTPUT = /^<local-command-(?:stdout|stderr)>([\s\S]*)<\/local-command-(?:stdout|stderr)>$/;

/**
 * A backgrounded task's completion that happened while the panel was closed
 * is replayed this way on resume, not as a live `task_notification` system
 * message - there is no other carrier for it, since that message type is not
 * part of the persisted transcript. Reported live (2026-08-25) from a resumed
 * Workflow session: rendered verbatim as prose, the whole raw tag - task id,
 * output file path and the full JSON result - dumped into the transcript.
 * Shape confirmed from that real message rather than guessed.
 *
 * **Whether a row is one is `isTaskNotification`'s call, by its prefix**, and
 * this only pulls the body out, up to the first closing tag. Swept
 * 2026-10-18, 208 such rows on this machine: 200 are the tag alone, and 8
 * carry a `<system-reminder>` after it, the shape a plugin's background
 * security review leaves - an instruction to the model, never something to
 * show. Anchored at both ends, the old pattern drew those 8 as a bubble the
 * user seemed to have typed and counted a turn, while `plumbingTurns.ts`
 * already left them out of the rewind picker - the two numberings it exists
 * to keep together. A missing closing tag takes the rest of the body.
 */
const TASK_NOTIFICATION_BODY = new RegExp(
  `^<${TASK_NOTIFICATION_TAG}>([\\s\\S]*?)(?:</${TASK_NOTIFICATION_TAG}>|$)`
);

/**
 * A command started with `run_in_terminal` that ended after its tool call had
 * already answered "still running".
 *
 * The only wrapper here that is OURS - the three around it are the CLI's -
 * because the message is ours: `SessionManager.watchedTerminals` sends it into
 * the session so the model hears about the exit code the way it does about a
 * backgrounded shell command. Without a branch here it would be drawn as a
 * bubble the user appears to have typed, holding the whole output tail of a
 * test run they are already watching in the terminal beside the panel.
 *
 * **Only the first line is drawn**, and the rest is deliberately dropped. The
 * body carries the tail because the MODEL has no other way to see it; the user
 * has the terminal on screen, so the note says which command ended and with
 * what code and stops there.
 */
const TERMINAL_FINISHED_BODY = new RegExp(
  `^<${TERMINAL_LATE_END_TAG}>([\\s\\S]*?)(?:</${TERMINAL_LATE_END_TAG}>)?$`
);

/**
 * A slash command, as the stored transcript keeps it.
 *
 * The third of the CLI's tag wrappers to be handled here, and the third to be
 * reported the same way (2026-08-27, with a screenshot): after restarting the
 * editor a user bubble read
 * `<command-message>session-summary</command-message><command-name>/session-summary</command-name>`.
 * Live it is right, because live the panel draws the bubble from what was
 * typed - the expanded form only exists in the replay.
 *
 * **Matched tag by tag rather than as one anchored pattern, and that is the
 * whole trap.** Measured across every transcript on this machine, 62 such
 * messages, and they are NOT one layout:
 *
 *   60  command-name | command-message | command-args
 *    1  command-message | command-name | command-args
 *    1  command-message | command-name              <- the reported one
 *
 * So a single ordered regex would work on 60 of 62 and fail on exactly the
 * case that was reported.
 *
 * This is what says the message is one at all: the content must be NOTHING but
 * these tags, so a message that merely mentions one is left alone. A body that
 * breaks the pattern - an unclosed tag, a `</command-args>` inside the args -
 * simply falls through and is drawn verbatim, which is what it does today.
 *
 * Tag by tag, each to its own closing one. As one regular expression over the
 * whole it could be made to try every way of pairing them, and a line pasted
 * into the chat froze the panel (found by CodeQL, 2026-12-28).
 */
const COMMAND_TAG = /^\s*<(command-(?:name|message|args))>/;
/** The CLI writes each of the three at most once. */
const MOST_TAGS = 3;

/** What each tag holds, or nothing when the content is anything more than these tags. */
function commandTags(content: string): Map<string, string> | undefined {
  const values = new Map<string, string>();
  let rest = content;
  for (let tags = 0; tags < MOST_TAGS; tags += 1) {
    const tag = rest.match(COMMAND_TAG);
    if (!tag) {
      break;
    }
    const closing = `</${tag[1]}>`;
    const end = rest.indexOf(closing, tag[0].length);
    if (end === -1) {
      return undefined;
    }
    values.set(tag[1], rest.slice(tag[0].length, end));
    rest = rest.slice(end + closing.length);
  }
  return values.size > 0 && rest.trim() === '' ? values : undefined;
}

function tagValue(body: string, tag: string): string {
  const match = body.match(new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`));
  return match ? match[1] : '';
}

/**
 * The command as it was typed, so a replayed bubble says what the live one
 * said: `/model`, or `/model default` when there were arguments.
 *
 * `<command-message>` is dropped on purpose - it is the same name without its
 * slash and carries nothing the name does not. Empty when there is no
 * `<command-name>`, which is the caller's signal to leave the message alone.
 */
export function slashCommandText(content: string): string {
  const tags = commandTags(content);
  const name = tags?.get('command-name')?.trim();
  if (!name) {
    return '';
  }
  const args = tags?.get('command-args')?.trim();
  return args ? `${name} ${args}` : name;
}

export function foldUser(
  state: FoldState,
  message: RawMessage,
  parentId: string | null
): void {
  const content = message.message?.content;
  // Attached images ride alongside the text rather than inside the content
  // blocks: a block array in a user message means injected material here,
  // and the rule below depends on that staying true.
  const images = Array.isArray(message.images)
    ? message.images.filter(
        (image): image is SentImage =>
          typeof (image as SentImage)?.url === 'string'
      )
    : [];
  // Before every wrapper below, because this one is decided by `origin` rather
  // than by the text: a stored peer message is a user row carrying the whole
  // envelope, and read as prose it becomes a bubble holding a socket address
  // and a paragraph of harness instructions.
  if (foldPeer(state, message, parentId)) {
    return;
  }
  if (typeof content === 'string') {
    const trimmed = content.trim();
    /** All three wrappers below end the same way; empty text draws no row. */
    const pushNote = (text: string, background = false): void => {
      if (text) {
        bucketFor(state, parentId).push({ kind: 'note', id: nextId(state), text, ...(background ? { background: true } : {}) });
      }
    };
    const local = trimmed.match(LOCAL_OUTPUT);
    if (local) {
      pushNote(local[1].trim());
      return;
    }
    // Ours, and the predicate is shared with `plumbingTurns.ts` through the
    // tag it is built from: what the row IS is decided in one place, and this
    // regex only pulls the body out of it. The two rules had already diverged
    // over the closing tag before they were joined up.
    if (isTerminalLateEnd(trimmed)) {
      const body = trimmed.match(TERMINAL_FINISHED_BODY)?.[1] ?? '';
      pushNote(body.trim().split('\n')[0].trim(), true);
      return;
    }
    if (isTaskNotification(trimmed)) {
      const body = trimmed.match(TASK_NOTIFICATION_BODY)?.[1] ?? '';
      const toolUseId = tagValue(body, 'tool-use-id');
      const status = tagValue(body, 'status');
      if (toolUseId) {
        settle(state, toolUseId, settledStatusFrom(status));
      }
      pushNote(tagValue(body, 'summary'), true);
      return;
    }
    // A replayed slash command still gets an ordinary bubble and still counts
    // as a turn: it IS something the user sent, unlike the two wrappers above.
    // Only the text it is drawn with changes.
    const command = slashCommandText(trimmed);
    /** See `isRewindPoint`: the one rule both folds count turns by. */
    const folded = !isRewindPoint(message);
    // A screenshot with no words is still a turn.
    if (trimmed || images.length > 0) {
      if (parentId === null && !folded) {
        state.turns += 1;
      }
      bucketFor(state, parentId).push({
        kind: 'user',
        // A bubble this panel sent is keyed by its send, not the fold's
        // counter: taking a queued one back removes it from the middle of the
        // transcript, and a counter id would renumber everything after it -
        // remounting those rows, replaying entrances, closing open folds.
        id: typeof message.sendUuid === 'string' ? `send-${message.sendUuid}` : nextId(state),
        text: command || content,
        // Only the main thread's turns are numbered: a subagent's are not
        // points the conversation can be rewound to.
        ...(parentId === null && !folded ? { turn: state.turns - 1 } : {}),
        ...(images.length > 0 ? { images } : {}),
        // Present only on a bubble this panel invented on send; a replayed one
        // carries nothing here, which is exactly right - it cannot be queued.
        ...(typeof message.sendUuid === 'string' ? { sendUuid: message.sendUuid } : {}),
        ...(parentId === null && (message.isQueuedCommand === true || message.sentMidTurn === true) ? { midTurn: true } : {}),
      });
      // Where the CLI took it in, for the two kinds whose place says so: a
      // folded row read back from the transcript, and a message from
      // claude.ai, which has no uuid to wait for. A bubble this panel sent
      // mid-turn waits for its `started` frame instead - see `foldTakenSend`
      // - and leaves alone a reply still owed to the one before it: typed
      // while Claude was still answering that one, it cancelled the mark and
      // the answer folded into the window.
      if (parentId === null && !(message.sentMidTurn === true && typeof message.sendUuid === 'string')) {
        state.awaitingReply =
          message.isQueuedCommand === true || (message.sentMidTurn === true && typeof message.sendUuid !== 'string');
      }
    }
    return;
  }
  // Only tool results are read here. A `text` block inside a user message is
  // never something the user typed - it is injected material such as a
  // skill's body or a system reminder, and rendering it dumped thousands of
  // characters into the transcript. Real input arrives as string content.
  // The sidecar is one per MESSAGE, so it is only read for a message that
  // reports one call: on a row carrying two results there is no saying which
  // of them it describes.
  const blocks = asBlocks(content);
  const patch = blocks.filter((block) => block.type === 'tool_result').length === 1 ? patchFrom(message) : undefined;
  for (const block of blocks) {
    // The CLI's own line for a Stop: the turn is over with nothing said. A
    // stored transcript has no `result` frame to say so - see `foldResult`.
    if (parentId === null && block.type === 'text' && isStopLine(text(block.text))) {
      state.awaitingReply = false;
    }
    if (block.type === 'tool_result') {
      const toolUseId = text(block.tool_use_id);
      // A dispatch refused outright (concurrency or budget limit) answers
      // its immediate tool_result with is_error - and nothing ever
      // follows it, since it never actually started: no task_started, no
      // task_notification. Waiting for one the way a real background
      // launch's "launched successfully" reply does left the AgentNode
      // stuck at 'running' forever. A real launch's immediate reply is
      // always is_error: false, so this cannot misfire on the happy path.
      if (toolUseId && (!state.backgroundAgents.has(toolUseId) || block.is_error === true)) {
        // The row first: it is a cheap lookup, and parsing the result is only
        // worth it for a message card.
        const failed =
          block.is_error === true ||
          (findRow(state, toolUseId, 'peer') !== undefined && sendRefused(block.content));
        settle(state, toolUseId, failed ? 'error' : 'done', webFrom(message));
        if (failed) {
          noteFailedEdit(state, toolUseId, errorFrom(block));
        }
        // A `Write` over an existing file says here what it really changed.
        if (patch && !failed) {
          applyWritePatch(state, toolUseId, patch);
        }
      }
    }
  }
}
