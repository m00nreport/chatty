/**
 * The transcript after `/clear`, which the CLI announces with a
 * `conversation_reset` frame.
 *
 * Read off the frame rather than worked out. Until 2026-10-03 the panel never
 * looked at it: the old conversation stayed on screen under a session that no
 * longer had it, and `usage.ts` inferred the reset from the cost falling one
 * result later. Measured with `scripts/probe-conversation-reset.mjs` against
 * Claude Code 2.1.288: the frame names the send that asked for it
 * (`user_message_uuid` is the uuid this panel stamped the bubble with), and
 * every frame after it carries a NEW session id.
 *
 * The old conversation is dropped rather than kept above a line, because a
 * reload could not keep it: the tab reopens the new session, whose transcript
 * on disk starts at the `/clear` itself. The old one is still a session of its
 * own in the history list.
 */

import { asBlocks, text } from './reducer/blocks';
import { isBackgroundShellStart, movedToBackground } from './reducer/fold/task';
import type { RawMessage } from './types';

export function isConversationReset(message: RawMessage): boolean {
  return message.type === 'conversation_reset';
}

const CLEARED_BY: Record<string, string> = {
  plan_mode_exit: 'Cleared when the plan was approved',
  fresh_session: 'Started fresh to carry out the plan',
  onboarding: 'Cleared to run onboarding again',
};

/**
 * The hover on the cleared line: why, when, and where the old one went.
 *
 * `time` is handed in so the clock and the locale stay out of this file and
 * out of its tests.
 */
export function clearedTitle(item: { at?: string; trigger?: string }, time: (at: Date) => string): string {
  const why = (item.trigger && CLEARED_BY[item.trigger]) || 'Cleared';
  const at = item.at ? new Date(item.at) : undefined;
  const when = at && !Number.isNaN(at.getTime()) ? ` at ${time(at)}` : '';
  return `${why}${when}. The earlier conversation is still in Recent sessions.`;
}

/**
 * What stays on screen once `frame` has arrived.
 *
 * The `/clear` bubble stays and the frame goes right under it, which is also
 * where the reloaded transcript starts. Under them, any background command
 * still running, which the reset does not stop. Then only this panel's own
 * sends typed since: those are queued behind the `/clear` and open the next
 * conversation. Everything else after the bubble is the turn a queued `/clear`
 * waited behind, which belongs to the old one.
 *
 * Without a bubble to anchor on - typed on the phone, a plan approved with a
 * fresh context, an emitter too old to name it - nothing before the frame can
 * be placed, and the SDK says to reset on every frame whatever its trigger.
 *
 * `frame` arrives already carrying a time - its own, or the moment it arrived
 * (`arrival.ts`) - which is what the line prints.
 */
export function afterReset(messages: RawMessage[], frame: RawMessage): RawMessage[] {
  const uuid = frame.user_message_uuid;
  const at =
    typeof uuid === 'string'
      ? messages.findIndex((message) => message.type === 'user' && message.sendUuid === uuid)
      : -1;
  const running = stillRunningShells(messages);
  if (at < 0) {
    return [frame, ...running];
  }
  const typedSince = messages
    .slice(at + 1)
    .filter((message) => message.type === 'user' && typeof message.sendUuid === 'string');
  return [messages[at], frame, ...running, ...typedSince];
}

/**
 * The background commands of the old conversation that are still running, as
 * the two frames that draw each one: its call, alone, and its `task_started`.
 * One that was moved to the background while it ran started in the foreground;
 * its frame comes along saying what is true now, so the move need not.
 *
 * A background command outlives `/clear` - measured with
 * `scripts/probe-background-edges.mjs`: its output went on growing after the
 * reset and its `task_notification` arrived later, naming the same call. So
 * it stays on screen under the cleared line, with its Stop and its output,
 * and settles when that notification comes. The rest of the message that
 * made the call does not come with it; only the call does.
 */
function stillRunningShells(messages: RawMessage[]): RawMessage[] {
  const ended = new Set(
    messages
      .filter((message) => message.subtype === 'task_notification')
      .map((message) => message.tool_use_id)
  );
  const moved = new Set(messages.map(movedToBackground));
  const kept: RawMessage[] = [];
  for (const message of messages) {
    const started =
      message.subtype === 'task_started' && moved.has(text(message.task_id))
        ? { ...message, is_backgrounded: true }
        : message;
    const id = text(started.tool_use_id);
    if (!isBackgroundShellStart(started) || ended.has(id)) {
      continue;
    }
    const call = callNamed(messages, id);
    if (call) {
      kept.push(call, started);
    }
  }
  return kept;
}

/** The main-thread `tool_use` with this id, as an assistant frame of its own. */
function callNamed(messages: RawMessage[], id: string): RawMessage | undefined {
  for (const message of messages) {
    if (message.type !== 'assistant' || message.parent_tool_use_id) {
      continue;
    }
    const block = asBlocks(message.message?.content).find(
      (candidate) => candidate.type === 'tool_use' && candidate.id === id
    );
    if (block) {
      return { ...message, message: { ...message.message, content: [block] } };
    }
  }
  return undefined;
}
