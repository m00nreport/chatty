import { consumedUuids } from '../../../src/sessionManager/turnStamp';
import type { RawMessage } from './types';

/**
 * Which of this panel's own sends are still waiting for a turn of their own.
 *
 * Its own file because it is one question with three rules, and two of the
 * three are only right for reasons that are invisible at the call site.
 *
 * **Why the panel has to answer this at all.** The bubble is not in the
 * stream: `App.tsx` invents it on send, because the host drops the CLI's echo
 * of it (`streamConsumer.ts`). So nothing about a sent message - including whether it is still
 * queued - arrives ready-made. It was asked for on 2026-08-27 in exactly those
 * words: is it queued, or has Claude picked it up?
 *
 * **What makes it answerable.** Every send now carries a uuid minted HERE
 * (`sendId.ts`) and handed to the host, which passes it to the SDK rather than
 * minting its own. That uuid is the join key: the CLI stamps it on the first
 * frame of the turn that answers it, so the moment a send stops waiting
 * arrives at the START of the answer rather than at its end.
 */

/**
 * How many of ours the CLI says are still queued behind the finished turn.
 *
 * `queued_turn_count` is on both result variants (`sdk.d.ts:4795`, `4849`) and
 * counts turns that will run with no further input. Absent on older CLIs,
 * which is read as "no answer" rather than as zero - the difference matters,
 * because zero is what clears every badge below.
 */
function queuedTurnCount(message: RawMessage): number | undefined {
  const value = message.queued_turn_count;
  return typeof value === 'number' ? value : undefined;
}

/**
 * The empty list, keeping the array itself when it was already empty.

 * Not one of the queue's own rules, and it is here rather than in a utils file
 * only so that every producer of this array is in one place. What it is really
 * about is React context identity - the same contract `enqueue` and `without`
 * hold, and the same one `panelState.ts`'s `patch` and `withUnique` hold for
 * their own values. That the rule is written out five times and enforced
 * nowhere is in docs/TODO.md.
 *
 * For the two callers that empty the queue outright rather than by uuid - an
 * interrupt that orphaned everything, and a restored transcript. Both were
 * `setQueuedSends([])`, which allocates even when there was nothing queued,
 * which is the common case for both of them. Same contract as `enqueue` and
 * `without`: identity is what the context consumers read.
 */
export function cleared(queued: readonly string[]): readonly string[] {
  return queued.length === 0 ? queued : [];
}

/** Drop one uuid, keeping the array itself when it was not on the list. */
export function without(queued: readonly string[], uuid: string): readonly string[] {
  return queued.includes(uuid) ? queued.filter((held) => held !== uuid) : queued;
}

export function enqueue(queued: readonly string[], uuid: string): readonly string[] {
  // The SAME array back when the uuid is already on it. This list is the value
  // of `QueuedSendsContext`, which every user bubble in the transcript reads,
  // and a context update walks straight through the `memo` on
  // `ContentItemList` - so a copy meaning "nothing changed" re-rendered every
  // bubble in the session. Identity is the contract here, not just contents.
  return queued.includes(uuid) ? queued : [...queued, uuid];
}

/**
 * The CLI's own answer for one send, when it gives one.
 *
 * **This frame is the whole point and it was nearly missed.** `docs/TODO.md`
 * said `command_lifecycle` was "described in prose and declared as no message
 * type anywhere in the public types. Whether they actually arrive is a probe,
 * not a read." The first half is still true in 0.3.251 - there is no type for
 * it - and the second half was never carried out, so the badge was first built
 * on three rules inferred from other frames instead.
 *
 * `scripts/probe-fold-signal.mjs` carried it out on 2026-08-28. They arrive,
 * they carry `command_uuid` - which is the uuid WE minted for the send - and
 * they carry exactly the state the badge is asking about:
 *
 *   7.029s  queued     the send goes in
 *  13.223s  started    folded into the running turn - 37s before its result
 *  50.458s  completed  the turn ends
 *
 * The reported bug is the gap between the second line and the third: the badge
 * had nothing to clear it on until `completed`, so it sat on a message the
 * model was visibly answering. Reported with a screenshot the same day.
 *
 * So the badge is now READ rather than worked out: it is on exactly while the
 * CLI says `queued`. That is this panel's oldest recurring defect corrected
 * one more time - a value computed locally when the stream already carries it.
 */
function lifecycleOf(message: RawMessage): { uuid: string; state: unknown } | undefined {
  if (message.type !== 'command_lifecycle') {
    return undefined;
  }
  const uuid = message.command_uuid;
  return typeof uuid === 'string' && uuid ? { uuid, state: message.state } : undefined;
}

/** Whether a `command_lifecycle` frame says one of ours is waiting. */
function lifecycle(message: RawMessage): { uuid: string; queued: boolean } | undefined {
  const said = lifecycleOf(message);
  if (!said) {
    return undefined;
  }
  const { uuid } = said;
  // Anything that is not the word `queued` means it is not queued - including
  // a state nobody has observed yet. Read literally on purpose: the failure
  // being fixed is a badge that STICKS, and an unknown state defaulting to
  // "still waiting" is how it would stick again.
  return { uuid, queued: said.state === 'queued' };
}

