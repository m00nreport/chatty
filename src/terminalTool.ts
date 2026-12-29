/**
 * The three tools for VS Code's terminals: two that ask about them, one that
 * runs a command in one of ours.
 *
 * Tools rather than a preamble, for the reason `planTool.ts` is one: a log
 * pasted into every turn is paid for on every turn, and most turns do not
 * need it. The standing fact that DOES belong in the prompt is much smaller -
 * "there are terminals, ask before starting a service" - and that lives in
 * `TERMINAL_PROMPT` below.
 *
 * The registry itself is `terminalWatch.ts` and the wording is
 * `terminalReport.ts`; this file is only the SDK shape around them, and holds
 * one piece of logic of its own - the `lines` clamp in the read handler, which
 * `test/terminalTool.test.ts` covers by standing in for the SDK's factories
 * and calling the handler the way the model would.
 */

import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { DEFAULT_TAIL_LINES } from './terminalOutput';
import { describeOutput, describeTerminals } from './terminalReport';
import { describeRun } from './terminalRun';
import type { Terminals } from './terminalRun';
import {
  TERMINAL_OUTPUT_TOOL,
  TERMINAL_OUTPUT_TOOL_PERMISSION,
  TERMINAL_RUN_TOOL,
  TERMINAL_RUN_TOOL_PERMISSION,
  TERMINAL_SERVER,
  TERMINALS_TOOL,
  TERMINALS_TOOL_PERMISSION,
} from './terminalNames';
import { said } from './toolResult';

const LIST_DESCRIPTION = [
  "What is running in the user's own terminals in this editor window, where, and",
  'for how long - plus the exit code of anything that has finished.',
  '',
  'ONLY the terminals inside this editor. A console window the user opened',
  'outside it cannot be seen, so an empty answer here is not proof that a port',
  'is free - it is proof that nothing is running in the editor.',
  '',
  'Call it BEFORE starting any long-running service: a dev server, a watcher, a',
  'database, anything that binds a port. The user very often already has one up',
  'in a terminal beside this panel, and starting a second is the failure this',
  'tool exists to prevent.',
  '',
  'These are commands the USER ran. Commands you run yourself are not here and',
  'do not need to be - you already have their output.',
  '',
  'Some terminals may be reported as unreadable. That is not the same as idle:',
  'it means they were open before this window started, so nothing can be seen of',
  'them. Treat those as possibly running something and ask.',
].join('\n');

const READ_DESCRIPTION = [
  'The recent output of one terminal, by the id `list_terminals` gave it.',
  '',
  'Use it to read a dev server log, a stack trace, or a failing build the user',
  'ran themselves, instead of asking them to copy it across. It also reads back',
  `a command you started yourself with ${TERMINAL_RUN_TOOL}.`,
  '',
  'The answer says whether the command is still running or has finished, and',
  'with what exit code - so this is how you check on one, not the output tail.',
  'Never conclude a command passed from what its last line looks like.',
  '',
  'Escape sequences, colours and progress-bar redraws are already resolved, so',
  'what comes back is what the user sees on screen.',
].join('\n');

const RUN_DESCRIPTION = [
  'Run a command in a VS Code terminal, where the user can watch it happen.',
  '',
  'A terminal of your own inside the VS Code window - never one of theirs, and',
  'never a terminal application outside the editor. It appears in the editor',
  "panel, its output is on screen as it arrives, and the user's own terminals",
  'are left alone.',
  '',
  'This is NOT the tool for ordinary work. Your own shell tool is faster, has no',
  'permission card and does not clutter the screen, so use it for everything',
  'that is a means to an end: a grep, a git command, reading a file, a one-line',
  'check. A command whose output only YOU need does not belong here.',
  '',
  'Use this one when the point is that the user watches it, or when they ask for',
  'it in those words. That is a short list in practice:',
  '- a test suite or a long build, so they can see it progress rather than wait',
  '  at a blank screen;',
  '- a dev server, a watcher, or anything else that keeps running and whose log',
  '  they will want in front of them;',
  '- anything they asked to see: "run it in the terminal", "show me".',
  '',
  'It waits a short while and then answers either with the exit code, or that',
  'the command is still going. Still going is a normal answer, not a failure -',
  'the answer says what to do next, and it differs by who you are: the session',
  'that owns this panel is told when the command ends, and a subagent is not,',
  'because there is no way to reach one. A subagent follows the rest with',
  '`read_terminal` on the id it was given, which says whether the command has',
  'finished and with what exit code. Do not start the command a second time.',
].join('\n');

/**
 * Added to Claude Code's own prompt when terminals are being watched.
 *
 * Deliberately short and about one habit only. A tool description is read
 * where the tool is defined; this is read where the work is decided, and the
 * decision that matters is the one made before typing `npm run dev`.
 */
