/**
 * Which repository a session is actually working in.
 *
 * The branch row above the composer read its git from the session's own
 * folder, which is right whenever that folder is the repository - and useless
 * when it is not. A workspace can be a repository holding other repositories,
 * each named in the first one's `.gitignore`. A session rooted at the top
 * reported `main` for hours while every edit it made landed on a feature branch
 * of the repository inside, and Source Control beside it said so.
 *
 * The CLI is no better placed to answer: it stamps `gitBranch` on every row it
 * writes, and every row of that session says `main`. What the transcript DOES
 * carry is where the work went, in the `cwd` of its rows - but that field is
 * the shell's, it moves with a `cd`, and it reaches the panel only at a turn
 * boundary.
 *
 * So the signal used here is the one that arrives live and means what it says:
 * **the file the session last WROTE**. A read wanders - the agent opens
 * CLAUDE.md at the root, a config two levels up - while an edit is where the
 * work lands. Reads are deliberately not counted for that reason.
 *
 * **What it therefore does not see: an edit made through `Bash`.** A `sed`, a
 * heredoc, a `git apply` or a build script changes files with no `tool_use`
 * naming one, so a session working entirely that way keeps reporting the
 * folder's own branch. Reading paths out of a shell command is guesswork -
 * a redirect, a variable and a `cd` all move the target - and a row that is
 * sometimes wrong is worse than one that is sometimes silent. The transcript's
 * `cwd` field does follow a `cd`, and is the thing to reach for if this turns
 * out to matter: it reaches the panel only at a turn boundary, which is why it
 * is not the signal here.
 *
 * Two rules keep it from surprising anyone:
 *
 * - It never names a stranger's repository. Inside the session's folder that
 *   means a NESTED one only; outside it, only another checkout of the
 *   session's OWN repository - a linked worktree, or the main checkout seen
 *   from a tab rooted in one. Anything else out there is not this session's
 *   business, and following it would put a stranger's branch on the row.
 * - When the edit is in the session's own repository there is nothing to
 *   say, and the row goes back to its folder.
 *
 * The outside case is the common one, not an edge. An agent told to work in a
 * worktree runs `git worktree add` into a folder BESIDE the repository and
 * writes there by absolute path - and the session never follows it: measured
 * on 2026-10-12, one such transcript carries `Shell cwd was reset to` the main
 * checkout after every `cd` into the worktree. The row named that checkout and
 * its branch for the whole of the work.
 *
 * One call says it before any file is written: `EnterWorktree`, with which the
 * session itself moves, and `ExitWorktree` back. Until 2026-12-29 the row
 * waited for the first edit after it, and a session that entered a worktree
 * and then read for five minutes stood on `master` the whole time - reported
 * as "why do I not see you go into the worktree". It matters twice in Code
 * Mode, where a script names its files relative to the folder it moved to: a
 * relative path says nothing here, so the row would never have moved at all.
 *
 * An edit OUTSIDE every repository this row reports - an auto-memory file, a
 * scratch file in the temp folder - says nothing either way: the work did not
 * come back, it went somewhere this row does not describe, and sending the row
 * home for it would flip it for a turn between two edits of the worktree.
 *
 * Nothing here imports `vscode`, the SDK, or `fs` - the walk takes its answer
 * to "is this a repository" as an argument, which is what makes it testable in
 * the one automatic lane this repository has.
 */

import { EDIT_TOOL_NAMES } from './toolNames';
import { driveLetter, remoteAuthority, sameAuthority, toPosix, withDriveLetterCased } from './filePaths/normalise';
import { withinRoots } from './sessionState';

/**
 * The filesystem questions the walk asks, passed in so the unit suite can
 * answer them. `read` is undefined for a directory as well as for nothing at
 * all, which is how a main checkout's `.git` is told from a worktree's: both
 * exist, and only the worktree's is a file with something in it.
 */
export type FileProbe = {
  exists(path: string): boolean;
  read(path: string): string | undefined;
  /** The share a drive letter stands for, `//nas/team`, or undefined for a disk of this machine. */
  shareOf?(drive: string): string | undefined;
};

/**
 * Where one edit puts the work: `{ repo }` names a repository, `{ repo:
 * undefined }` is the session's own, and undefined is an edit that says
 * nothing either way - see above.
 */
export type WorkRepo = { repo: string | undefined } | undefined;

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/**
 * The files a message's calls write to, in the order it makes them.
 *
 * Subagent frames included, and on purpose: an edit made by an agent this
 * session dispatched is this session's work, landing in whichever repository
 * it was sent at. The same reasoning `planStats.ts` gives for counting a
 * subagent's files against the step that spawned it.
 */
