/**
 * Keeps one tab's branch pill honest: reads the folder's checkout, then reads
 * it again whenever git moves under it.
 *
 * Two halves that could each have been the whole thing, and are not:
 *
 * - **The values come from git itself**, `src/checkout.ts`, because the
 *   worktree flag is not in the extension API below at all - only the branch
 *   is. Reading the branch from one source and the flag from another is two
 *   things to disagree about one pill.
 * - **The signal comes from the built-in git extension**, because a spawn has
 *   no event. From its source rather than a doc (`extensions/git` in
 *   microsoft/vscode, checked 2026-12-23): `activationEvents` is `*` so it is
 *   always running, `getAPI` throws unless asked for version 1, and the
 *   repository's `state.onDidChange` is wired to `onDidRunGitStatus`.
 *
 * That last fact is why `sameCheckout` exists. The event is not a checkout
 * event - it fires whenever the extension re-runs status, and saving a file is
 * enough - so this posts on a real change and stays quiet otherwise.
 */

import * as vscode from 'vscode';
import { BRANCH_ARGS, DIRS_ARGS, parseBranch, parseWorktree, sameCheckout } from '../checkout';
import { runGit } from '../git';
import type { Checkout } from '../types';

/** How long to wait after a status run before asking git anything. */
const SETTLE_MS = 200;

/**
 * A git that never answers must not pile up processes for the life of the tab.
 * The same reason and roughly the same number as `claudeAuth.ts`, which is the
 * only other spawn here with a deadline.
 */
const GIT_TIMEOUT_MS = 15_000;

/**
 * The slice of the git extension this needs, which is untyped here: the
 * installed build ships no `.d.ts`, so the shape below is the part of its
 * source (`extensions/git/src/api`) this reads. Everything is
 * optional because a build without the extension - or a future one that moves
 * the surface - has to leave the pill alone rather than throw.
 */
type GitRepository = {
  state?: { onDidChange?: (listener: () => void) => vscode.Disposable };
};
type GitApi = {
  getRepository?: (uri: vscode.Uri) => GitRepository | null;
  onDidOpenRepository?: (listener: () => void) => vscode.Disposable;
};
type GitExports = { getAPI?: (version: number) => GitApi };

export class CheckoutWatch {
  private disposables: vscode.Disposable[] = [];

  private timer: ReturnType<typeof setTimeout> | undefined;

  private last: Checkout | undefined;

  /** Set once a read has finished, so `undefined` can mean "no repository". */
  private read = false;

  /** One read at a time: two in flight can land in the wrong order. */
  private reading = false;

  /** Something moved while a read was in flight, so read once more after it. */
  private again = false;

  /**
   * Whether the folder is a linked worktree, once git has said. Undefined
   * means it has not - either nothing has been read yet, or the folder is not
   * a repository at all, and both are worth asking again.
   */
  private worktree: boolean | undefined;

  /** Subscribe-once flags. Both handles are owned by `disposables`. */
  private following = false;

  private listening = false;

  private stopped = false;

  constructor(
    /**
     * Public because it is also the answer to "is a move needed": the panel
     * used to keep its own copy of this beside the watch, which is one field
     * to hold in step by hand and it already was not - the mirror outlived
     * the watch it described.
     */
    readonly folder: string,
    private readonly onChanged: (checkout: Checkout | undefined) => void
  ) {}

  /**
   * Read now and follow from here on. Called on every `ready`, not only the
   * first: a reloaded webview has forgotten the branch and only this side
   * still knows it, which is why the last answer is re-posted rather than
   * left to the dedupe - the same reason the handler beside this one re-posts
   * `activeFile`, `remote` and `device`.
   */
  start(): void {
    if (this.stopped) {
      return;
    }
    if (this.read) {
      this.onChanged(this.last);
    }
    void this.refresh();
    if (!this.following) {
      this.following = true;
      void this.follow();
    }
  }

  dispose(): void {
    this.stopped = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
    this.disposables = [];
  }

