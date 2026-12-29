import { describe, it, expect, vi, beforeEach } from 'vitest';

const queryMock = vi.fn();
const startupMock = vi.fn();

vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  query: (...args: unknown[]) => queryMock(...args),
  startup: (...args: unknown[]) => startupMock(...args),
  createSdkMcpServer: (options: unknown) => ({ type: 'sdk', ...(options as object) }),
  tool: (name: string) => ({ name }),
}));

vi.mock('../src/claudeBinary', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/claudeBinary')>();
  return { ...actual, resolveClaudeExecutable: () => '/tmp/claude' };
});

import { SessionManager } from '../src/sessionManager';

/**
 * Pushing a permission mode into a session that is already running.
 *
 * The CLI can REFUSE it. Measured by the panel's own uncaught errors, four of
 * them in the extension host: "Cannot set permission mode to bypassPermissions
 * because the session was not launched with --dangerously-skip-permissions."
 * `scripts/probe-bypass.mjs` and `probe-bypass-switch.mjs` had measured that
 * starting in bypass works and that switching AWAY from it works; switching
 * INTO it on a live session is the direction nobody had tried, and it is
 * rejected.
 *
 * Two defects fall out of that, and they are independent:
 *
 * 1. The call was `void query.setPermissionMode(...)`, so a rejection became an
 *    unhandled promise rejection - which is what VS Code was listing. Nothing
 *    caught it and nothing told the user.
 * 2. `this.settings.permissionMode` is assigned BEFORE the push, so a refused
 *    switch left the panel reporting a mode the session is not in. Harmless in
 *    this direction - it claims more freedom than the session has, so the user
 *    merely gets asked anyway - but the same shape in the other direction would
 *    have the panel claiming a restriction that is not in force.
 *
 * And one that is ours rather than the CLI's: a single click that changes both
 * `planFirst` and `permissionMode` - which is every click on the permission
 * picker now that plan mode is one of its rungs - used to run both branches of
 * `applySettings` and push the mode TWICE.
 */
function openQuery() {
  return {
    async *[Symbol.asyncIterator]() {
      await new Promise(() => {});
    },
    close: vi.fn(),
    interrupt: vi.fn(),
    setModel: vi.fn(),
    // Resolved by default, because the real one returns Promise<void> and a
    // bare vi.fn() returns undefined - which would make the mock, not the
    // code, decide whether there is anything to catch.
    setPermissionMode: vi.fn().mockResolvedValue(undefined),
    applyFlagSettings: vi.fn(),
  };
}

/** A live session, plus the query object the manager is pushing into. */
function started(settings?: { permissionMode?: string; planFirst?: boolean }) {
  const query = openQuery();
  queryMock.mockReturnValue(query);
  const manager = new SessionManager();
  if (settings) {
    manager.applySettings(settings as never);
  }
  // A REFUSED SETTING IS NOT A SESSION ERROR, which is why this listens to its
  // own event: the panel's `error` handler calls `turns.stop()`, so routing a
  // refusal through it would mark the turn in flight as finished. The user is
  // told either way; only the side effect differs.
  const errors: Error[] = [];
  manager.on('settingRefused', (error) => errors.push(error));
  manager.start('go', '/tmp');
  query.setPermissionMode.mockClear();
  return { manager, query, errors };
}

beforeEach(() => {
  queryMock.mockReset();
  startupMock.mockReset();
});

describe('pushing a permission mode into a running session', () => {
  it('pushes once for a click that changes both plan mode and the mode under it', async () => {
    // Every click on the permission picker is this shape: choosing any rung
    // other than Plan mode turns plan mode off AND names the mode. Two pushes
    // per click meant two rejections per click when the CLI refused.
    const { manager, query } = started({ planFirst: true });
    manager.applySettings({ planFirst: false, permissionMode: 'bypassPermissions' } as never);
    await Promise.resolve();

    expect(query.setPermissionMode).toHaveBeenCalledTimes(1);
    expect(query.setPermissionMode).toHaveBeenCalledWith('bypassPermissions');
  });

  it('reports the refusal instead of leaving it uncaught', async () => {
    const { manager, query, errors } = started();
    query.setPermissionMode.mockRejectedValue(
      new Error(
        'Cannot set permission mode to bypassPermissions because the session was not launched with --dangerously-skip-permissions'
      )
    );

    manager.applySettings({ permissionMode: 'bypassPermissions' } as never);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(errors).toHaveLength(1);
    // Worded for someone reading a panel, not for someone reading the CLI's
    // flags - and it has to say what to do instead, or it is only a complaint.
    expect(errors[0].message).toMatch(/new session/i);
    expect(errors[0].message).not.toMatch(/--dangerously-skip-permissions/);
  });

  it('puts the reported mode back to the one actually in force', async () => {
    // Otherwise the picker sits on "Allow everything" while the session is
    // still asking, and the control looks broken rather than refused.
    const { manager, query } = started();
    query.setPermissionMode.mockRejectedValue(new Error('nope'));

    manager.applySettings({ permissionMode: 'bypassPermissions' } as never);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(manager.getSettings().permissionMode).toBe('acceptEdits');
  });

  it('says so through the settings event, so the panel redraws', async () => {
    const { manager, query } = started();
    query.setPermissionMode.mockRejectedValue(new Error('nope'));
    const settingsEvents: unknown[] = [];
    manager.on('settings', () => settingsEvents.push(manager.getSettings().permissionMode));

    manager.applySettings({ permissionMode: 'bypassPermissions' } as never);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(settingsEvents).toContain('acceptEdits');
  });

  it('restores plan mode too when the refused click was leaving it', async () => {
    // The revert has to put BOTH fields back: the click that was refused set
    // planFirst false and named a mode, and reverting only the mode would
    // leave plan mode off with nothing having replaced it.
    const { manager, query } = started({ planFirst: true });
    query.setPermissionMode.mockRejectedValue(new Error('nope'));

    manager.applySettings({ planFirst: false, permissionMode: 'bypassPermissions' } as never);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(manager.getSettings().planFirst).toBe(true);
  });

  it('leaves the accepted case completely alone', async () => {
    const { manager, query, errors } = started();
    query.setPermissionMode.mockResolvedValue(undefined);

    manager.applySettings({ permissionMode: 'dontAsk' } as never);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(errors).toHaveLength(0);
    expect(manager.getSettings().permissionMode).toBe('dontAsk');
  });
});