export function editedPathsIn(message: unknown): string[] {
  const record = message as { type?: unknown; message?: { content?: unknown } };
  if (record?.type !== 'assistant' || !Array.isArray(record.message?.content)) {
    return [];
  }
  const paths: string[] = [];
  for (const block of record.message.content as {
    type?: unknown;
    name?: unknown;
    input?: unknown;
  }[]) {
    if (block?.type !== 'tool_use' || !EDIT_TOOL_NAMES.has(text(block.name))) {
      continue;
    }
    const input = block.input as Record<string, unknown> | undefined;
    const path = text(input?.file_path) || text(input?.notebook_path);
    if (path) {
      paths.push(path);
    }
  }
  return paths;
}

/** Where one call, or its answer, puts the session: a file or folder in it, or back home. */
type Place = { file: string } | 'home';

const ENTER_WORKTREE = 'EnterWorktree';
const EXIT_WORKTREE = 'ExitWorktree';

/**
 * Every place a message puts the work, in order: the files it writes and the
 * worktrees it enters and leaves.
 *
 * A worktree made by the call is named by nothing but its name, and is not on
 * disk yet when the call is announced. Its answer names the folder
 * (`EnterWorktreeOutput` in the SDK's `sdk-tools.d.ts`), and a reopened
 * conversation, which keeps no such answer, finds it where the tool says it
 * puts them.
 *
 * Leaving one can be refused, over files not committed, so the call alone says
 * nothing: `left` is asked whether the one with this id went through.
 */
function placesIn(message: unknown, folder: string, left: (call: string) => boolean): Place[] {
  const record = message as { type?: unknown; message?: { content?: unknown }; tool_use_result?: unknown };
  if (record?.type === 'user') {
    const answer = record.tool_use_result as { worktreePath?: unknown; originalCwd?: unknown } | null | undefined;
    const entered = answer && typeof answer === 'object' ? text(answer.worktreePath) : '';
    return entered ? [text(answer!.originalCwd) ? 'home' : { file: `${entered}/.` }] : [];
  }
  if (record?.type !== 'assistant' || !Array.isArray(record.message?.content)) {
    return [];
  }
  const places: Place[] = [];
  for (const block of record.message.content as { type?: unknown; id?: unknown; name?: unknown; input?: unknown }[]) {
    const name = block?.type === 'tool_use' ? text(block.name) : '';
    const input = block?.input as Record<string, unknown> | undefined;
    if (name === EXIT_WORKTREE) {
      if (left(text(block.id))) {
        places.push('home');
      }
    } else if (name === ENTER_WORKTREE) {
      const path = text(input?.path) || (text(input?.name) && `${folder}/.claude/worktrees/${text(input?.name)}`);
      if (path) {
        places.push({ file: `${path}/.` });
      }
    } else {
      places.push(...editedPathsIn({ ...record, message: { content: [block] } }).map((file) => ({ file })));
    }
  }
  return places;
}

/** The calls a message brings an error for. */
function failedCallsIn(message: unknown): string[] {
  const { type, message: inner } = (message ?? {}) as { type?: unknown; message?: { content?: unknown } };
  return type === 'user' && Array.isArray(inner?.content)
    ? (inner.content as { type?: unknown; is_error?: unknown; tool_use_id?: unknown }[])
        .filter((block) => block?.type === 'tool_result' && block.is_error === true)
        .map((block) => text(block.tool_use_id))
    : [];
}

/**
 * The repository a whole conversation was last writing in, read back from its
 * stored messages.
 *
 * A reload takes the live stream with it, and this state is decided from that
 * stream - so without this the row went back to reporting the workspace root's
 * branch, which is the reported bug returning until the agent happened to
 * write another file. The transcript answers it exactly and needs no store:
 * every edit the session made is in there with its path.
 *
 * The LAST edit that says something wins, and nothing before it is looked at.
 * Walking forward and letting each overwrite the answer reads as if every step
 * mattered, and it is not free: measured on the edit-heaviest transcript on
 * this machine, 232 edit calls cost 793 `existsSync` calls and 26ms of
 * blocking `resume` to reach an answer the final seven produce. `undefined`
 * when the session has written nothing, or when its last edit was in its own
 * repository.
 */
export function workRepoIn(messages: unknown[], folder: string, files: FileProbe): string | undefined {
  // Backwards, so a call's answer has been passed by the time the call comes.
  const failed = new Set<string>();
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    for (const id of failedCallsIn(messages[index])) {
      failed.add(id);
    }
    const answer = workRepoOf(messages[index], folder, files, (call) => !failed.has(call));
    if (answer) {
      return answer.repo;
    }
  }
  return undefined;
}

/**
 * The same question for one message, which is what the live stream asks.
 *
 * One message can carry parallel edits, so it is the last one that says
 * something - the same rule `workRepoIn` applies across messages, written once
 * so the live row and a reopened one cannot disagree.
 */
