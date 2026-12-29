/**
 * Is this stream frame the CLI saying its sign-in no longer works?
 *
 * Its own file, apart from `claudeAuth.ts`, because both halves ask it: the
 * host raises the Sign in button on it, and the panel takes the row back out
 * of the transcript once the sign-in is proved working. `claudeAuth.ts`
 * spawns a process and cannot be bundled into the webview.
 *
 * The case that matters most does not arrive as a failure. An expired login
 * whose refresh token is also dead is answered as an ordinary assistant message tagged `authentication_failed`,
 * and the turn then ends normally, so nothing reaches `isSignedOut` in
 * `claudeAuth.ts`. And that would not help if it did: `claude auth status`
 * is taken to say `loggedIn` for an expired token too (not measured). The tag
 * is the CLI's own verdict.
 *
 * Main thread only: a subagent that fails this way hands the failure back to
 * the main thread, whose own next request fails the same way and ends the
 * turn. Offering on the subagent's frame would clear `busy` while the main
 * thread is still running.
 *
 * A replayed session carries the tag only because `errorTags.ts` puts it back:
 * `getSessionMessages` strips it.
 */
export function isAuthFailure(message: {
  type?: unknown;
  parent_tool_use_id?: unknown;
  error?: unknown;
}): boolean {
  return (
    message.type === 'assistant' &&
    message.parent_tool_use_id === null &&
    message.error === 'authentication_failed'
  );
}
