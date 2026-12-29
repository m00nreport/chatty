import { describe, it, expect } from 'vitest';
import {
  editedPathsIn,
  nestedRepositoryFor,
  nextWorkRepo,
  workRepoIn,
  workRepoOf,
} from '../src/workFolder';

/**
 * The branch row follows the work, not the folder the session was started in.
 *
 * The shape below is the one that reported it: a workspace that is itself a
 * repository, holding another it ignores, and every edit landing in the second
 * while the row said the first's branch.
 */

const WORKSPACE = 'c:/work';
const NESTED = 'C:/work/api';

/**
 * Which directories in the fixture are repositories.
 *
 * Asked in lower case because the walk hands its caller the one spelling
 * `filePaths/normalise.ts` gives everything here - forward slashes, drive
 * letter upper - and the answers below are the paths as they come back.
 */
const repositories = new Set([WORKSPACE.toLowerCase(), NESTED.toLowerCase()]);
const isRepository = (directory: string) => repositories.has(directory.toLowerCase());

/**
 * The same fixture as a filesystem, for the questions that need more than
 * "is there a `.git`": which repository a checkout belongs to is written in
 * its `.git` FILE and the `commondir` beside the worktree's admin directory,
 * exactly as git writes them. `null` is a directory - it exists and has no
 * text, which is what a main checkout's `.git` is.
 *
 * The shape is the one that reported it: an agent ran `git worktree add` into
 * a folder BESIDE the repository and wrote every file there, while the row
 * named the main checkout and its branch.
 */
function files(entries: Record<string, string | null>) {
  const table = new Map(Object.entries(entries).map(([path, text]) => [path.toLowerCase(), text]));
  return {
    exists: (path: string) => table.has(path.toLowerCase()),
    read: (path: string) => table.get(path.toLowerCase()) ?? undefined,
  };
}

const WORKTREE = 'C:/work-wt/feature';

const disk = files({
  'c:/work/.git': null,
  'c:/work/api/.git': null,
  'c:/work-wt/feature/.git': 'gitdir: C:/work/.git/worktrees/feature\n',
  'c:/work/.git/worktrees/feature/commondir': '../..\n',
  'c:/other/.git': null,
});

const edit = (name: string, input: unknown) => ({
  type: 'assistant',
  message: { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name, input }] },
});

describe('editedPathsIn', () => {
  it('reads the file a write names', () => {
    expect(editedPathsIn(edit('Edit', { file_path: 'c:/work/api/src/a.ts' }))).toEqual([
      'c:/work/api/src/a.ts',
    ]);
    expect(editedPathsIn(edit('NotebookEdit', { notebook_path: 'c:/work/a.ipynb' }))).toEqual([
      'c:/work/a.ipynb',
    ]);
  });

  it('ignores a read, which wanders where the work does not', () => {
    expect(editedPathsIn(edit('Read', { file_path: 'c:/work/CLAUDE.md' }))).toEqual([]);
    expect(editedPathsIn(edit('Bash', { command: 'cd api && npm test' }))).toEqual([]);
  });

  it('ignores anything that is not an assistant frame', () => {
    expect(editedPathsIn({ type: 'user', message: { content: 'go' } })).toEqual([]);
    expect(editedPathsIn(undefined)).toEqual([]);
  });
});