/**
 * The send a `command_lifecycle` frame says the CLI dropped from its queue:
 * one taken back by `cancel_async_message`, or one swept with it. Read per
 * uuid because the cancel's own answer cannot speak for the rest of a batch:
 * cancelling the one uuid that stands for a coalesced batch drops all of it
 * and answers `false` (`sdk.d.ts`, "Cancellation granularity"). A frame for
 * each is the only thing that would say so. `scripts/probe-cancel-queued.mjs`
 * measured the frame for the single case; the batch case is the SDK's word,
 * and so is a Stop from claude.ai that drops what is waiting
 * (`cancel_queued`). The panel's own Stop leaves a waiting send to run.
 *
 * **Not a send in `taken`** (every uuid `takenSends` has named). `cancelled` is
 * also how the CLI ends a send whose turn was stopped: measured on 2.1.354 by
 * `scripts/probe-stop-lifecycle.mjs`, `started` and then `cancelled` for the
 * message being answered, for one folded into that turn, and for each of two
 * that ran together as one turn. Those were read
 * and stay in the stored transcript; taking the word alone for "dropped" made
 * the message vanish on Stop, with its words given back to nobody.
 */
export function cancelledSend(message: RawMessage, taken: ReadonlySet<string>): string | undefined {
  // Not only ours that were asked back: one dropped with them, or by a Stop
  // from claude.ai, comes here too, and App puts its words back.
  const said = lifecycleOf(message);
  return said?.state === 'cancelled' && !taken.has(said.uuid) ? said.uuid : undefined;
}

/**
 * Our sends this frame says the CLI has taken into a turn, which nothing can
 * give back any more: `started` or `completed`, or the stamp. Not the rules
 * that empty the list in bulk: those name no send, and one the CLI drops
 * after them still needs its words.
 */
export function takenSends(message: RawMessage): string[] {
  if (message.type === 'command_lifecycle') {
    const said = lifecycleOf(message);
    return said && (said.state === 'started' || said.state === 'completed') ? [said.uuid] : [];
  }
  return consumedUuids(message);
}

/**
 * The queue after one frame from the stream.
 *
 * `command_lifecycle` above answers it outright and is tried first. Everything
 * below is the fallback for a CLI that does not emit one - the badge is put on
 * locally at send time, so without these it could never come off there. They
 * are kept rather than deleted for that reason alone, and because a badge that
 * sticks is the failure this whole file exists to avoid: every rule here can
 * only ever REMOVE, so an extra one cannot make it stick.
 *
 * Two of them, and they are not interchangeable:
 *
 *   1. **The stamp.** `consumedUuids` (shared with the host, one definition)
 *      is the exact answer for the messages it names: each send is being
 *      answered or has been, and can never be queued again.
 *
 *   2. **An idle result clears the REST.** A batch of sends folded into one
 *      turn carries ONE representative uuid - the SDK says so in as many words
 *      (`sdk.d.ts:3942`, on cancellation granularity) - named in full by
 *      `user_message_uuids` since SDK 0.3.259, which rule 1 now reads, but not
 *      by an older CLI, and not when a send was merged without any reply frame
 *      for rule 1 to see. Without this rule their badges would
 *      sit there for the life of the session saying "waiting" about messages
 *      that were answered minutes ago. `queued_turn_count === 0` on a result
 *      means nothing of ours is still waiting, so nothing may still claim to
 *      be.
 *
 * **The race rule 2 accepts, stated rather than hidden.** The count describes
 * the moment the CLI PRODUCED the result; a send made between then and this
 * function reading it is already queued and would have its badge cleared a
 * beat early. That is the same window `forgetConsumed` refuses to clear the
 * uuid SET on - and the trade is opposite here on purpose. There, forgetting a
 * uuid loses an interrupt receipt's only handle on it and the panel goes idle
 * while a turn is still coming; here, the worst case is a badge that vanishes
 * a moment before the turn it was waiting for starts. One is a hang, the other
 * is an early truth.
 *
 * Subagent frames are ignored by rule 1 through `consumedUuids`, and by rule 2
 * here: a nested result is not the main thread's queue emptying.
 */
export function queuedAfter(
  queued: readonly string[],
  message: RawMessage
): readonly string[] {
  // First, and ahead of the empty-list shortcut below, because this is the one
  // frame that can PUT a send on the list as well as take it off.
  const said = lifecycle(message);
  if (said) {
    return said.queued ? enqueue(queued, said.uuid) : without(queued, said.uuid);
  }
  if (queued.length === 0) {
    // Already empty, so `[]` would be a fresh identity meaning nothing.
    return queued;
  }
  if (message.parent_tool_use_id) {
    return queued;
  }
  if (message.type === 'result' && queuedTurnCount(message) === 0) {
    return cleared(queued);
  }
  // `without` hands back the same array for a uuid that is not on it, so a
  // turn naming none of ours keeps the list's identity.
  return consumedUuids(message).reduce((left, uuid) => without(left, uuid), queued);
}
