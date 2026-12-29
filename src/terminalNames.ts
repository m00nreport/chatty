/**
 * What the terminal tools are called, with no SDK import in the way.
 *
 * Same reason as `planNames.ts`: the names appear in the appended prompt and
 * in the allow list, and `terminalTool.ts` pulls in the agent SDK, which has
 * no business being imported by anything that only needs a string.
 *
 * A SEPARATE server from the plan tools' `companion`, deliberately. That one
 * is built only when `settings.planning` is on, so hanging these off it would
 * make turning the plan off also turn the terminals off - two switches wired
 * to one, and nothing anywhere saying so.
 */
export const TERMINAL_SERVER = 'terminals';

/** What is running, where, and what cannot be seen. */
export const TERMINALS_TOOL = 'list_terminals';

/** The tail of one terminal's most recent command. */
export const TERMINAL_OUTPUT_TOOL = 'read_terminal';

/**
 * The one that writes, and the only reason this file needs a third name.
 *
 * Kept in the same server as the two above rather than given one of its own,
 * decided by the owner on 2026-08-31. The argument for splitting was that
 * seeing and running are different powers on one switch; the argument against
 * it, which won, is that the model can already run any command through its own
 * shell tool under the same permission card, so a second switch would guard
 * nothing that is not already guarded. What running here changes is that the
 * command stops being invisible - and the switch's own text now says both
 * halves, which is what makes one switch honest.
 */
export const TERMINAL_RUN_TOOL = 'run_in_terminal';

/**
 * The tag wrapping the message sent when a run ends after `run_in_terminal`
 * has already answered "still running".
 *
 * Here rather than beside the sentence in `terminalRun.ts` for the reason this
 * file exists at all, arrived at from the other side: the panel has to
 * recognise the tag to draw the message as a note instead of as a bubble the
 * user appears to have typed, and `terminalRun.ts` would drag itself and
 * `terminalReport.ts` into the webview bundle for one string.
 * `test/webviewBundleBoundary.test.ts` is where that shows up.
 *
 * Ours rather than the CLI's `<local-command-stdout>`, which the same fold
 * already turns into a note: borrowing it would put our sentence in the CLI's
 * voice and make the two indistinguishable the next time either changed.
 */
export const TERMINAL_LATE_END_TAG = 'vscode-terminal-finished';

/**
 * Is this user row our plumbing rather than something the person said?
 *
 * One predicate rather than a `startsWith` on one side and an anchored regex
 * on the other, for the reason `peerMessages.ts` gives for `isPeerRow`: the
 * two readers have to agree about what one of these rows IS, and a rule
 * written twice is a rule that drifts. They had already disagreed - the panel
 * required a closing tag and the host did not - so a body with a stray `</`
 * was a raw bubble in the transcript and filtered out of the rewind picker.
 *
 * The panel calls this to decide how to DRAW the row. The host asks a wider
 * question - is this row a turn at all - and `plumbingTurns.ts` answers it for
 * all three wrappers at once, building its entry from the same tag.
 *
 * Deliberately the loose half of the two: an opening tag is enough. A message
 * that merely MENTIONS the tag is still safe, because the tag is checked at
 * the start of a trimmed body rather than anywhere in it, and the cost of the
 * two errors is not symmetric - drawing our plumbing as a user bubble, or
 * offering it as a point to rewind to, is worse than folding away a message
 * that somehow began with our tag and did not close it.
 */
export function isTerminalLateEnd(text: string): boolean {
  return text.trimStart().startsWith(`<${TERMINAL_LATE_END_TAG}>`);
}

export const TERMINALS_TOOL_PERMISSION = `mcp__${TERMINAL_SERVER}__${TERMINALS_TOOL}`;
export const TERMINAL_OUTPUT_TOOL_PERMISSION = `mcp__${TERMINAL_SERVER}__${TERMINAL_OUTPUT_TOOL}`;
export const TERMINAL_RUN_TOOL_PERMISSION = `mcp__${TERMINAL_SERVER}__${TERMINAL_RUN_TOOL}`;
