import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { rulesOf } from './cssRules';

const queryMock = vi.fn();

vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  query: (...args: unknown[]) => queryMock(...args),
  startup: vi.fn(),
  createSdkMcpServer: (options: unknown) => ({ type: 'sdk', ...(options as object) }),
  tool: (name: string) => ({ name }),
}));

vi.mock('../src/claudeBinary', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/claudeBinary')>()),
  resolveClaudeExecutable: () => '/fake/claude',
}));

import { SessionManager } from '../src/sessionManager';

function liveQuery(backgroundTasks: (id: string) => Promise<boolean>) {
  return {
    async *[Symbol.asyncIterator]() {
      await new Promise(() => {});
    },
    close: vi.fn(),
    backgroundTasks: vi.fn(backgroundTasks),
  };
}

beforeEach(() => queryMock.mockReset());

/**
 * It comes about three seconds into every command and goes with it, and buttons
 * flickered through the transcript, so it waits for the pointer or the keyboard.
 */
describe('where the button is drawn', () => {
  const css = readFileSync(path.join(__dirname, '..', 'webview-ui', 'src', 'main.css'), 'utf8');
  const hiding = rulesOf(css).filter(({ selectors, body }) => selectors.some((selector) => selector.includes('is-on-hover')) && /clip/.test(body));

  it('is clipped away until the row is pointed at or focused', () => {
    expect(hiding.map(({ selectors }) => selectors)).toEqual([
      [':is(summary, .tool-line):not(:hover, :focus-visible) > .agent-stop.is-on-hover:not(:focus-visible)'],
    ]);
    // `display: none` or `visibility: hidden` would keep Tab from reaching it.
    expect(hiding[0]!.body).toContain('clip-path: inset(50%)');
    expect(hiding[0]!.body).not.toMatch(/display|visibility/);
  });
});

/** The host half of the button: `scripts/probe-background-now.mjs` holds the CLI's. */
describe('moving running work to the background', () => {
  it('names the one call that was pressed, never every task at once', () => {
    // Without an id the SDK moves everything the turn is waiting on.
    const live = liveQuery(async () => true);
    queryMock.mockReturnValue(live);
    const manager = new SessionManager();
    manager.start('hi', '/tmp');

    manager.moveToBackground('toolu_1');
    expect(live.backgroundTasks).toHaveBeenCalledWith('toolu_1');
    manager.moveToBackground('');
    expect(live.backgroundTasks).toHaveBeenCalledTimes(1);
  });

  it('is quiet with no session, and when the CLI refuses', async () => {
    const live = liveQuery(async () => {
      throw new Error('background tasks are disabled');
    });
    queryMock.mockReturnValue(live);
    const manager = new SessionManager();
    expect(() => manager.moveToBackground('toolu_1')).not.toThrow();

    manager.start('hi', '/tmp');
    manager.moveToBackground('toolu_1');
    // An unhandled rejection would fail this run.
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
});
