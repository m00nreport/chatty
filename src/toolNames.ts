/**
 * What both halves of the panel have to agree about a tool: which ones are
 * special, and what one is called on screen.
 *
 * Each of the sets below was written out twice - once in `src/` and once in
 * `webview-ui/src/` - because the host and the panel each need to know which
 * calls are worth treating specially, and neither could import the other's
 * copy. Two sets that must agree and are declared apart is the shape that
 * drifts: the panel would start drawing a tool the host had stopped counting,
 * and nothing would say so. `friendlyToolName` at the bottom is here for the
 * same reason arrived at from the other end - it was never duplicated, it
 * moved, once the permission card the HOST builds needed the same answer the
 * panel's tool rows give.
 *
 * It sits in `src/` rather than beside the panel for the same reason
 * `liveTokens.ts` does: the webview may import from here, and the host cannot
 * import from the webview. Nothing in this file may reach `vscode` or a node
 * builtin - `test/webviewBundleBoundary.test.ts` walks the graph and fails if
 * it does.
 *
 * The names in the SETS are the CLI's own spellings and are not ours to
 * choose. A name that turns out to be wrong is a tool silently treated as an
 * ordinary call, which is why each set is small and each entry was observed
 * rather than guessed. What `friendlyToolName` returns is the opposite: it is
 * entirely ours, and nothing outside this repository reads it.
 */

import { PLAN_SERVER } from './planNames';

/**
 * Calls that change a file, and so become a row in the changed-files list
 * rather than a line in the tool log.
 *
 * `MultiEdit` is here although the CLI in use does not emit it: it is an older
 * spelling, it costs nothing to recognise, and a session resumed from a
 * transcript that used it should still draw its edits.
 */
export const EDIT_TOOL_NAMES: ReadonlySet<string> = new Set([
  'Edit',
  'Write',
  'MultiEdit',
  'NotebookEdit',
]);

/**
 * The call that sends a message to another Claude session.
 *
 * Drawn as a card rather than a tool row because the row said who but never
 * what: `SendMessage my-project-fd [abc123]` and no sign of the
 * sentence being sent. Observed rather than guessed - it is the name the CLI
 * puts on the wire, and `scripts/probe-peer-message.mjs` sent real messages
 * with it.
 */
export const SEND_MESSAGE_TOOL = 'SendMessage';

/**
 * Calls that start a subagent, which gets a box of its own with its own
 * lifecycle rather than a row in the parent's tool log.
 *
 * Two spellings for one thing: the SDK's type is `Task` and the CLI has been
 * seen to report `Agent`. Recognising only one leaves a subagent drawn as a
 * plain tool call that never finishes.
 */
export const AGENT_TOOL_NAMES: ReadonlySet<string> = new Set(['Agent', 'Task']);

/**
 * What a tool call is called on screen.
 *
 * An MCP tool arrives as `mcp__server__tool_name`, which is an address rather
 * than a name - nobody reads "mcp__companion__set_plan" and thinks "plan". The
 * panel's own tool is named plainly; anything else keeps its server, because
 * with several connected the server is the useful half.
 *
 * Moved here from the panel on 2026-08-31, when the permission card started
 * needing it too. `run_in_terminal` is the first in-process tool that draws a
 * card - the plan tools are pre-approved and never do - and the card was
 * showing the raw address in two places at once, which is our plumbing in text
 * a user reads.
 */
export function friendlyToolName(name: string): string {
  const parts = name.match(/^mcp__(.+?)__(.+)$/);
  if (!parts) {
    return name;
  }
  const [, server, tool] = parts;
  const readable = tool.replace(/_/g, ' ');
  return server === PLAN_SERVER
    ? readable.charAt(0).toUpperCase() + readable.slice(1)
    : `${server}: ${readable}`;
}