describe('nestedRepositoryFor', () => {
  it('names the repository inside the folder that the edit landed in', () => {
    expect(nestedRepositoryFor('c:/work/api/src/a.ts', WORKSPACE, isRepository)).toBe(NESTED);
  });

  it('says nothing when the edit is in the session own repository', () => {
    expect(nestedRepositoryFor('c:/work/README.md', WORKSPACE, isRepository)).toBeUndefined();
    expect(nestedRepositoryFor('c:/work/docs/a.md', WORKSPACE, isRepository)).toBeUndefined();
  });

  it('never leaves the folder the session works in', () => {
    // A repository above the root is not this session's business, and the walk
    // must stop rather than report it.
    expect(nestedRepositoryFor('c:/elsewhere/x.ts', WORKSPACE, isRepository)).toBeUndefined();
    expect(nestedRepositoryFor('c:/work2/x.ts', WORKSPACE, isRepository)).toBeUndefined();
  });

  it('takes a backslash path and a differently cased drive', () => {
    // Both spellings turn up: the CLI reports `file_path` with forward slashes
    // and VS Code hands the root over with whichever drive case it was opened
    // with.
    expect(nestedRepositoryFor('C:\\work\\api\\src\\a.ts', 'c:/work', isRepository)).toBe(NESTED);
  });

  it('answers for a linked worktree, where .git is a file', () => {
    // The caller tests existence rather than directory-ness, so a worktree
    // reaches here the same way a checkout does.
    const worktree = (directory: string) => directory.toLowerCase() === 'c:/work/tree';
    expect(nestedRepositoryFor('c:/work/tree/a.ts', WORKSPACE, worktree)).toBe('C:/work/tree');
  });

  it('reports the nearest repository, not the outermost', () => {
    const both = (directory: string) =>
      ['c:/work/api', 'c:/work/api/vendor/lib'].includes(directory.toLowerCase());
    expect(nestedRepositoryFor('c:/work/api/vendor/lib/x.ts', WORKSPACE, both)).toBe(
      'C:/work/api/vendor/lib'
    );
  });
});

describe('workRepoIn', () => {
  it('is what a reopened tab reads back, so it cannot disagree with the live one', () => {
    // The live path folds the same question one message at a time; a reload
    // takes that with it, and without this the row went back to the workspace
    // root's branch until the agent happened to write another file.
    const messages = [
      edit('Read', { file_path: 'c:/work/CLAUDE.md' }),
      edit('Edit', { file_path: 'c:/work/api/src/a.ts' }),
    ];
    expect(workRepoIn(messages, WORKSPACE, disk)).toBe(NESTED);
  });

  it('follows the work back out of the nested repository', () => {
    const messages = [
      edit('Edit', { file_path: 'c:/work/api/src/a.ts' }),
      edit('Write', { file_path: 'c:/work/docs/a.md' }),
    ];
    expect(workRepoIn(messages, WORKSPACE, disk)).toBeUndefined();
  });

  it('says nothing about a session that has written nothing', () => {
    expect(workRepoIn([], WORKSPACE, disk)).toBeUndefined();
  });
});

describe('another checkout of the same repository', () => {
  it('names a worktree beside the folder that the edit landed in', () => {
    const messages = [edit('Write', { file_path: 'c:/work-wt/feature/docs/plan.md' })];
    expect(workRepoIn(messages, WORKSPACE, disk)).toBe(WORKTREE);
  });

  it('goes back to the folder when the work does', () => {
    const messages = [
      edit('Write', { file_path: 'c:/work-wt/feature/docs/plan.md' }),
      edit('Edit', { file_path: 'c:/work/README.md' }),
    ];
    expect(workRepoIn(messages, WORKSPACE, disk)).toBeUndefined();
  });

  it('is not moved by an edit in a repository that is not this one', () => {
    // Still the rule the walk inside the folder keeps: a stranger's branch
    // does not go on the row. And it does not send the row home either - the
    // work did not come back, it went somewhere this row does not report.
    const messages = [
      edit('Write', { file_path: 'c:/work-wt/feature/docs/plan.md' }),
      edit('Edit', { file_path: 'c:/other/x.ts' }),
    ];
    expect(workRepoIn(messages, WORKSPACE, disk)).toBe(WORKTREE);
  });

  it('is not moved by an edit in no repository at all', () => {
    // An auto-memory file is the common one: written between two edits of
    // the worktree, it would otherwise flip the row back for a turn.
    const messages = [
      edit('Write', { file_path: 'c:/work-wt/feature/docs/plan.md' }),
      edit('Write', { file_path: 'C:\\Users\\me\\.claude\\projects\\c--work\\memory\\x.md' }),
    ];
    expect(workRepoIn(messages, WORKSPACE, disk)).toBe(WORKTREE);
  });

  it('names the main checkout to a session rooted in a worktree', () => {
    const messages = [edit('Edit', { file_path: 'c:/work/src/a.ts' })];
    expect(workRepoIn(messages, WORKTREE, disk)).toBe('C:/work');
  });

  it('treats the rest of its own repository as its own', () => {
    // A folder opened on a package of a monorepo writes beside itself all the
    // time, and that is the repository the row already describes.
    const messages = [
      edit('Write', { file_path: 'c:/work-wt/feature/docs/plan.md' }),
      edit('Edit', { file_path: 'c:/work/packages/x.ts' }),
    ];
    expect(workRepoIn(messages, 'c:/work/apps/web', disk)).toBeUndefined();
  });

  it('says nothing to a session whose folder is no repository', () => {
    const messages = [edit('Write', { file_path: 'c:/work-wt/feature/docs/plan.md' })];
    expect(workRepoIn(messages, 'c:/loose', disk)).toBeUndefined();
  });

  it('reads a gitdir written relative to the worktree', () => {
    // `git worktree add --relative-paths`, and `worktree.useRelativePaths`
    // which makes it the default from git 2.48.
    const relative = files({
      'c:/work/.git': null,
      'c:/work-wt/rel/.git': 'gitdir: ../../work/.git/worktrees/rel\n',
      'c:/work/.git/worktrees/rel/commondir': '../..\n',
    });
    const messages = [edit('Write', { file_path: 'c:/work-wt/rel/a.ts' })];
    expect(workRepoIn(messages, WORKSPACE, relative)).toBe('C:/work-wt/rel');
  });

  it('works on the Mac, where there is no drive letter', () => {
    const mac = files({
      '/users/me/work/.git': null,
      '/users/me/work-wt/feature/.git': 'gitdir: /Users/me/work/.git/worktrees/feature\n',
      '/users/me/work/.git/worktrees/feature/commondir': '../..\n',
    });
    const messages = [edit('Write', { file_path: '/Users/me/work-wt/feature/a.ts' })];
    expect(workRepoIn(messages, '/Users/me/work', mac)).toBe('/Users/me/work-wt/feature');
  });
});

