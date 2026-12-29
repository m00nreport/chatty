import { describe, it, expect, vi, beforeEach } from 'vitest';

const queryMock = vi.fn();
const startupMock = vi.fn();

vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  query: (...args: unknown[]) => queryMock(...args),
  startup: (...args: unknown[]) => startupMock(...args),
  createSdkMcpServer: (options: unknown) => ({ type: 'sdk', ...(options as object) }),
  tool: (name: string) => ({ name }),
}));

vi.mock('../src/claudeBinary', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/claudeBinary')>()),
  resolveClaudeExecutable: () => '/fake/claude',
}));

import { SessionManager } from '../src/sessionManager';
import { buildOptions, folderPermissions, preapprovedAllowRules } from '../src/sessionManager/sessionOptions';
import type { WindowFolders } from '../src/sessionManager/sessionOptions';
import { defaultSettings } from '../src/sessionManager/settingsStore';

/**
 * The other folders of a window that has several open.
 *
 * What the CLI does with them is measured by `scripts/probe-window-folders.mjs`;
 * this holds what the panel sends.
 */

/** What the default settings register with no terminals behind the window. */
const OURS = ['companion', 'preview'];

function optionsFor(others?: string[], workspaceFile?: string) {
  return buildOptions({
    cwd: '/work/web',
    settings: defaultSettings(),
    resumeId: undefined,
    extensionPath: '/tmp/extension',
    configuredExecutable: undefined,
    canUseTool: async () => ({ behavior: 'allow', updatedInput: {} }) as never,
    planItems: () => [],
    ...(others ? { window: { others, workspaceFile } } : {}),
  });
}

function liveQuery() {
  return {
    async *[Symbol.asyncIterator]() {
      await new Promise(() => {});
    },
    close: vi.fn(),
    applyFlagSettings: vi.fn().mockResolvedValue(undefined),
  };
}

function managerOver(folders: () => string[]) {
  return new SessionManager('', undefined, undefined, undefined, () => ({ others: folders() }));
}

/** The `ask` rules a running session gets, given what the window has open now. */
function askRules(cwd: string, others: string[], startedWith: string[], workspaceFile?: string): string[] {
  const window: WindowFolders = { others, workspaceFile };
  return (folderPermissions(cwd, window, startedWith, OURS) as { ask?: string[] }).ask ?? [];
}

beforeEach(() => {
  queryMock.mockReset();
  startupMock.mockReset();
});

describe('what a session starts with', () => {
  it('works in every folder the window has open', () => {
    expect(optionsFor(['/work/api', '/work/docs']).additionalDirectories).toEqual([
      '/work/api',
      '/work/docs',
    ]);
  });

  it('sends nothing for a window with one folder', () => {
    expect(optionsFor([])).not.toHaveProperty('additionalDirectories');
    expect(optionsFor()).not.toHaveProperty('additionalDirectories');
  });

  it('never opens a whole disk or file server', () => {
    // Reads in these folders draw no card, so a root would be every file on
    // the machine - the same rule the first folder's read scope follows.
    expect(optionsFor(['/', 'd:', '//nas', '/work/api']).additionalDirectories).toEqual([
      '/work/api',
    ]);
    expect(optionsFor(['/'])).not.toHaveProperty('additionalDirectories');
  });

  // A backslash separates folders on Windows only.
  it.runIf(process.platform === 'win32')('never opens a drive written with a backslash', () => {
    expect(optionsFor(['C:\\', '/work/api']).additionalDirectories).toEqual(['/work/api']);
  });

  it('reads the folders at the start, not when the tab opened', () => {
    queryMock.mockReturnValue(liveQuery());
    let folders = ['/work/api'];
    const manager = managerOver(() => folders);
    folders = ['/work/api', '/work/docs'];
    manager.start('hi', '/work/web');

    const [{ options }] = queryMock.mock.calls[0] as [{ options: { additionalDirectories?: string[] } }];
    expect(options.additionalDirectories).toEqual(['/work/api', '/work/docs']);
  });
});

describe('the file that lists the window\'s folders', () => {
  const RULE = 'Edit(//work/web/app.code-workspace)';

  it('is never edited without a card, from the start and after a change', () => {
    // A folder written into it joins the window, and with it the session: an
    // edit there is Claude giving itself another folder.
    const { permissions } = optionsFor([], '/work/web/app.code-workspace').settings as {
      permissions: { ask?: string[] };
    };
    expect(permissions.ask).toEqual([RULE]);
    expect(askRules('/work/web', ['/work/api'], [], '/work/web/app.code-workspace')).toEqual([RULE]);
    expect(askRules('/work/web', [], ['/work/api'], '/work/web/app.code-workspace')).toEqual([
      RULE,
      'Read(//work/api/**)',
      'Edit(//work/api/**)',
    ]);
  });

  it('needs no rule in a window that has none', () => {
    expect((optionsFor(['/work/api']).settings as { permissions: object }).permissions).not.toHaveProperty('ask');
  });
});

