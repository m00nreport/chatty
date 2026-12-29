/**
 * Whether there is a `claude` to run, and the moment there is.
 *
 * Installing it happens where this panel cannot see: a terminal, WinGet, the
 * Extensions view. So while it is missing the disk is looked at every couple of
 * seconds, and the tab carries on by itself whichever way the copy arrived. A
 * look that finds nothing costs under a millisecond (see `resolved` in
 * `claudeBinary.ts`, and `slow` for the PATH where it would not), and there are
 * none at all once a copy is there.
 *
 * Nothing here imports `vscode`.
 */

export const CLAUDE_WATCH_MS = 2_000;

export class ClaudeWatch {
  private ticker: ReturnType<typeof setInterval> | undefined;
  /** The last look of the ticker's own found a copy. */
  private seen = false;

  constructor(
    private readonly host: { installed: () => boolean; missing: () => void; found: () => void }
  ) {}

  /** It was missing at the last look, and is being waited for. */
  get waiting(): boolean {
    return this.ticker !== undefined;
  }

  /** Look now, tell the host if that changed anything, and go on looking while there is none. Answers whether it is missing. */
  check(): boolean {
    if (this.host.installed()) {
      if (this.waiting) {
        this.stop();
        this.host.found();
      }
      return false;
    }
    if (!this.waiting) {
      this.ticker = setInterval(() => this.look(), CLAUDE_WATCH_MS);
      this.host.missing();
    }
    return true;
  }

  stop(): void {
    clearInterval(this.ticker);
    this.ticker = undefined;
    this.seen = false;
  }

  /**
   * Found on two looks in a row, not one: a copy of several hundred megabytes is
   * on disk under its name before all of it is, and starting that one fails.
   */
  private look(): void {
    const there = this.host.installed();
    if (there && this.seen) {
      this.check();
      return;
    }
    this.seen = there;
  }
}
