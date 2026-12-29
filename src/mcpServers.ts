import type { McpServerStatus } from '@anthropic-ai/claude-agent-sdk';
import type { McpServerRow } from './types';

/**
 * The CLI's MCP servers as the `/mcp` card draws them.
 *
 * `/mcp` typed into the CLI headless answers with one line of counts and
 * "use /mcp in the terminal for details" - the full list is a terminal
 * screen. The same facts come from `mcpServerStatus()`, which is what the
 * card is drawn from.
 *
 * The `config` is left behind on purpose: an http server's carries its
 * headers and a stdio server's its env, and the card has no use for either.
 *
 * `own` names the panel's in-process servers. A CLI that predates `source`
 * reports them only as `scope: dynamic`, which plugins share, so they are
 * marked `sdk` by name there - the card keeps its buttons off `sdk` rows.
 * When the CLI does say where a server is from, it is believed.
 */
export function mcpRows(
  statuses: McpServerStatus[],
  own: ReadonlySet<string> = new Set()
): McpServerRow[] {
  return statuses.map((status) => {
    const source = status.source ?? (own.has(status.name) ? 'sdk' : status.scope);
    return {
      name: status.name,
      status: status.status,
      ...(source ? { source } : {}),
      ...(status.serverInfo?.version ? { version: status.serverInfo.version } : {}),
      ...(status.error ? { error: status.error } : {}),
      tools: (status.tools ?? []).map((tool) => ({
        name: tool.name,
        ...(tool.description ? { description: tool.description } : {}),
      })),
    };
  });
}

/**
 * Whether the card should ask again soon. Measured 2026-11-20
 * (`scripts/probe-mcp-status.mjs`): project servers sat in `pending` for 3 to
 * 8 seconds after the session started.
 */
export function mcpSettling(rows: McpServerRow[]): boolean {
  return rows.some((row) => row.status === 'pending');
}