describe('a folder added or removed while a session runs', () => {
  it('reaches the running session, with the read rules it started with', async () => {
    const live = liveQuery();
    queryMock.mockReturnValue(live);
    let folders: string[] = [];
    const manager = managerOver(() => folders);
    manager.start('hi', '/work/web');

    folders = ['/work/api', '/'];
    await manager.foldersChanged();
    // The call replaces the whole `permissions` object, so leaving the rules
    // out would put a card on every step of the plan.
    expect(live.applyFlagSettings).toHaveBeenLastCalledWith({
      permissions: {
        allow: preapprovedAllowRules('/work/web', OURS),
        additionalDirectories: ['/work/api'],
      },
    });

    folders = [];
    await manager.foldersChanged();
    expect(live.applyFlagSettings).toHaveBeenLastCalledWith({
      permissions: { allow: preapprovedAllowRules('/work/web', OURS), additionalDirectories: [] },
    });
  });

  it('asks again in a folder the session started with, once it leaves the window', async () => {
    const live = liveQuery();
    queryMock.mockReturnValue(live);
    let folders = ['/work/api', '/work/docs'];
    const manager = managerOver(() => folders);
    manager.start('hi', '/work/web');

    folders = ['/work/docs'];
    await manager.foldersChanged();
    expect(live.applyFlagSettings).toHaveBeenLastCalledWith({
      permissions: {
        allow: preapprovedAllowRules('/work/web', OURS),
        additionalDirectories: ['/work/docs'],
        ask: ['Read(//work/api/**)', 'Edit(//work/api/**)'],
      },
    });

    folders = ['/work/api', '/work/docs'];
    await manager.foldersChanged();
    const [last] = live.applyFlagSettings.mock.lastCall as [{ permissions: object }];
    expect(last.permissions).not.toHaveProperty('ask');
  });

  it.runIf(process.platform === 'win32')('writes a Windows folder the way an absolute rule is written', () => {
    expect(askRules('c:\\work\\web', [], ['C:\\work\\api'])).toEqual([
      'Read(//c/work/api/**)',
      'Edit(//c/work/api/**)',
    ]);
  });

  it('escapes what a rule would read as a wildcard', () => {
    expect(askRules('/work/web', [], ['/work/api [old]'])).toEqual([
      'Read(//work/api \\[old\\]/**)',
      'Edit(//work/api \\[old\\]/**)',
    ]);
  });

  it('never asks over a folder that is still in use', () => {
    // An ask rule beats an allow, so a parent leaving the window would put a
    // card on every read in the session's own folder.
    expect(askRules('/work/web', [], ['/work'])).toEqual([]);
    expect(askRules('/home/web', ['/work/api'], ['/work'])).toEqual([]);
  });

  it('never asks inside a folder that is still in use', () => {
    // A monorepo with one of its packages open as a second folder: closing the
    // package leaves the session working in the whole, that package included.
    expect(askRules('/mono', [], ['/mono/packages/api'])).toEqual([]);
    expect(askRules('/work/web', ['/mono'], ['/mono/packages/api'])).toEqual([]);
  });

  it('waits for a session that is still starting', async () => {
    const live = liveQuery();
    let ready!: (warm: unknown) => void;
    startupMock.mockReturnValue(new Promise((resolve) => (ready = resolve)));
    let folders: string[] = [];
    const manager = managerOver(() => folders);
    const prepared = manager.prepare('/work/web');

    folders = ['/work/api'];
    const told = manager.foldersChanged();
    ready({ query: () => live });
    await prepared;
    await told;

    expect(live.applyFlagSettings).toHaveBeenCalledWith({
      permissions: expect.objectContaining({ additionalDirectories: ['/work/api'] }),
    });
  });

  it('is quiet with no session, and when the CLI refuses', async () => {
    const live = liveQuery();
    live.applyFlagSettings.mockRejectedValue(new Error('refused'));
    queryMock.mockReturnValue(live);
    const manager = managerOver(() => ['/work/api']);
    await expect(manager.foldersChanged()).resolves.toBeUndefined();

    manager.start('hi', '/work/web');
    await expect(manager.foldersChanged()).resolves.toBeUndefined();
  });
});