describe('a session that enters a worktree', () => {
  const INSIDE = 'C:/work/.claude/worktrees/ui';
  const withInside = files({
    'c:/work/.git': null,
    'c:/work-wt/feature/.git': 'gitdir: C:/work/.git/worktrees/feature\n',
    'c:/work/.git/worktrees/feature/commondir': '../..\n',
    'c:/work/.claude/worktrees/ui/.git': 'gitdir: C:/work/.git/worktrees/ui\n',
    'c:/work/.git/worktrees/ui/commondir': '../..\n',
  });

  it('is followed there before it has written anything', () => {
    expect(workRepoOf(edit('EnterWorktree', { path: 'C:\\work-wt\\feature' }), WORKSPACE, withInside)).toEqual({ repo: WORKTREE });
    expect(workRepoOf(edit('EnterWorktree', { path: INSIDE }), WORKSPACE, withInside)).toEqual({ repo: INSIDE });
  });

  it('is followed by the answer when the call only named it', () => {
    const answer = {
      type: 'user',
      message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'Entered worktree' }] },
      tool_use_result: { worktreePath: 'C:\\work\\.claude\\worktrees\\ui', message: 'Entered worktree' },
    };
    expect(workRepoOf(answer, WORKSPACE, withInside)).toEqual({ repo: INSIDE });
    // A reopened conversation has the call and not the answer.
    expect(workRepoIn([edit('EnterWorktree', { name: 'ui' })], WORKSPACE, withInside)).toBe(INSIDE);
  });

  it('is followed back out', () => {
    const messages = [edit('EnterWorktree', { path: INSIDE }), edit('ExitWorktree', { action: 'keep' })];
    expect(workRepoIn(messages, WORKSPACE, withInside)).toBeUndefined();
    expect(
      workRepoOf(
        { type: 'user', message: { content: [] }, tool_use_result: { worktreePath: INSIDE, originalCwd: 'C:/work', action: 'keep' } },
        WORKSPACE,
        withInside
      )
    ).toEqual({ repo: undefined });
  });

  // Found by the review of 0.8.21: the tool refuses over files not committed.
  it('is not left by a call that was refused, nor before the call is answered', () => {
    const exit = {
      type: 'assistant',
      message: { content: [{ type: 'tool_use', id: 'x1', name: 'ExitWorktree', input: { action: 'remove' } }] },
    };
    const answer = (is_error: boolean) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'x1', is_error, content: '' }] } });
    const entered = edit('EnterWorktree', { path: INSIDE });
    expect(workRepoOf(exit, WORKSPACE, withInside)).toBeUndefined();
    expect(workRepoIn([entered, exit, answer(true)], WORKSPACE, withInside)).toBe(INSIDE);
    expect(workRepoIn([entered, exit, answer(false)], WORKSPACE, withInside)).toBeUndefined();
  });

  it('stays there over an edit that names its file relative to it', () => {
    // What a Code Mode script writes after the move.
    const relative = edit('Edit', { file_path: 'src/a.ts' });
    expect(workRepoOf(relative, WORKSPACE, withInside)).toBeUndefined();
    expect(workRepoIn([edit('EnterWorktree', { path: INSIDE }), relative], WORKSPACE, withInside)).toBe(INSIDE);
  });
});

