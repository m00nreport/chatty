/**
 * The bookkeeping behind every tool call that is waiting on the user: what is
 * remembered about one, how it is registered, and each of the ways it can be
 * settled.
 *
 * Its own file because the whole thing is one invariant - a promise handed to
 * the SDK blocks the tool call until somebody resolves it, so EVERY path out
 * has to settle exactly once and take its card off the screen under the name
 * it was put up with. Keeping the map and its five exits together is what
 * makes that checkable by reading rather than by remembering.
 *
 * The map itself stays owned by the session: these take it as an argument.
 */

import type { CanUseTool, PermissionResult } from '@anthropic-ai/claude-agent-sdk';
import { DENIAL_MESSAGE, sessionScoped, toRequest } from '../permissions';
import type { PermissionDecision } from '../permissions';
import { answeredInput, questionsFrom, QUESTION_TOOL, SKIPPED_MESSAGE } from '../questions';
import type { QuestionAnswers } from '../questions';
import { KEEP_PLANNING_MESSAGE, planFrom, PLAN_MODE_TOOL } from '../planMode';

/** One tool call waiting on an answer. */
export type Pending = {
  settle: (result: PermissionResult | null) => void;
  suggestions: unknown[];
  /**
   * The arguments the call was made with. Answering a question hands them back
   * with the answers added, and a tool that reads its own questions out of its
   * input needs the rest of them intact.
   */
  input?: Record<string, unknown>;
  /**
   * The event that takes this card back off the screen. A question and a plan
   * proposal are drawn as their own cards rather than through the permission
   * dialog, so each is withdrawn under its own name - and there are two paths
   * that withdraw one (the SDK abandoning the request, the session closing),
   * which is why the answer is decided once here rather than worked out again
   * by whichever path gets there.
   */
  withdrawn: 'permissionWithdrawn' | 'questionWithdrawn' | 'planProposalWithdrawn';
};

/** Tool calls waiting on the user, by the SDK's request id. */
export type PendingPermissions = Map<string, Pending>;

/** How these reach the panel. The session's own `emit`, narrowed to what is used. */
export type EmitEvent = (event: string, ...args: unknown[]) => void;

/**
 * Ask the panel. The promise this returns is what blocks the tool call, so
 * every path out of it has to settle - a click, the SDK abandoning the
 * request, or the session closing.
 */
export function createAskPermission(pending: PendingPermissions, emit: EmitEvent): CanUseTool {
  return (toolName, input, options) =>
    new Promise((resolve) => {
      const { requestId } = options;

      // A question is not a permission. Drawn through the dialog it reads as
      // "Claude wants to run AskUserQuestion", with what is actually being
      // asked buried in the arguments. A malformed call still falls through to
      // the dialog, because a call nobody can answer is still one to refuse.
      const questions = toolName === QUESTION_TOOL ? questionsFrom(input) : undefined;
      // Same shape, same reason: the plan is the whole of the ask, and the
      // permission dialog would show its name instead of its contents.
      const plan = toolName === PLAN_MODE_TOOL ? planFrom(input) : undefined;
      // Settled here, before the entry exists, so that the two withdrawal
      // paths cannot disagree about which card this is.
      const withdrawn = questions
        ? 'questionWithdrawn'
        : plan
          ? 'planProposalWithdrawn'
          : 'permissionWithdrawn';
      // The rules a "session" answer may write, decided once for both the card
      // and the answer. Emptied when the CLI says the rule on offer grants
      // more than this call: the card then offers no Allow for session, and
      // even a stale "session" answer settles as a plain allow. The same for a
      // call auto mode could not check (`askWhenAutoModeCannotCheck`): the
      // SDK says an allow covers that call only and drops any rule sent with it.
      const suggestions =
        options.suppressAlwaysAllowRule || options.autoModeUnchecked ? [] : options.suggestions ?? [];

      pending.set(requestId, {
        settle: resolve,
        suggestions,
        input,
        withdrawn,
      });

      // The SDK abandons a request when its turn is interrupted. Resolving
      // null rather than a denial says "no decision was made", which is what
      // happened - nobody refused anything.
      options.signal.addEventListener(
        'abort',
        () => {
          if (pending.delete(requestId)) {
            emit(withdrawn, requestId);
            resolve(null);
          }
        },
        { once: true }
      );

      if (plan) {
        emit('planProposal', {
          requestId,
          plan,
          ...(options.agentID ? { agent: options.agentID } : {}),
        });
        return;
      }

      if (questions) {
        emit('questions', {
          requestId,
          questions,
          ...(options.agentID ? { agent: options.agentID } : {}),
        });
        return;
      }

      emit(
        'permission',
        toRequest({
          requestId,
          toolUseId: options.toolUseID,
          toolName,
          input,
          title: options.title,
          description: options.description,
          decisionReason: options.decisionReason,
          agentId: options.agentID,
          suggestionCount: suggestions.length,
          mcpServer: options.mcpServer,
          defaultToNo: options.defaultToNo,
          autoModeUnchecked: options.autoModeUnchecked,
        })
      );
    });
}

