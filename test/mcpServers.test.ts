import { describe, it, expect } from 'vitest';
import { mcpRows, mcpSettling } from '../src/mcpServers';

/**
 * What `/mcp` hands the panel, read off `mcpServerStatus()`.
 *
 * The rows below are the shapes `scripts/probe-mcp-status.mjs` printed on
 * 2026-11-20 against CLI 2.1.330: a user-scope stdio server, a claude.ai
 * connector waiting for sign-in, a project server whose process closed, and
 * an in-process server the host registered (`scope: dynamic`, `source: sdk`).
 */
const status = (row: Record<string, unknown>) => row as never;

describe('mcpRows', () => {
  it('never carries a server config, which can hold headers and env', () => {
    const [row] = mcpRows([
      status({
        name: 'docs',
        status: 'connected',
        scope: 'user',
        source: 'user',
        config: { type: 'http', url: 'https://example.test/mcp', headers: { Authorization: 'Bearer secret' } },
        tools: [],
      }),
    ]);
    expect(JSON.stringify(row)).not.toContain('secret');
    expect(row).not.toHaveProperty('config');
  });

  it('keeps what the card draws: status, where it came from, version, tools', () => {
    const [row] = mcpRows([
      status({
        name: 'playwright',
        status: 'connected',
        scope: 'user',
        source: 'user',
        serverInfo: { name: 'Playwright', version: '1.66.0' },
        tools: [
          { name: 'browser_click', description: 'Click an element', _meta: { ui: {} } },
          { name: 'browser_close' },
        ],
      }),
    ]);
    expect(row).toEqual({
      name: 'playwright',
      status: 'connected',
      source: 'user',
      version: '1.66.0',
      tools: [
        { name: 'browser_click', description: 'Click an element' },
        { name: 'browser_close' },
      ],
    });
  });

  it('keeps the error a failed server reports', () => {
    const [row] = mcpRows([
      status({ name: 'reports', status: 'failed', scope: 'project', source: 'project', error: 'Connection closed' }),
    ]);
    expect(row).toMatchObject({ status: 'failed', error: 'Connection closed', tools: [] });
  });

  it('falls back to the scope on a CLI that predates `source`', () => {
    const [row] = mcpRows([status({ name: 'old', status: 'pending', scope: 'project' })]);
    expect(row.source).toBe('project');
  });

  /**
   * The card keeps its buttons off the panel's own servers by `source: sdk`,
   * and a CLI that predates the field reports them as `scope: dynamic` -
   * which plugins share. Without this, Turn off appeared on the plan server
   * there, and it is saved for the folder. Found by a review of 588e6f9.
   */
  it('marks the panel own servers by name on a CLI that predates `source`', () => {
    const [own, plugin] = mcpRows(
      [
        status({ name: 'companion', status: 'connected', scope: 'dynamic' }),
        status({ name: 'linter', status: 'connected', scope: 'dynamic' }),
      ],
      new Set(['companion'])
    );
    expect(own.source).toBe('sdk');
    expect(plugin.source).toBe('dynamic');
  });

  it('takes the CLI word for it when the CLI says where a server is from', () => {
    const [row] = mcpRows(
      [status({ name: 'companion', status: 'connected', scope: 'user', source: 'user' })],
      new Set(['companion'])
    );
    expect(row.source).toBe('user');
  });
});

describe('mcpSettling', () => {
  /**
   * Measured: the project servers here sat in `pending` for 3 to 8 seconds
   * after the session started, so a card drawn once would say "connecting"
   * long after they had connected or failed.
   */
  it('is true while any server is still connecting', () => {
    expect(
      mcpSettling(
        mcpRows([
          status({ name: 'a', status: 'connected' }),
          status({ name: 'b', status: 'pending' }),
        ])
      )
    ).toBe(true);
  });

  it('is false once every server has settled, whichever way', () => {
    expect(
      mcpSettling(
        mcpRows([
          status({ name: 'a', status: 'connected' }),
          status({ name: 'b', status: 'failed' }),
          status({ name: 'c', status: 'needs-auth' }),
          status({ name: 'd', status: 'disabled' }),
        ])
      )
    ).toBe(false);
  });
});
