import { createContext, useContext } from 'react';
import type { McpAction, McpReading, McpServerRow } from '../../../src/types';
import { mcpCounts, mcpDetail, mcpRowActions, mcpSourceLabel } from '../session/mcpCard';

/** The tab's one MCP reading, the rows mid-press, and what the buttons do. */
export const McpContext = createContext<{
  reading: McpReading | undefined;
  working: readonly string[];
  pressError: string | undefined;
  act: (name: string, action: McpAction) => void;
}>({ reading: undefined, working: [], pressError: undefined, act: () => {} });

const DOT: Record<string, string> = {
  connected: 'done',
  pending: 'running',
  failed: 'error',
  'needs-auth': 'attention',
  disabled: 'stopped',
};

const BUTTON: Record<McpAction, { label: string; tooltip: string }> = {
  reconnect: { label: 'Reconnect', tooltip: 'Restart this server' },
  off: {
    label: 'Turn off',
    // Measured, not assumed: the CLI writes it to the folder's settings, and
    // the next session starts with it off - the same as /mcp disable.
    tooltip: 'Turn off for this folder until you turn it back on',
  },
  on: { label: 'Turn on', tooltip: 'Turn back on for this folder' },
};

function McpRow({ server, working }: { server: McpServerRow; working: boolean }) {
  const { act } = useContext(McpContext);
  const source = mcpSourceLabel(server.source);
  const line = (
    <>
      <span className={`dot ${DOT[server.status] ?? ''}`} aria-hidden="true" />
      <span className="mcp-name">{server.name}</span>
      {source && <span className="mcp-source">{source}</span>}
      {/* A narrow panel cuts an error short, so the whole of it is a hover away. */}
      <span
        className={`mcp-detail${server.status === 'failed' ? ' is-failed' : ''}`}
        data-tooltip={server.error}
      >
        {working ? 'working…' : mcpDetail(server)}
      </span>
      {/* Gone rather than disabled while a press is being answered: the row
          says "working…" in their place, and a disabled button cannot show
          its own hint. */}
      <span className="mcp-actions">
        {(working ? [] : mcpRowActions(server)).map((action) => (
          <button
            key={action}
            type="button"
            className="mcp-action"
            data-tooltip={BUTTON[action].tooltip}
            onClick={(event) => {
              // Inside a summary, so a press would also open the fold.
              event.preventDefault();
              act(server.name, action);
            }}
          >
            {BUTTON[action].label}
          </button>
        ))}
      </span>
    </>
  );
  if (server.tools.length === 0) {
    return (
      <li className="mcp-row">
        <div className="mcp-line">
          <span className="caret is-blank" aria-hidden="true" />
          {line}
        </div>
      </li>
    );
  }
  return (
    <li className="mcp-row">
      <details className="fold">
        <summary className="mcp-line">
          <span className="caret" aria-hidden="true" />
          {line}
        </summary>
        <ul className="mcp-tools">
          {server.tools.map((tool) => (
            <li key={tool.name} data-tooltip={tool.description}>
              {tool.name}
            </li>
          ))}
        </ul>
      </details>
    </li>
  );
}

/**
 * The `/mcp` card: every MCP server the session knows, what state it is in,
 * and the two things the terminal's own `/mcp` lets you do about one.
 *
 * A live view rather than a record - the host reads the servers again while
 * any is still connecting, and after every button press.
 */
export function McpCard() {
  const { reading, working, pressError } = useContext(McpContext);
  const servers = reading?.servers;
  return (
    <div className="mcp-card">
      <div className="mcp-head">
        <span className="mcp-title">MCP servers</span>
        {servers && servers.length > 0 && <span className="mcp-counts">{mcpCounts(servers)}</span>}
      </div>
      {reading?.error && <div className="mcp-error">{reading.error}</div>}
      {pressError && <div className="mcp-error">{pressError}</div>}
      {!reading && <div className="mcp-empty">Reading…</div>}
      {servers && servers.length === 0 && (
        <div className="mcp-empty">No MCP servers are set up for this folder.</div>
      )}
      {servers && servers.length > 0 && (
        <ul className="mcp-list">
          {servers.map((server) => (
            <McpRow key={server.name} server={server} working={working.includes(server.name)} />
          ))}
        </ul>
      )}
    </div>
  );
}
