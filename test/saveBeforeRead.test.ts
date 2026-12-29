import { describe, it, expect, vi, afterEach } from 'vitest';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';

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

import { createFileSaver, SAVE_LIMIT_MS, type OpenFile } from '../src/saveBeforeRead';
import { SessionManager } from '../src/sessionManager';
import { buildOptions } from '../src/sessionManager/sessionOptions';
import { defaultSettings } from '../src/sessionManager/settingsStore';

/**
 * Saving what the user has typed and not saved, before Claude reads the file.
 *
 * `scripts/probe-save-before-read.mjs` holds the CLI's half: a save made inside
 * the hook is what Read then returns, an Edit lands on top of it, and a Write
 * is refused until Claude has read the file again.
 */

function open(filePath: string, over: Partial<OpenFile> = {}): OpenFile & { save: ReturnType<typeof vi.fn> } {
  return { path: filePath, version: 1, save: vi.fn(async () => true), ...over } as never;
}

afterEach(() => vi.useRealTimers());

describe('which open files are saved', () => {
  it('is the unsaved one Claude is about to read, and no other', async () => {
    const [mine, other] = [open('/work/app/a.ts'), open('/work/app/b.ts')];
    await createFileSaver(() => [mine, other], () => true)('/work/app/a.ts', ['/work/app']);
    expect(mine.save).toHaveBeenCalledTimes(1);
    expect(other.save).not.toHaveBeenCalled();
  });

  it('is found whatever way Windows spells it', async () => {
    const file = open('c:\\work\\App\\a.ts');
    await createFileSaver(() => [file], () => true)('C:/work/app/a.ts', ['c:\\work']);
    expect(file.save).toHaveBeenCalledTimes(1);
  });

  it('is every unsaved one under a folder being searched, not its neighbour', async () => {
    const [inside, beside] = [open('/work/app/src/a.ts'), open('/work/app-old/a.ts')];
    await createFileSaver(() => [inside, beside], () => true)('/work/app', ['/work']);
    expect(inside.save).toHaveBeenCalledTimes(1);
    expect(beside.save).not.toHaveBeenCalled();
  });

  it('is never one outside the folders the session works in', async () => {
    // The hook runs before the card for such a read is answered, so saving it
    // would have done something the user then said no to.
    const [mine, outside] = [open('/work/app/a.ts'), open('/home/me/.ssh/config')];
    const save = createFileSaver(() => [mine, outside], () => true);
    await save('/home/me/.ssh/config', ['/work/app']);
    await save('/', ['/work/app']);
    expect(outside.save).not.toHaveBeenCalled();
  });

  it('is found through a link, whichever side of it Claude names', async () => {
    // A process started in a linked folder can report the real path as its own.
    // The temporary folder can itself be a link, or a short name on Windows,
    // and then the two sides differ before this test makes them.
    const root = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'save-link-')));
    try {
      const [real, link] = [path.join(root, 'real'), path.join(root, 'link')];
      mkdirSync(real);
      writeFileSync(path.join(real, 'a.ts'), '');
      symlinkSync(real, link, 'junction');
      const file = open(path.join(link, 'a.ts'));
      await createFileSaver(() => [file], () => true)(path.join(real, 'a.ts'), [link]);
      expect(file.save).toHaveBeenCalledTimes(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('never looks up the path Claude named, which nobody has allowed yet', async () => {
    // On Windows, following `\\\\server\\share` signs in to that server, and the
    // hook runs before the card that would have asked about it.
    const native = vi.spyOn(realpathSync, 'native').mockImplementation(((target: string) => target) as never);
    const file = open('/work/app/a.ts');
    const save = createFileSaver(() => [file], () => true);
    for (const target of ['//evil.example/share/a.ts', '\\\\evil.example\\share\\a.ts', '/elsewhere/a.ts']) {
      await save(target, ['/work/app']);
    }
    expect(native.mock.calls.map(([target]) => target)).toEqual(Array(3).fill('/work/app/a.ts'));
    expect(file.save).not.toHaveBeenCalled();
    native.mockRestore();
  });

  it('is none with the setting off, read at the moment it matters', async () => {
    const file = open('/work/a.ts');
    let on = false;
    const save = createFileSaver(() => [file], () => on);
    await save('/work/a.ts', ['/work']);
    expect(file.save).not.toHaveBeenCalled();
    on = true;
    await save('/work/a.ts', ['/work']);
    expect(file.save).toHaveBeenCalledTimes(1);
  });
});

describe('a save that does not go through', () => {
  it('is not tried again until the file is typed in', async () => {
    // VS Code reports a refused save to the user each time - the file changed
    // on disk under them - and Claude can read one file many times in a turn.
    const file = open('/work/a.ts', { save: vi.fn(async () => false) });
    const files = [file];
    const save = createFileSaver(() => files, () => true);
    await save('/work/a.ts', ['/work']);
    await save('/work/a.ts', ['/work']);
    expect(file.save).toHaveBeenCalledTimes(1);

    files[0] = { ...file, version: 2 };
    await save('/work/a.ts', ['/work']);
    expect(file.save).toHaveBeenCalledTimes(2);
  });

  it('never stops Claude: not by failing, and not by being slow', async () => {
    const broken = open('/work/a.ts', { save: vi.fn(async () => Promise.reject(new Error('disk full'))) });
    await expect(createFileSaver(() => [broken], () => true)('/work/a.ts', ['/work'])).resolves.toBeUndefined();

    // Format on save can take as long as the formatter likes.
    vi.useFakeTimers();
    const slow = open('/work/a.ts', { save: vi.fn(() => new Promise<boolean>(() => {})) });
    const done = vi.fn();
    void createFileSaver(() => [slow], () => true)('/work/a.ts', ['/work']).then(done);
    await vi.advanceTimersByTimeAsync(SAVE_LIMIT_MS - 1);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toHaveBeenCalled();
  });
});

describe('the hook a session is started with', () => {
  const cwd = path.resolve('/work/app');
  const optionsWith = (saveBeforeRead?: (target: string) => Promise<void>) =>
    buildOptions({
      cwd,
      settings: { ...defaultSettings(), planning: false },
      resumeId: undefined,
      extensionPath: '/tmp/extension',
      configuredExecutable: undefined,
      canUseTool: async () => ({ behavior: 'allow', updatedInput: {} }) as never,
      planItems: () => [],
      saveBeforeRead,
    });

  async function savedFor(tool_name: string, tool_input: Record<string, unknown>) {
    const save = vi.fn(async () => {});
    const [matcher] = optionsWith(save).hooks!.PreToolUse!;
    expect(new RegExp(`^(${matcher.matcher})$`).test(tool_name)).toBe(true);
    const answer = await matcher.hooks[0](
      { hook_event_name: 'PreToolUse', tool_name, tool_input, cwd } as never,
      'toolu_1',
      { signal: new AbortController().signal }
    );
    // Nothing decided: the permission card is still `canUseTool`'s to draw.
    expect(answer).toEqual({});
    return save.mock.calls.map((call) => (call as unknown[])[0]);
  }

  it('names the file each tool is about to touch', async () => {
    const file = path.join(cwd, 'src', 'a.ts');
    expect(await savedFor('Read', { file_path: file })).toEqual([file]);
    expect(await savedFor('Edit', { file_path: file, old_string: 'a', new_string: 'b' })).toEqual([file]);
    expect(await savedFor('Write', { file_path: 'src/a.ts', content: '' })).toEqual([file]);
    expect(await savedFor('NotebookEdit', { notebook_path: file })).toEqual([file]);
  });

  it('names the folder a search covers, the session\'s own when it names none', async () => {
    expect(await savedFor('Grep', { pattern: 'x', path: 'src' })).toEqual([path.join(cwd, 'src')]);
    expect(await savedFor('Grep', { pattern: 'x' })).toEqual([cwd]);
  });

  it('tells the saver every folder the session works in, as they stand now', async () => {
    queryMock.mockReturnValue({ async *[Symbol.asyncIterator]() {}, close: vi.fn() });
    const save = vi.fn(async () => {});
    let others: string[] = [];
    const manager = new SessionManager('', undefined, undefined, undefined, () => ({ others }), save);
    manager.start('hi', cwd);
    const [{ options }] = queryMock.mock.calls[0] as [{ options: ReturnType<typeof buildOptions> }];
    others = ['/work/api', '/'];
    const read = options.hooks!.PreToolUse![0].hooks[0];
    await read(
      { hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: 'a.ts' }, cwd } as never,
      'toolu_1',
      { signal: new AbortController().signal }
    );
    expect(save).toHaveBeenCalledWith(path.join(cwd, 'a.ts'), [cwd, '/work/api']);
  });

  it('is absent where there is no editor to save anything', () => {
    expect(optionsWith().hooks).toBeUndefined();
  });
});
