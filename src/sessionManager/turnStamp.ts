/**
 * Which of our own sends the stream has just answered.
 *
 * Its own file because it is one question with a long answer, and the answer
 * is entirely about what the SDK types say rather than about this panel.
 *
 * Every message the panel sends carries a uuid of its own
 * (`sessionManager/index.ts`, `sendMessage`), because an interrupt receipt's
 * `still_queued` lists uuid-stamped messages ONLY - so without one the receipt
 * could never say whether Stop had orphaned a queued message or merely delayed
 * it. The set of those uuids used to be documented as unprunable: "nothing in
 * the stream says a given uuid has been consumed". That is not true, and two
 * fields say otherwise:
 *
 *   - `SDKAssistantMessage.user_message_uuid` (`sdk.d.ts:3100`), stamped on
 *     the turn's FIRST reply frame - which is what makes a live "taken into
 *     work" badge possible at all, since it lands at the START of the answer.
 *   - `SDKResultMessage.user_message_uuid` (`sdk.d.ts:4677`, `4699`), on both
 *     the success and the error variant.
 *
 * Either one means the send has been taken off the queue: it is being answered
 * or it has been. It can never appear in a `still_queued` list again, so it is
 * safe to forget.
 */

import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';

/**
 * What the SDK stamps a turn with. Declared here rather than reached for
 * through a cast at the call site, so the two shapes that carry it are named
 * in one place.
 */
type Stamped = {
  user_message_uuid?: string;
  user_message_uuids?: unknown;
  parent_tool_use_id?: string | null;
};

/**
 * The least a frame has to look like for the question below to be answerable.
 *
 * Structural rather than `SDKMessage` so the WEBVIEW can ask it too: its own
 * frames arrive as `RawMessage`, an open record, and every `SDKMessage` is
 * assignable to this. The alternative was a second copy of the rule on the
 * other side of the protocol, and a rule written twice is a rule that drifts -
 * which is exactly how the session title went wrong for a day.
 *
 * Nothing runtime crosses with it: the SDK import above is `import type` and
 * is erased, so the webview bundle gains no dependency by reading this file.
 */
export type StampedFrame = { type?: string } & Stamped;

/**
 * Every client uuid this message says has been taken into work.
 *
 * `user_message_uuids` first (SDK 0.3.259+): every send the turn consumed, in
 * order. Several sends made close together run as ONE turn whose single stamp
 * is the LAST member's, so reading the stamp alone left the others waiting
 * for the life of the session. The list always contains the stamp, and is
 * absent from older CLIs - which is when the single stamp is the answer.
 *
 * **Subagent frames are excluded deliberately**, and the field's own note is
 * why: it is absent on frames with `parent_tool_use_id` set. Reading one
 * anyway would be reading a field that is not there, which is harmless today
 * and would silently start deleting the wrong thing if the CLI ever began
 * stamping them.
 *
 * Empty on plenty of legitimate frames - every later frame of a turn, meta
 * turns, turns the panel did not send, older CLIs - and every one of those is
 * simply "nothing to forget" rather than a case to handle.
 */
export function consumedUuids(message: StampedFrame): string[] {
  if (message.type !== 'assistant' && message.type !== 'result') {
    return [];
  }
  if (message.parent_tool_use_id) {
    return [];
  }
  const listed = Array.isArray(message.user_message_uuids)
    ? message.user_message_uuids.filter(
        (uuid): uuid is string => typeof uuid === 'string' && uuid !== ''
      )
    : [];
  if (listed.length > 0) {
    return listed;
  }
  return typeof message.user_message_uuid === 'string' && message.user_message_uuid
    ? [message.user_message_uuid]
    : [];
}

/**
 * Forget a send the stream has answered.
 *
 * **Only the stamped one, and NOT the whole set.** The tempting larger rule is
 * `queued_turn_count === 0` on a result (`sdk.d.ts:4672`) - nothing of ours is
 * waiting, so empty it - and it is wrong for a reason that does not show up in
 * a test: the count describes the moment the CLI PRODUCED the result, and a
 * send made between then and this loop reading it is already in the queue.
 * Clearing would forget it, the next Stop would not recognise its uuid in
 * `still_queued`, and the panel would go idle while a turn was still coming -
 * which is the exact defect the uuids were introduced to fix.
 *
 * A coalesced batch used to be the residue this left - its siblings were
 * never stamped - until `user_message_uuids` named every member. The
 * `queued_turn_count` rule stays unsound for the reason above.
 */
export function forgetConsumed(sent: Set<string>, message: SDKMessage): void {
  for (const uuid of consumedUuids(message)) {
    sent.delete(uuid);
  }
}