  /**
   * Everything in here is best-effort. A git extension that fails to activate,
   * or a future one whose `getAPI` throws, must leave the pill where it is -
   * an unhandled rejection in the extension host is not a better outcome than
   * a branch that stops following.
   */
  private async follow(): Promise<void> {
    try {
      const extension = vscode.extensions.getExtension<GitExports>('vscode.git');
      if (!extension) {
        return;
      }
      const exports = extension.isActive ? extension.exports : await extension.activate();
      if (this.stopped) {
        return;
      }
      const api = exports?.getAPI?.(1);
      if (!api) {
        return;
      }
      // A repository the extension has not opened yet answers null, which is
      // the ordinary case on a cold window - hence the second subscription,
      // and hence trying again from inside it rather than only once here.
      this.listen(api);
      if (this.listening) {
        return;
      }
      // Only until the repository this tab is in shows up. Left subscribed, it
      // cost a read for every unrelated repository the window discovered -
      // auto-detection scans subfolders and opened files - and held `api` and
      // this panel alive for as long as the tab.
      const opened = api.onDidOpenRepository?.(() => {
        this.listen(api);
        if (this.listening) {
          opened?.dispose();
          this.schedule();
        }
      });
      if (opened) {
        this.disposables.push(opened);
      }
    } catch {
      // Deliberately silent: see above.
    }
  }

  private listen(api: GitApi): void {
    if (this.stopped || this.listening) {
      return;
    }
    try {
      const repository = api.getRepository?.(vscode.Uri.file(this.folder));
      const listener = repository?.state?.onDidChange?.(() => this.schedule());
      if (listener) {
        this.listening = true;
        this.disposables.push(listener);
      }
    } catch {
      // As above.
    }
  }

  /** Coalesce a burst of status runs into one pair of git calls. */
  private schedule(): void {
    if (this.stopped || this.timer) {
      return;
    }
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.refresh();
    }, SETTLE_MS);
  }

  private async refresh(): Promise<void> {
    if (this.stopped) {
      return;
    }
    if (this.reading) {
      // Not dropped: a checkout that lands mid-read is exactly the one worth
      // having, and it would otherwise wait for the next status run.
      this.again = true;
      return;
    }
    this.reading = true;
    try {
      // Together, not one after the other. They are independent questions and
      // a process start is tens of milliseconds on Windows, so serialising
      // them doubled the wait for the pill's first paint. Outside a
      // repository the branch read is wasted - once, since without a
      // repository nothing subscribes and nothing schedules another.
      const [dirs, branch] = await Promise.all([
        // Whether the folder is a linked worktree cannot change while it is
        // open - `git worktree` does not convert a checkout in place - so it
        // is asked until it answers and then remembered. A folder that is not
        // a repository yet keeps asking, because `git init` is a thing.
        this.worktree === undefined ? this.git(DIRS_ARGS) : Promise.resolve(''),
        this.git(BRANCH_ARGS),
      ]);
      if (this.worktree === undefined) {
        // A non-zero exit is the answer for "not a repository", so it is not
        // logged and not retried - the pills simply stay off.
        this.worktree = dirs === undefined ? undefined : parseWorktree(dirs);
      }
      const worktree = this.worktree;
      // A detached HEAD exits 1 with no output, which is a branch of
      // undefined rather than a failure of the repository.
      const next: Checkout | undefined =
        worktree === undefined ? undefined : { branch: parseBranch(branch ?? ''), worktree };
      if (this.stopped) {
        return;
      }
      if (!this.read || !sameCheckout(this.last, next)) {
        this.read = true;
        this.last = next;
        this.onChanged(next);
      }
    } finally {
      this.reading = false;
      if (this.again && !this.stopped) {
        this.again = false;
        void this.refresh();
      }
    }
  }

  /** Undefined on any failure, which includes "not a repository" and a timeout. */
  private async git(args: readonly string[]): Promise<string | undefined> {
    // The shared runner, narrowed: git's own message is what the worktree
    // BUTTON shows a reader, and there is nowhere to show one here. A failure
    // is either "not a repository" or a detached HEAD, and both are answered
    // by drawing nothing.
    const answer = await runGit(this.folder, args, GIT_TIMEOUT_MS);
    return answer.ok ? answer.stdout : undefined;
  }
}