export const TERMINAL_PROMPT = [
  `The user's own VS Code terminals are visible to you: ${TERMINALS_TOOL_PERMISSION}`,
  `lists what is running in them and ${TERMINAL_OUTPUT_TOOL_PERMISSION} reads one.`,
  'Check before starting any service that binds a port - the user usually has one',
  'running already - and read a terminal rather than asking them to paste its log.',
  `${TERMINAL_RUN_TOOL_PERMISSION} runs a command in a VS Code terminal of your own,`,
  'so the user can watch it: use it for a test run, a long build or a service they',
  'will want to see, and keep everything else in your own shell tool.',
].join(' ');

/**
 * Takes the whole `TerminalSource`, rather than its two members separately.
 *
 * The two-argument form made the one real call site destructure an interface it
 * was already holding into a pair of closures that rebuilt the same interface -
 * `() => terminals.reports()` next to `(id, lines) => terminals.outputOf(id,
 * lines)`. Nothing was gained by the split: the source is defined in
 * `terminalReport.ts` with no `vscode` and no SDK in it precisely so that a
 * unit test can pass an object literal here, which is what
 * `test/terminalTool.test.ts` does.
 */
export function createTerminalServer(terminals: Terminals) {
  return createSdkMcpServer({
    name: TERMINAL_SERVER,
    version: '1.0.0',
    tools: [
      tool(
        TERMINALS_TOOL,
        LIST_DESCRIPTION,
        {},
        async () => said(describeTerminals(terminals.reports(), Date.now())),
        // Loaded up front rather than left to tool search. The call has to
        // happen BEFORE the model decides to start a server, and a tool it
        // would have to go looking for is one it looks for afterwards.
        { alwaysLoad: true }
      ),
      tool(
        TERMINAL_OUTPUT_TOOL,
        READ_DESCRIPTION,
        {
          id: z
            .number()
            .describe('The terminal id, as `list_terminals` reported it in square brackets.'),
          lines: z
            .number()
            .optional()
            .describe(`How many of the most recent lines to return. Defaults to ${DEFAULT_TAIL_LINES}.`),
        },
        async (args) => {
          const id = args.id as number;
          // Anything that cannot BE a count of lines falls back to the default
          // instead of reaching `tail`. The schema is a bare optional number,
          // so `typeof args.lines === 'number'` was also true of 0 and of
          // negatives, and the default was skipped for exactly the values that
          // need it most. `tail` does `lines.slice(Math.max(0, lines.length -
          // count))`: at 0 that slices past the last row, and a negative pushes
          // the offset further past it still. Run against the real function on
          // 2026-08-29 over a three-row buffer - 80 gave all three rows, 0 and
          // -5 both gave ''.
          //
          // An empty tail is not a harmless empty tail here. `describeOutput`
          // is then handed a truthy `TerminalOutput` whose text is '', takes
          // the found branch, and answers "(no output yet)" over a terminal
          // that is full of output. That is a claim of ABSENCE that was never
          // established - the one thing the header of `terminalReport.ts` says
          // no line in this feature may do - and it is indistinguishable from
          // the honest case of a command that has genuinely printed nothing.
          //
          // 0 is the value to expect rather than a freak one, because a model
          // reading "how many lines" reaches for 0 to mean "no limit". It gets
          // the default rather than a clamp to one row: one row is about as
          // useless as none, and the default is what the field's own
          // description already promises for a `lines` that says nothing.
          // Infinity is left through, since it really does mean everything and
          // the ring behind it is 500 rows deep.
          const asked = args.lines;
          const lines = typeof asked === 'number' && asked >= 1 ? Math.floor(asked) : DEFAULT_TAIL_LINES;
          // The report list is built ONLY when the read missed. `describeOutput`
          // reads its third argument in the `!found` branch alone - to name the
          // ids that do exist, or to say the terminal is one we were never able
          // to see into - and the found branch is the normal one. Passing
          // `reports()` eagerly did all of that work on every successful read
          // and dropped it: `TerminalWatch.reports()` calls `mayCollect()`,
          // walks every tracked terminal, allocates an object per terminal and
          // one per remembered command, and reads
          // `shellIntegration?.cwd?.fsPath` on each - all of it to build a list
          // that the found branch never looks at.
          //
          // `[]` rather than a thunk because `describeOutput` lives in
          // `terminalReport.ts`, which is deliberately plain data-in,
          // string-out; a lazy parameter there would put this file's
          // performance concern into the module whose whole job is the
          // wording. On the found branch the list is never looked at, so the
          // empty array is not a claim that no terminals are open - nothing
          // reads it to make one.
          const found = terminals.outputOf(id, lines);
          return said(describeOutput(found, id, found ? [] : terminals.reports(), Date.now()));
        },
        { alwaysLoad: true }
      ),
      tool(
        TERMINAL_RUN_TOOL,
        RUN_DESCRIPTION,
        {
          command: z
            .string()
            .describe(
              'The command line to run, exactly as it would be typed into a terminal. It runs ' +
                "in the user's default shell, in the workspace folder."
            ),
        },
        async (args) => said(describeRun(await terminals.run(String(args.command)))),
        // Loaded up front like its two neighbours, and for a reason of its own:
        // a tool the model has to go looking for is one it finds after it has
        // already decided how to run the tests.
        { alwaysLoad: true }
      ),
    ],
  });
}