describe('workRepoOf', () => {
  const both = (...paths: string[]) => ({
    type: 'assistant',
    message: {
      role: 'assistant',
      content: paths.map((file_path, index) => ({
        type: 'tool_use',
        id: `t${index}`,
        name: 'Write',
        input: { file_path },
      })),
    },
  });

  it('takes the last edit in a message that says something', () => {
    const message = both('c:/work-wt/feature/a.ts', 'c:/other/b.ts');
    expect(workRepoOf(message, WORKSPACE, disk)).toEqual({ repo: WORKTREE });
  });

  it('tells the session own folder apart from saying nothing', () => {
    // The live path has to know the difference: one moves the row home, the
    // other leaves it where it is.
    expect(workRepoOf(both('c:/work/a.ts'), WORKSPACE, disk)).toEqual({ repo: undefined });
    expect(workRepoOf(both('c:/other/b.ts'), WORKSPACE, disk)).toBeUndefined();
  });
});

// Windows signs in to a share as soon as anything asks whether a file is there,
// and the path is the model's, before anybody has approved the call.
describe('a file on another machine', () => {
  const asked: string[] = [];
  const watched = { exists: (path: string) => (asked.push(path), false), read: () => undefined };

  it.each(['//files.example/s/x.ts', '\\\\files.example\\s\\x.ts'])('is never looked for: %s', (path) => {
    asked.length = 0;
    expect(workRepoIn([edit('Write', { file_path: path })], WORKSPACE, watched)).toBeUndefined();
    expect(asked.filter((at) => at.includes('files.example'))).toEqual([]);
  });

  /** The repository named for an edit in `lib`, whose `.git` is a file (or a folder, for null). */
  const nested = (root: string, dotGit: string | null, commondir?: [string, string]) => {
    const reads: string[] = [];
    const found = workRepoIn([edit('Write', { file_path: `${root}/lib/x.ts` })], root, {
      exists: (path) => path.toLowerCase() === `${root}/lib/.git`,
      read: (path) => {
        const at = path.toLowerCase();
        reads.push(at);
        return at === `${root}/lib/.git` ? (dotGit ?? undefined) : at === commondir?.[0] ? commondir[1] : undefined;
      },
    })?.toLowerCase();
    return { found, abroad: reads.filter((at) => at.includes('files.example')) };
  };

  it.each([
    ['a share', 'gitdir: //files.example/s/repo\n'],
    ['a share in backslashes', 'gitdir: \\\\files.example\\s\\repo\n'],
    ['more separators than two', 'gitdir: ////files.example/s/repo\n'],
    ['a device path', 'gitdir: \\??\\UNC\\files.example\\s\\repo\n'],
    ['a device path behind a dot', 'gitdir: /./??/UNC/files.example/s/repo\n'],
    ['a device path behind a step back', 'gitdir: /x/../??/UNC/files.example/s/repo\n'],
    ['a second line git would read as part of the first', 'gitdir: x\ngitdir: //files.example/s/repo\n'],
    ['a prefix git does not take', 'gitdir:\t//files.example/s/repo\n'],
    ['nothing at all', 'gitdir: \n'],
  ])('is not followed from a .git file that names %s', (_what, dotGit) => {
    expect(nested('c:/work', dotGit)).toEqual({ found: undefined, abroad: [] });
  });

  it.each([
    '//files.example/s/repo\n',
    '////files.example/s/repo\r\n',
    '\u0085//files.example/s/repo',
    '/./??/UNC/files.example/s/repo\n',
    '/x/../??/UNC/files.example/s/repo\n',
  ])('nor from a commondir: %j', (common) => {
    expect(nested('c:/work', 'gitdir: ../admin\n', ['c:/work/admin/commondir', common])).toEqual({ found: undefined, abroad: [] });
    expect(nested('c:/work', null, ['c:/work/lib/.git/commondir', common]).found).toBeUndefined();
    // On a share of its own, where a relative path has to stay on the share.
    expect(nested('//nas/team/web', 'gitdir: ../admin\n', ['//nas/team/web/admin/commondir', common])).toEqual({ found: undefined, abroad: [] });
  });

  it('is no reason to lose an ordinary nested repository', () => {
    expect(nested('c:/work', null).found).toBe('c:/work/lib');
    expect(nested('c:/work', 'gitdir: ../.git/modules/lib\n').found).toBe('c:/work/lib');
    expect(nested('c:/work', 'gitdir: C:/work/.git/worktrees/lib\r\n', ['c:/work/.git/worktrees/lib/commondir', '../..\n']).found).toBe('c:/work/lib');
    expect(nested('//nas/team/web', 'gitdir: //nas/team/web/.git/modules/lib\n').found).toBe('//nas/team/web/lib');
  });

  // `Z:` can be a share, and git writes the share's own name into the pointer.
  it('is this one when the drive the workspace is on is that share', () => {
    const drive = (shareOf?: (drive: string) => string | undefined) =>
      workRepoIn([edit('Write', { file_path: 'Z:/repo/wt/x.ts' })], 'Z:/repo', {
        exists: (path) => path === 'Z:/repo/wt/.git',
        read: (path) => (path === 'Z:/repo/wt/.git' ? 'gitdir: //nas/team/repo/.git/worktrees/wt\n' : undefined),
        shareOf,
      });
    expect(drive(() => '//nas/team')).toBe('Z:/repo/wt');
    expect(drive(() => '//other/team')).toBeUndefined();
    expect(drive(() => undefined)).toBeUndefined();
    expect(drive()).toBeUndefined();
  });

  it('is looked for when the workspace is on that machine', () => {
    asked.length = 0;
    workRepoIn([edit('Write', { file_path: '//nas/team/other/x.ts' })], '//nas/team/web', watched);
    expect(asked.some((at) => at.startsWith('//nas/team/other'))).toBe(true);
  });
});

