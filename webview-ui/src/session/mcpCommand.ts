/**
 * Whether a send is the bare `/mcp`, which the panel answers itself with a
 * card of the session's MCP servers.
 *
 * Only the bare command. The CLI headless answers it with one line of counts
 * and "use /mcp in the terminal for details"; with arguments
 * (`/mcp enable <name>`) it does the work, and that stays the CLI's.
 */
export function isMcpCommand(text: string): boolean {
  return text.trim() === '/mcp';
}