export function workRepoOf(
  message: unknown,
  folder: string,
  files: FileProbe,
  // Live, the answer is still to come and says so itself.
  left: (call: string) => boolean = () => false
): WorkRepo {
  const places = placesIn(message, folder, left);
  for (let index = places.length - 1; index >= 0; index -= 1) {
    const place = places[index];
    const answer = place === 'home' ? { repo: undefined } : workRepoFor(place.file, folder, files);
    if (answer) {
      return answer;
    }
  }
  return undefined;
}

/**
 * What the live stream asks of every frame: `workRepoOf`, plus whether the
 * repository the row is following still exists.
 *
 * It can be removed under the row - `git worktree remove` is the last step of
 * finishing one, by the agent or by hand - and nothing about that arrives as
 * an edit. A worktree outside the workspace sends no git event either, so on
 * 2026-10-13 the row went on naming one for as long as nothing was written.
 * Checked on every frame but a streaming fragment, which arrive by the dozen
 * a second: the tool result after the agent's own `git worktree remove`
 * settles it, and a removal made by hand is settled by whatever the session
 * does next.
 */
export function nextWorkRepo(
  message: unknown,
  current: string | undefined,
  folder: string,
  files: FileProbe
): WorkRepo {
  const answer = workRepoOf(message, folder, files);
  if (answer) {
    return answer;
  }
  if (!current || (message as { type?: unknown })?.type === 'stream_event') {
    return undefined;
  }
  return isRepository(current, files) ? undefined : { repo: undefined };
}

/** Where one written file puts the work. See `WorkRepo`. */
function workRepoFor(file: string, folder: string, files: FileProbe): WorkRepo {
  if (!file || !folder) {
    return undefined;
  }
  // Against a folder this row does not know: a script's own, after a `cd`.
  if (!isAbsolute(file)) {
    return undefined;
  }
  // The path is the model's and nobody has approved the call yet. Looking for
  // a `.git` beside `//host/share/x` makes Windows open that share and sign
  // in to it, so a host other than the folder's own is never looked at.
  if (!sameAuthority(file, folder)) {
    return undefined;
  }
  if (withinRoots(file, [folder])) {
    return { repo: nestedRepositoryFor(file, folder, (directory) => isRepository(directory, files)) };
  }
  // Outside the folder. Only the session's own repository is worth naming
  // here, so both checkouts are found and their shared git directories
  // compared - which is git's own definition of "the same repository", and
  // the one `checkout.ts` uses to call a folder a worktree.
  const own = repositoryTop(key(folder), files);
  const there = repositoryTop(parentOf(key(file)), files);
  if (!own || !there) {
    return undefined;
  }
  const ownCommon = commonGitDir(own, files);
  const theirs = commonGitDir(there, files);
  if (!ownCommon || !theirs || !sameDirectory(ownCommon, theirs)) {
    return undefined;
  }
  return { repo: sameDirectory(own, there) ? undefined : there };
}

function isAbsolute(path: string): boolean {
  const posix = toPosix(path);
  return posix.startsWith('/') || driveLetter(posix) !== undefined;
}

/** One spelling for comparing two absolute paths, drive letter included. */
function key(path: string): string {
  return withDriveLetterCased(toPosix(path)).replace(/\/+$/, '');
}

/** The directory holding `path`, or undefined at the top of the filesystem. */
function parentOf(path: string): string | undefined {
  const cut = path.lastIndexOf('/');
  return cut > 0 ? path.slice(0, cut) : undefined;
}

/**
 * Whether a repository is checked out here: a `.git`, be it a folder or the
 * FILE `git worktree` writes, whose pointers can be followed (`follow`).
 *
 * That covers the pointers and no more. What a repository's own config can
 * name is git's business, and VS Code's git extension runs in the same folder.
 */
function isRepository(directory: string, files: FileProbe): boolean {
  return files.exists(`${directory}/.git`) && commonGitDir(directory, files) !== undefined;
}

/**
 * Where one of git's pointer files leads, or undefined for one not to be
 * followed: it names a machine other than the workspace's, or holds something
 * git would read differently from this. Any run of separators at the start is a
 * share to Windows, and `\??\` is its own way to write one - refused wherever
 * it stands, since `/x/../??/` folds to the same.
 */
function follow(value: string, base: string, files: FileProbe): string | undefined {
  const path = toPosix(value).replace(/^\/{2,}/, '//');
  if (/[\p{Cc}\u2028\u2029]/u.test(value) || path === '' || /(?:^|\/)\?\?(?:\/|$)/.test(path)) {
    return undefined;
  }
  // A share can be open as a drive, `Z:\repo`, while git writes the share's own
  // name into the pointer. The drive's machine is the workspace's then.
  const drive = driveLetter(base);
  const home = remoteAuthority(path) !== undefined && drive ? (files.shareOf?.(drive) ?? base) : base;
  if (!sameAuthority(path, home)) {
    return undefined;
  }
  const target = resolveFrom(base, path);
  return sameAuthority(target, home) ? target : undefined;
}

