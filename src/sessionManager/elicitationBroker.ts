/**
 * The bookkeeping behind every MCP question waiting on the user.
 *
 * `permissionBroker.ts`'s twin, kept apart because the two promises settle
 * with different things: a permission with a `PermissionResult`, where `null`
 * means "no decision was made", and an elicitation with an MCP result, where
 * `null` means something else entirely - "the answer was already sent another
 * way" - and would leave the server waiting until its own timeout. So nothing
 * here ever settles `null`; the no-answer exits settle `cancel`.
 *
 * The invariant is the same one, and so is the reason for a file: the SDK
 * blocks the tool call on this promise, so every path out settles exactly
 * once and takes the card down under the name it was put up with.
 *
 * Both no-answer exits were measured rather than assumed
 * (`scripts/probe-elicitation.mjs`): an interrupt aborts the signal at the
 * instant it lands, and a server that gives up on its own timeout aborts it
 * at that moment too. So listening to the signal covers every exit nobody
 * clicked; closing the session is the one left, and `settleAllElicitations`
 * is that.
 */

import type { OnElicitation } from '@anthropic-ai/claude-agent-sdk';
import { elicitationAsk } from '../elicitation';
import type { ElicitAnswer, ElicitContent } from '../elicitation';
import type { EmitEvent } from './permissionBroker';

type Pending = {
  settle: (answer: ElicitAnswer) => void;
  /** The link a URL ask offers, kept here so the host opens what it checked. */
  url?: string;
};

/** Questions from MCP servers waiting on the user, by the SDK's request id. */
export type PendingElicitations = Map<string, Pending>;

export function createOnElicitation(pending: PendingElicitations, emit: EmitEvent): OnElicitation {
  return (request, { signal, requestId }) =>
    new Promise((resolve) => {
      if (signal.aborted) {
        resolve({ action: 'cancel' });
        return;
      }
      const ask = elicitationAsk(requestId, request);
      pending.set(requestId, {
        settle: resolve,
        ...(ask.mode === 'url' ? { url: ask.url } : {}),
      });
      signal.addEventListener(
        'abort',
        () => {
          if (pending.delete(requestId)) {
            emit('elicitationWithdrawn', requestId);
            resolve({ action: 'cancel' });
          }
        },
        { once: true }
      );
      emit('elicitation', ask);
    });
}

/**
 * Answer one waiting question. Unknown ids are ignored, as they are for a
 * permission: the card can still be clicked after the ask was withdrawn.
 *
 * Content rides only on `accept`. MCP gives it no meaning on the other two,
 * and a declined form's half-typed fields are nothing the server was given.
 * This is the one place that says so: callers pass the answer as it came.
 */
/** An answer as the card sends it - content may ride along on any action. */
export type ElicitReply = { action: ElicitAnswer['action']; content?: ElicitContent };

export function settleElicitation(
  pending: PendingElicitations,
  requestId: string,
  answer: ElicitReply
): void {
  const entry = pending.get(requestId);
  if (!entry) {
    return;
  }
  pending.delete(requestId);
  entry.settle(
    answer.action === 'accept'
      ? { action: 'accept', ...(answer.content ? { content: answer.content } : {}) }
      : { action: answer.action }
  );
}

/** The link a waiting URL ask offers, as it was checked when it arrived. */
export function elicitationUrlOf(pending: PendingElicitations, requestId: string): string | undefined {
  return pending.get(requestId)?.url;
}

/** Nothing can be waiting on a session that is gone. */
export function settleAllElicitations(pending: PendingElicitations, emit: EmitEvent): void {
  for (const [requestId, entry] of pending) {
    emit('elicitationWithdrawn', requestId);
    entry.settle({ action: 'cancel' });
  }
  pending.clear();
}