describe('nextWorkRepo', () => {
  /**
   * What happened 2026-10-13: the worktree the row was following was removed
   * - `git worktree remove`, the last step of finishing one - and the row
   * went on naming it. Nothing about a removal arrives as an edit, and a
   * worktree outside the workspace sends no git event either.
   */
  const removed = files({ 'c:/work/.git': null });
  const toolResult = {
    type: 'user',
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: '' }] },
  };

  it('sends the row home once the repository it follows is gone', () => {
    expect(nextWorkRepo(toolResult, WORKTREE, WORKSPACE, removed)).toEqual({ repo: undefined });
  });

  it('leaves it while the repository is still there', () => {
    expect(nextWorkRepo(toolResult, WORKTREE, WORKSPACE, disk)).toBeUndefined();
  });

  it('does not stat the disk for a streaming fragment', () => {
    // Dozens a second while text streams; a removal is settled by the tool
    // result that follows it, or by the turn's own end.
    const exists = () => {
      throw new Error('asked the disk for a stream_event');
    };
    const partial = { type: 'stream_event', event: { type: 'content_block_delta' } };
    expect(nextWorkRepo(partial, WORKTREE, WORKSPACE, { exists, read: () => undefined })).toBeUndefined();
  });

  it('lets an edit in the same message decide first', () => {
    const elsewhere = files({
      'c:/work/.git': null,
      'c:/work-wt/other/.git': 'gitdir: C:/work/.git/worktrees/other\n',
      'c:/work/.git/worktrees/other/commondir': '../..\n',
    });
    const message = edit('Write', { file_path: 'c:/work-wt/other/a.ts' });
    expect(nextWorkRepo(message, WORKTREE, WORKSPACE, elsewhere)).toEqual({ repo: 'C:/work-wt/other' });
  });
});
