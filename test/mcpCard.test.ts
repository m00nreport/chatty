import { describe, it, expect } from 'vitest';
import { buildSessionView, isSessionEmpty } from '../webview-ui/src/session/reducer';
import { isMcpCommand } from '../webview-ui/src/session/mcpCommand';
import type { RawMessage } from '../webview-ui/src/session/types';

/**
 * `/mcp` typed into the panel draws a card in the conversation instead of
 * going to the CLI, whose headless answer is one line of counts pointing at
 * the terminal ("Use /mcp in the terminal for details", reported 2026-11-20
 * with a screenshot).
 */

describe('isMcpCommand', () => {
  it('is the bare command, however it is spaced', () => {
    expect(isMcpCommand('/mcp')).toBe(true);
    expect(isMcpCommand('  /mcp \n')).toBe(true);
  });

  /**
   * Anything with arguments is the CLI's to answer - `/mcp enable <name>` and
   * the rest still work in the terminal's own words.
   */
  it('leaves a command with arguments to the CLI', () => {
    expect(isMcpCommand('/mcp enable docs')).toBe(false);
  });

  it('is not some other command that starts the same way', () => {
    expect(isMcpCommand('/mcpx')).toBe(false);
    expect(isMcpCommand('what is /mcp')).toBe(false);
  });
});

const card: RawMessage = { type: 'companion_mcp', parent_tool_use_id: null };
const said = (text: string): RawMessage =>
  ({ type: 'user', parent_tool_use_id: null, message: { content: text } }) as unknown as RawMessage;

describe('the /mcp card in the conversation', () => {
  it('lands where it was asked for', () => {
    const view = buildSessionView([said('hello'), card]);
    expect(view.main.map((item) => item.kind)).toEqual(['user', 'mcp']);
  });

  /**
   * The card is a live view, not a record: it shows the servers as they are
   * now. Two of them would show the same thing twice, so asking again moves
   * it to where it was asked the second time.
   */
  it('is one card, moved to where it was asked for last', () => {
    const view = buildSessionView([card, said('hello'), card]);
    expect(view.main.map((item) => item.kind)).toEqual(['user', 'mcp']);
  });

  it('starts the conversation, so the opening screen gives way to it', () => {
    expect(isSessionEmpty(buildSessionView([card]))).toBe(false);
  });
});

import { mcpCounts, mcpDetail, mcpRowActions, mcpSourceLabel } from '../webview-ui/src/session/mcpCard';
import type { McpServerRow } from '../src/types';

const row = (status: string, extra: Partial<McpServerRow> = {}): McpServerRow => ({
  name: extra.name ?? `s-${status}`,
  status,
  tools: [],
  ...extra,
});

describe('the card heading', () => {
  it('counts the servers by what the reader can do about them, in the order that matters', () => {
    expect(
      mcpCounts([
        row('connected'),
        row('connected'),
        row('pending'),
        row('failed'),
        row('needs-auth'),
        row('needs-auth'),
        row('disabled'),
      ])
    ).toBe('2 connected · 1 connecting · 1 failed · 2 need sign-in · 1 off');
  });

  it('leaves out what there is none of', () => {
    expect(mcpCounts([row('connected'), row('connected')])).toBe('2 connected');
  });
});

describe('a row', () => {
  it('names where the server is set up in the reader words', () => {
    expect(mcpSourceLabel('claudeai')).toBe('claude.ai');
    expect(mcpSourceLabel('sdk')).toBe('Chatty');
    expect(mcpSourceLabel('project')).toBe('project');
    expect(mcpSourceLabel(undefined)).toBe('');
  });

  it('says the most useful thing about the server in one line', () => {
    expect(mcpDetail(row('connected', { tools: [{ name: 'a' }, { name: 'b' }] }))).toBe('2 tools');
    expect(mcpDetail(row('connected', { tools: [{ name: 'a' }] }))).toBe('1 tool');
    expect(mcpDetail(row('pending'))).toBe('connecting…');
    expect(mcpDetail(row('failed', { error: 'Connection closed' }))).toBe('Connection closed');
    expect(mcpDetail(row('failed'))).toBe('failed');
    expect(mcpDetail(row('needs-auth'))).toBe('needs sign-in');
    expect(mcpDetail(row('disabled'))).toBe('off');
    // A status this panel has not met is shown as the CLI's own word.
    expect(mcpDetail(row('quarantined'))).toBe('quarantined');
  });

  it('offers reconnect and turn off on a server that is up or broken', () => {
    expect(mcpRowActions(row('connected'))).toEqual(['reconnect', 'off']);
    expect(mcpRowActions(row('failed'))).toEqual(['reconnect', 'off']);
  });

  it('offers only turn off while it connects or waits for a sign-in', () => {
    expect(mcpRowActions(row('pending'))).toEqual(['off']);
    expect(mcpRowActions(row('needs-auth'))).toEqual(['off']);
  });

  it('offers turn on for one that is off', () => {
    expect(mcpRowActions(row('disabled'))).toEqual(['on']);
  });

  /**
   * The panel's own servers carry the plan, the terminals and the file
   * previews. Turning one off from here would take a feature away with
   * nothing on screen saying which, and the panel has its own switches.
   */
  it('offers nothing on a server this panel registered', () => {
    expect(mcpRowActions(row('connected', { source: 'sdk' }))).toEqual([]);
  });
});