/**
 * Answer one waiting tool call. Unknown ids are ignored rather than thrown
 * on: a withdrawn request can still be clicked, since the card only
 * disappears once the webview has been told.
 */
export function settlePermission(
  pending: PendingPermissions,
  requestId: string,
  decision: PermissionDecision
): void {
  const entry = pending.get(requestId);
  if (!entry) {
    return;
  }
  pending.delete(requestId);
  if (decision === 'deny') {
    // No `interrupt`: the model should be free to try another way rather
    // than have the whole turn torn down because one call was refused.
    entry.settle({ behavior: 'deny', message: DENIAL_MESSAGE });
    return;
  }
  entry.settle({
    behavior: 'allow',
    ...(decision === 'session' && entry.suggestions.length > 0
      ? { updatedPermissions: sessionScoped(entry.suggestions as { destination?: unknown }[]) }
      : {}),
  } as PermissionResult);
}

/**
 * Answer a question the model asked.
 *
 * The answers ride back on the tool's own input: its schema carries an
 * `answers` field described as filled in by the permission component, which
 * is this. Skipping denies the call with a message instead - the model then
 * decides for itself rather than waiting on an answer nobody gave.
 */
export function settleQuestions(
  pending: PendingPermissions,
  requestId: string,
  answers?: QuestionAnswers
): void {
  const entry = pending.get(requestId);
  if (!entry) {
    return;
  }
  pending.delete(requestId);
  entry.settle(
    answers
      ? { behavior: 'allow', updatedInput: answeredInput(entry.input, answers) }
      : { behavior: 'deny', message: SKIPPED_MESSAGE }
  );
}

/**
 * Agree a plan, or send the model back to planning.
 *
 * Approving is an ordinary allow: the CLI answers the tool with "User has
 * approved your plan. You can now start coding" and leaves plan mode itself.
 * Not approving denies it with a message, which keeps the session planning -
 * measured, both.
 *
 * `onApproved` is where the session takes its own plan switch off; it runs
 * only on the approving path, and before the tool call is answered.
 */
export function settlePlanProposal(
  pending: PendingPermissions,
  requestId: string,
  approved: boolean,
  onApproved: () => void
): void {
  const entry = pending.get(requestId);
  if (!entry) {
    return;
  }
  pending.delete(requestId);
  if (approved) {
    onApproved();
  }
  entry.settle(
    approved ? { behavior: 'allow' } : { behavior: 'deny', message: KEEP_PLANNING_MESSAGE }
  );
}

/**
 * Nothing can be waiting on a session that is gone.
 *
 * Each entry is withdrawn under the name it was registered with: this map
 * holds questions and plan proposals too, and withdrawing one of those as a
 * permission withdraws nothing on screen - the old session's card stays up
 * over the new session's transcript, still answerable into it.
 */
export function settleAllPending(pending: PendingPermissions, emit: EmitEvent): void {
  for (const [requestId, entry] of pending) {
    emit(entry.withdrawn, requestId);
    entry.settle(null);
  }
  pending.clear();
}