/** The directory holding a checkout's own `HEAD`: its `.git`, or where its `.git` file points. */
function adminDir(top: string, files: FileProbe): string | undefined {
  const dotGit = `${top}/.git`;
  const text = files.read(dotGit);
  if (text === undefined) {
    return files.exists(dotGit) ? dotGit : undefined;
  }
  // As git reads it: exactly this prefix, and all of the rest but the line's end.
  const gitdir = /^gitdir: ([^]*?)[\r\n]*$/.exec(text)?.[1];
  return gitdir === undefined ? undefined : follow(gitdir, top, files);
}

/** The shared directory behind `admin`: itself unless a `commondir` file leads on. */
function commonDirOf(admin: string, files: FileProbe): string | undefined {
  const text = files.read(`${admin}/commondir`)?.replace(/[\r\n]+$/, '');
  return text ? follow(text, admin, files) : admin;
}

/** The nearest repository at or above `directory`. */
function repositoryTop(directory: string | undefined, files: FileProbe): string | undefined {
  for (let at = directory; at; at = parentOf(at)) {
    if (isRepository(at, files)) {
      return at;
    }
  }
  return undefined;
}

/**
 * The git directory a checkout shares with every other checkout of its
 * repository, read the way git lays it out on disk rather than by spawning it
 * - the walk runs on every edit, synchronously.
 *
 * A main checkout's `.git` is that directory. A linked worktree's is a file,
 * `gitdir: <main>/.git/worktrees/<name>`, and the `commondir` file in there
 * leads back to `<main>/.git`. Both can be written relative: `commondir`
 * always is (`../..`), and `gitdir` is from git 2.48 with
 * `worktree.useRelativePaths`. A submodule's `.git` is a file too, with no
 * `commondir` behind it, so it is its own repository - which it is.
 */
function commonGitDir(top: string, files: FileProbe): string | undefined {
  const admin = adminDir(top, files);
  return admin === undefined ? undefined : commonDirOf(admin, files);
}

/** `target` against `base` unless it is absolute, with `.` and `..` folded away. */
function resolveFrom(base: string, target: string): string {
  const path = toPosix(target);
  const joined = path.startsWith('/') || driveLetter(path) ? path : `${base}/${path}`;
  // A share keeps its two slashes, its host and its name, or `//nas/team/web`
  // against `../x` came out as a folder on this machine.
  const share = /^\/\/[^/]+(?:\/[^/]+)?/.exec(joined)?.[0] ?? '';
  const segments: string[] = [];
  for (const segment of joined.slice(share.length).split('/')) {
    if (segment === '..') {
      // Never past the root, whichever of `/`, `C:` or a share that is.
      if (segments.length > 1) {
        segments.pop();
      }
    } else if (segment !== '.' && (segment !== '' || segments.length === 0)) {
      segments.push(segment);
    }
  }
  return key(share + segments.join('/'));
}

/**
 * Whether two paths name the same directory.
 *
 * Mutual containment rather than a comparison of its own, so both questions
 * this file asks go through one rule and it is `withinRoots`'s: case folded
 * only under a drive letter. The first version here lower-cased the whole
 * path, which is what `filePaths/normalise.ts` and `checkout.ts` both write
 * down as forbidden - on the Mac it would have called `/Users/me/Work/api` a
 * match for `/Users/me/work` and named a repository the session is not
 * writing in.
 */
function sameDirectory(one: string, other: string): boolean {
  return withinRoots(one, [other]) && withinRoots(other, [one]);
}

/**
 * The repository a written file belongs to, when that is a repository NESTED
 * inside the session's folder. Undefined otherwise, which is every ordinary
 * session.
 *
 * `isRepository` is asked about a directory, and answers for a linked worktree
 * too: `git worktree` writes `.git` there as a FILE, so existence is the test
 * and not "is it a directory".
 *
 * The walk stops at the session's folder rather than at the filesystem root.
 * Going further would find the workspace's own repository - which is what the
 * row already showed - or, worse, one above it that this session has nothing
 * to do with.
 */
export function nestedRepositoryFor(
  file: string,
  folder: string,
  isRepository: (directory: string) => boolean
): string | undefined {
  if (!file || !folder || !withinRoots(file, [folder])) {
    return undefined;
  }
  // The file itself is never a directory to test, so the walk starts one step
  // up. It ends at the session's own folder: reaching that without passing a
  // repository means there is nothing nested to report.
  for (let at = parentOf(key(file)); at && !sameDirectory(at, folder); at = parentOf(at)) {
    if (isRepository(at)) {
      return at;
    }
  }
  return undefined;
}
