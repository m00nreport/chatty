/**
 * The shape an in-process tool hands back, in one place.
 *
 * `{ content: [{ type: 'text', text }] }` is the SDK's tool-result shape, not
 * ours, and it was written out twice - byte for byte in `planTool.ts` and
 * `terminalTool.ts`. That is a duplicate with teeth here rather than a tidiness
 * complaint: `package.json` pins `@anthropic-ai/claude-agent-sdk` to an EXACT
 * version precisely because breaking changes there do not bump the package
 * major (CLAUDE.md, "Where things are"). So a version bump means walking the
 * shapes the SDK dictates and re-reading them - and a shape that exists in two
 * copies is one where the walk fixes the copy it found and leaves the other.
 *
 * Its own file, with no SDK import in it, for the reason `planNames.ts` and
 * `terminalNames.ts` are their own files: putting it in either tool module
 * would make the other import a module that pulls in the agent SDK to get a
 * three-line object literal. The type is structural - the SDK never sees this
 * function, only what it returns - so nothing is lost by not importing it.
 */
export function said(text: string) {
  return { content: [{ type: 'text' as const, text }] };
}

/**
 * The same, for a call that did not do what it was asked.
 *
 * `isError` reaches the transcript as the `tool_result`'s `is_error: true` -
 * measured 2026-10-14 by `scripts/probe-mcp-is-error.mjs`, where the one call
 * returning it carried the flag and the three beside it carried none. That is
 * what lets the panel tell a failed call from a successful one without
 * matching the words in it: `settle()` turns the flag into an `error` status.
 */
export function failed(text: string) {
  return { ...said(text), isError: true };
}
