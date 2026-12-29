/**
 * Which stored user rows are plumbing rather than something a person said.
 *
 * Nothing here imports `vscode` or the SDK.
 *
 * ## Why this is a module and not three `startsWith` calls
 *
 * A transcript's user rows are not all turns. Three of them are wrappers: two
 * the CLI writes in the user's voice, and one this extension sends itself when
 * a `run_in_terminal` command ends after its tool call already answered. Two
 * different places have to agree about them and they are on opposite sides of
 * the panel boundary - `reducer/fold/user.ts` decides whether to draw a bubble
 * and count a turn, `rewind.ts` decides whether to offer a point to go back
 * to - so the list was written twice and immediately disagreed.
 *
 * **Measured 2026-09-04 against a real transcript on this machine**, not
 * reasoned: `rewindTargets` over one stored session returned 20 targets, and
 * **9 of them were `<task-notification>` rows**, labelled in the picker as
 * `<task-notification> <task-id>… <tool-use-id>…`. They are
 * `type: 'user'`, carry a uuid, are not synthetic and have no
 * `parent_tool_use_id`, so every guard `rewindTargets` had let them through.
 *
 * That costs two things, and the second is the expensive one. The picker
 * offers plumbing as a turn, and calls the newest one "the last thing you
 * asked". And `targetForTurn` falls back to POSITION when the same text was
 * sent twice - so nine extra rows in this list against a transcript the panel
 * numbers without them means rewinding to the second identical prompt
 * restores a different turn's files.
 *
 * The list had just been extended by one and still missed the third, in a
 * comment that opened "Two wrappers, and neither is a turn the user took".
 * That is CLAUDE.md's "an enumeration is a number" defect, in the file its own
 * example is about. Hence one list, one predicate, and
 * `test/plumbingTurns.test.ts` walking every wrapper the fold folds.
 */

import { TERMINAL_LATE_END_TAG } from './terminalNames';

/**
 * The CLI's tag around a background task's end, as a reopened session replays
 * it. Exported with its predicate so the fold decides "is this one" by the
 * same prefix this list does, and only pulls the body out with a pattern of
 * its own - the shape `isTerminalLateEnd` already has. The two used to be
 * spelled separately, the fold anchored at both ends, and a notification
 * with a reminder after it was a turn to one and not to the other.
 */
export const TASK_NOTIFICATION_TAG = 'task-notification';

export function isTaskNotification(text: string): boolean {
  return text.trimStart().startsWith(`<${TASK_NOTIFICATION_TAG}>`);
}

/**
 * The CLI's own line for a Stop. Not one of the wrappers below: it ends a turn
 * rather than standing for one, and only its two readers ask (`planTool.ts`
 * and the user fold).
 */
export function isStopLine(text: string): boolean {
  return text.startsWith('[Request interrupted by user');
}

/**
 * The wrappers, spelled once.
 *
 * Prefixes rather than full patterns, and matched against a trimmed body: the
 * fold needs the closing tag because it extracts what is inside, and this only
 * needs to know what the row IS. The looser test is the safe direction here -
 * drawing our plumbing as a bubble, or offering it as a rewind point, is worse
 * than folding away a malformed row that opened with one of these tags.
 *
 * `<local-command-` covers both `stdout` and `stderr` in one entry, which is
 * how `rewind.ts` already spelled it.
 */
const PLUMBING_PREFIXES = [
  '<local-command-',
  `<${TASK_NOTIFICATION_TAG}>`,
  `<${TERMINAL_LATE_END_TAG}>`,
] as const;

/** Every prefix, for the guard test to walk rather than re-list. */
export const PLUMBING_TURN_PREFIXES: readonly string[] = PLUMBING_PREFIXES;

/**
 * Is this user row one the conversation should not count as a turn?
 *
 * Takes the row's text already extracted - `rewind.ts` flattens whitespace
 * before it gets here, the fold trims - so leading space is tolerated and
 * nothing else about the body is assumed.
 */
export function isPlumbingTurn(text: string): boolean {
  const start = text.trimStart();
  return PLUMBING_PREFIXES.some((prefix) => start.startsWith(prefix));
}
