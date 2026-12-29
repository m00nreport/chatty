import { describe, it, expect, vi } from 'vitest';
import type { Query } from '@anthropic-ai/claude-agent-sdk';
import {
  contextCategories,
  readContextUsage,
  readUsage,
} from '../src/sessionManager/queryControls';

/**
 * The rows in the shape 2.1.280 answers with (`detail: 'full'`), the `used`
 * ones summing to the `totalTokens` beside them, 61,528.
 */
const ROWS = [
  { name: 'System tools', tokens: 8139, kind: 'used' },
  { name: 'MCP tools (deferred)', tokens: 96797, isDeferred: true, kind: 'deferred' },
  { name: 'System tools (deferred)', tokens: 13245, isDeferred: true, kind: 'deferred' },
  { name: 'Custom agents', tokens: 332, kind: 'used' },
  { name: 'Memory files', tokens: 35432, kind: 'used' },
  { name: 'Skills', tokens: 6719, kind: 'used' },
  { name: 'Messages', tokens: 10906, kind: 'used' },
  { name: 'Autocompact buffer', tokens: 33000, kind: 'buffer' },
  { name: 'Free space', tokens: 905472, kind: 'free' },
];

describe('the rows of the context tooltip', () => {
  it('lists only what takes room, by the CLI’s own kind', () => {
    const rows = contextCategories(ROWS);
    expect(rows.map((row) => row.name)).toEqual([
      'Memory files',
      'Messages',
      'System tools',
      'Skills',
      'Custom agents',
    ]);
    expect(rows.reduce((sum, row) => sum + row.tokens, 0)).toBe(61528);
  });

  it('falls back to the old rule for a CLI that sends no kind', () => {
    const old = ROWS.map(({ kind: _kind, ...row }) => row);
    expect(contextCategories(old).map((row) => row.name)).toContain('Autocompact buffer');
    expect(contextCategories(old).map((row) => row.name)).not.toContain('Free space');
    expect(contextCategories(undefined)).toEqual([]);
  });
});

describe('what the live tick asks the CLI for', () => {
  it('asks for the cheap context reading when told to', async () => {
    const getContextUsage = vi.fn().mockResolvedValue({
      totalTokens: 1,
      rawMaxTokens: 2,
      percentage: 50,
      categories: [],
    });
    await readContextUsage({ getContextUsage } as unknown as Query, 'summary');
    expect(getContextUsage).toHaveBeenCalledWith({ detail: 'summary' });
    await readContextUsage({ getContextUsage } as unknown as Query);
    expect(getContextUsage).toHaveBeenLastCalledWith({ detail: 'full' });
  });

  it('passes on who set the window, and only in words it knows', async () => {
    // `autocompactSource` is sent by Claude Code and undeclared in the SDK's
    // typings; a value off the list is another process's string, dropped.
    const reading = (autocompactSource: unknown) =>
      readContextUsage({
        getContextUsage: async () => ({ totalTokens: 1, rawMaxTokens: 400_000, percentage: 0, categories: [], autocompactSource }),
      } as unknown as Query);
    expect((await reading('experiment'))?.source).toBe('experiment');
    expect((await reading('settings'))?.source).toBe('settings');
    expect(await reading('<b>made up</b>')).not.toHaveProperty('source');
    expect(await reading(undefined)).not.toHaveProperty('source');
  });

  it('names no source for a window the CLI raised to fit what loads', async () => {
    const raised = await readContextUsage({
      getContextUsage: async () => ({
        totalTokens: 1, rawMaxTokens: 260_000, percentage: 0, categories: [],
        autocompactSource: 'settings', loadRaise: { fromWindow: 200_000, toWindow: 260_000 },
      }),
    } as unknown as Query);
    expect(raised).not.toHaveProperty('source');
    expect(raised?.max).toBe(260_000);
  });

  it('never asks for the seven-day transcript scan nothing here reads', async () => {
    const usage = vi.fn().mockResolvedValue({ rate_limits_available: false, session: {} });
    await readUsage({ usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: usage } as unknown as Query);
    expect(usage).toHaveBeenCalledWith({ skipBehaviors: true });
  });
});
