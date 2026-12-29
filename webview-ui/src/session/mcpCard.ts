import type { McpAction, McpServerRow } from '../../../src/types';

/**
 * The words on the `/mcp` card, kept apart from the component so they can be
 * read and tested without a browser.
 */

/** The heading's counts, in the order a reader acts on them. None-of left out. */
export function mcpCounts(servers: McpServerRow[]): string {
  const count = (status: string) => servers.filter((server) => server.status === status).length;
  return [
    [count('connected'), 'connected'],
    [count('pending'), 'connecting'],
    [count('failed'), 'failed'],
    [count('needs-auth'), 'need sign-in'],
    [count('disabled'), 'off'],
  ]
    .filter(([n]) => (n as number) > 0)
    .map(([n, word]) => `${n} ${word}`)
    .join(' · ');
}

const SOURCE_LABELS: Record<string, string> = {
  claudeai: 'claude.ai',
  sdk: 'Chatty',
  dynamic: 'this session',
};

/** Where the server is set up: the CLI's word, except where it is not the reader's. */
export function mcpSourceLabel(source: string | undefined): string {
  return source ? (SOURCE_LABELS[source] ?? source) : '';
}

/** The one thing worth saying about a server, beside its name. */
export function mcpDetail(server: McpServerRow): string {
  switch (server.status) {
    case 'connected':
      return `${server.tools.length} ${server.tools.length === 1 ? 'tool' : 'tools'}`;
    case 'pending':
      return 'connecting…';
    case 'failed':
      return server.error || 'failed';
    case 'needs-auth':
      return 'needs sign-in';
    case 'disabled':
      return 'off';
    default:
      return server.status;
  }
}

/**
 * The buttons a row offers. None on a server this panel registered (`sdk`):
 * those carry the plan, the terminals and the file previews, which have their
 * own switches, and turning one off here would take a feature away with
 * nothing saying which.
 */
export function mcpRowActions(server: McpServerRow): McpAction[] {
  if (server.source === 'sdk') {
    return [];
  }
  switch (server.status) {
    case 'connected':
    case 'failed':
      return ['reconnect', 'off'];
    case 'disabled':
      return ['on'];
    default:
      return ['off'];
  }
}
