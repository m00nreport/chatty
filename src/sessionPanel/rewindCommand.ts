/**
 * The Rewind command, end to end: read the stored session, work out which
 * turns can be gone back to, ask, and do it.
 *
 * Its own file because it is almost entirely dialogue. The rule about what a
 * rewind may target lives in `../rewind.ts` and is pure; what is here is the
 * sequence of native prompts around it, which needs nothing from a panel
 * beyond the session it is showing and the query to run the rewind on.
 */

import * as vscode from 'vscode';
import { storedConversation } from '../storedConversation';
import { describePreview, describeResult, storedTargets, targetForTurn } from '../rewind';
import type { RewindTarget } from '../rewind';
import { forNotification, withoutBidiControls } from '../filePaths';
import type { SessionManager } from '../sessionManager';

/**
 * Put the files back to how they were at an earlier turn.
 *
 * Two steps, deliberately. The dry run says exactly what would change, and
 * that sentence is the confirmation - "are you sure" over an unknown number
 * of files is not a question anyone can answer. It also catches the case
 * where a rewind would do nothing at all, which the SDK reports as success.
 */
export async function rewindToTurn(
  sessionManager: SessionManager,
  sessionId: string | undefined,
  root: string,
  /** The compactions the panel started while the session sat idle, as the tab was given them. */
  idleCompactions: readonly string[],
  turn?: number,
  text?: string
): Promise<void> {
  if (!sessionId) {
    void vscode.window.showInformationMessage(
      'This session has not written anything yet, so there is nothing to undo.'
    );
    return;
  }

  let targets: RewindTarget[];
  try {
    // The list the reopened tab numbered its turns from, so a turn's position
    // means the same thing on both sides: every stretch of the conversation,
    // counted the way the tab counts it - see `storedTargets`.
    const { messages, entries } = await storedConversation(sessionId, root);
    targets = storedTargets(messages, entries, idleCompactions);
  } catch (error) {
    void vscode.window.showErrorMessage(
      forNotification(`Could not read this session: ${error instanceof Error ? error.message : String(error)}`)
    );
    return;
  }

  if (targets.length === 0) {
    void vscode.window.showInformationMessage('No turn in this session to rewind to.');
    return;
  }

  // Named from the transcript: a Rewind button on a message says which turn
  // it means, so there is nothing to pick.
  const named =
    turn === undefined || text === undefined ? undefined : targetForTurn(targets, turn, text);
  if (turn !== undefined && !named) {
    void vscode.window.showInformationMessage(
      'That turn is not in the stored session, so there is nothing to rewind to.'
    );
    return;
  }

  const picked =
    named ??
    (await vscode.window.showQuickPick(
      targets.map((target, index) => ({
        label: target.label,
        description: index === 0 ? 'the last thing you asked' : undefined,
        uuid: target.uuid,
      })),
      {
        title: 'Rewind files to a turn',
        placeHolder: 'Files go back to how they were when you sent this message',
      }
    ));
  if (!picked) {
    return;
  }

  const preview = await sessionManager.rewind(picked.uuid, true);
  const summary = describePreview(preview);
  if (!preview.canRewind || (preview.filesChanged ?? []).length === 0) {
    void vscode.window.showInformationMessage(forNotification(summary));
    return;
  }

  const go = await vscode.window.showWarningMessage(
    summary,
    { modal: true, detail: (preview.filesChanged ?? []).map(withoutBidiControls).join('\n') },
    'Rewind'
  );
  if (go !== 'Rewind') {
    return;
  }

  const outcome = await sessionManager.rewind(picked.uuid, false);
  void vscode.window.showInformationMessage(forNotification(describeResult(outcome)));
}
