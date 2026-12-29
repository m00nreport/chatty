/**
 * The `claude rc` process, and the state a status bar draws from it.
 *
 * **Why a child process and not our own poll loop.** `claude rc` registers
 * this machine with claude.ai as a device and then waits for work: a
 * `+ New session` on the phone arrives here as a session it spawns locally.
 * Doing that ourselves would mean calling claude.ai endpoints no SDK declares,
 * with the user's own sign-in on every request. Spawning the unmodified binary and letting it
 * authenticate itself is the case the legal page allows in as many words, and
 * it adds no new reader of `~/.claude/.credentials.json`.
 *
 * **No `vscode` import here on purpose.** The half that can be checked
 * automatically is this one, so the launcher is injected and the whole class
 * runs in the unit suite against a fake child. Resolving the executable and
 * drawing the result are `index.ts`'s job.
 */
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { withDriveLetterCased } from '../filePaths/normalise';
import { logError } from '../log';
import { cliEnv } from '../telemetryEnv';
import { createBuffer, tail, write, type TerminalBuffer } from '../terminalOutput';
import { parseDeviceScreen, type DeviceStatus } from './parse';

/**
 * How many lines of its output to keep.
 *
 * The block it repaints is six. The rest is headroom for what it prints on the
 * way up - a spawn-mode line, a warning about a directory that is not a git
 * repository - so that an unexpected exit has something to quote.
 */
const SCREEN_LINES = 64;

/** Only what this needs of a child process, so a test can be one. */
export type Spawned = {
  stdout: { on(event: 'data', listener: (chunk: Buffer | string) => void): unknown } | null;
  stderr: { on(event: 'data', listener: (chunk: Buffer | string) => void): unknown } | null;
  once(event: 'exit', listener: (code: number | null, signal: string | null) => void): unknown;
  once(event: 'error', listener: (error: Error) => void): unknown;
  kill(): boolean;
};

export type Launcher = (executable: string, cwd: string) => Spawned;

/**
 * stdin is closed rather than piped, and that is a measurement.
 *
 * Run with stdin at /dev/null the command comes up and stays up - captured
 * 2026-08-30, `test/remoteDevice.test.ts` holds the bytes. A pipe would be no
 * better: `space` and `w` are raw-mode keypresses, so the QR code and the
 * spawn mode cannot be reached from here whatever stdin is, and an open pipe
 * only leaves the command waiting on something that will never come.
 */
export const liveLauncher: Launcher = (executable, cwd) =>
  spawn(executable, ['rc'], {
    cwd,
    // VS Code's telemetry switch, as every process here - `telemetryEnv.ts`.
    env: cliEnv(),
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });

/**
 * The drive letter, upper-cased, and the bug that makes one line worth a name.
 *
 * `Uri.fsPath` hands back a Windows path with a LOWER-case drive letter, and
 * the CLI keys its workspace-trust record on the path as a string. So the
 * folder the user already accepted from a terminal
 * (`C:/m00nsolutions/claude-code-companion`) and the one spawned from here
 * (`c:/…`) are two different projects to it, and the second has never been
 * trusted. Reported 2026-08-30: the device came up with `Workspace not
 * trusted. Please run claude in c:\…` while `claude rc` in a terminal, in that
 * same directory, was connected at the time. Both entries were in
 * `~/.claude.json`, one true and one false.
 *
 * Applied here rather than at the call site so that it holds for every caller,
 * and left as a no-op everywhere but Windows.
 *
 * Re-exported rather than defined: the rule itself now lives with the other
 * separator questions in `filePaths/normalise.ts`, which is where a fourth
 * site went looking for it. The name stays here because this file's callers
 * import it from here.
 */
export { withDriveLetterCased };

export declare interface RemoteDevice {
  on(event: 'status', listener: (status: DeviceStatus) => void): this;
}

/**
 * This machine, offered to the phone.
 *
 * One per window rather than per tab: the command registers a directory, and
 * a second one alongside it is a second device in the list on the phone.
 */
export class RemoteDevice extends EventEmitter {
  constructor(private readonly launch: Launcher = liveLauncher) {
    super();
  }

  private child: Spawned | undefined;
  private screen: TerminalBuffer = createBuffer(SCREEN_LINES);
  private state: DeviceStatus = { state: 'off' };
  /** Set by `stop`, so an exit can tell asked-for from unexpected. */
  private stopping = false;

  get status(): DeviceStatus {
    return { ...this.state };
  }

  get running(): boolean {
    return this.child !== undefined;
  }

  start(where: { executable: string; cwd: string }): void {
    if (this.child) {
      return;
    }
    // A fresh screen per run: what the last one said is not what this one is
    // doing, and its link points at a device that no longer exists.
    this.screen = createBuffer(SCREEN_LINES);
    this.stopping = false;
    this.setStatus({ state: 'connecting' });

    let child: Spawned;
    try {
      child = this.launch(where.executable, withDriveLetterCased(where.cwd));
    } catch (error) {
      logError('remote device: spawn failed', error);
      this.setStatus({ state: 'error', message: sentence(error) });
      return;
    }
    this.child = child;

    const read = (chunk: Buffer | string) => this.absorb(chunk);
    child.stdout?.on('data', read);
    // Into the same screen as stdout. This is one terminal from the command's
    // point of view, and a warning it writes to stderr belongs where the
    // reader is already looking.
    child.stderr?.on('data', read);

    child.once('error', (error: Error) => {
      logError('remote device', error);
      this.child = undefined;
      this.setStatus({ state: 'error', message: sentence(error) });
    });

    child.once('exit', (code: number | null, signal: string | null) => {
      this.child = undefined;
      if (this.stopping) {
        this.setStatus({ state: 'off' });
        return;
      }
      // Not restarted. Every run of this command registers a NEW device, so a
      // loop that retried on its own would fill the list on the phone with
      // machines that are all this one.
      this.setStatus({ state: 'error', message: this.exitMessage(code, signal) });
    });
  }

  /**
   * Ask it to stop, and say so at once rather than when it goes.
   *
   * **The device may take a minute to leave the list on the phone.** On
   * Windows there is no clean exit to give the command: `kill()` ends the
   * process at once whatever signal is named.
   */
  stop(): void {
    // Off with nothing kept. The link and the id belong to a device that is
    // being taken down, and showing them beside the word off is an offer to
    // click something that is on its way out. Unguarded: `setStatus` already
    // ignores a status equal to the current one, so nothing running and an
    // error left on screen are both handled by the same line.
    this.setStatus({ state: 'off' });
    if (!this.child) {
      return;
    }
    // Before the kill, not after: `kill()` can bring the exit synchronously,
    // and the exit handler reads this to tell asked-for from unexpected.
    this.stopping = true;
    try {
      this.child.kill();
    } catch (error) {
      logError('remote device: stop failed', error);
    }
  }

  dispose(): void {
    this.stop();
    this.removeAllListeners();
  }

  /**
   * A chunk of its output, merged into what is already known.
   *
   * Merged rather than replaced: the command repaints its block, so a read
   * that lands mid-repaint sees a headline with no link under it yet, and
   * replacing would blank the link between one frame and the next.
   */
  private absorb(chunk: Buffer | string): void {
    write(this.screen, typeof chunk === 'string' ? chunk : chunk.toString('utf8'));
    if (this.stopping || !this.child) {
      return;
    }
    this.setStatus({ ...this.state, ...parseDeviceScreen(tail(this.screen, SCREEN_LINES)) });
  }

  private exitMessage(code: number | null, signal: string | null): string {
    const how = signal ? `signal ${signal}` : `exit ${code ?? 'unknown'}`;
    const last = tail(this.screen, SCREEN_LINES)
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .pop();
    return last
      ? `Disconnected unexpectedly (${how}). Last line: ${last}`
      : `Disconnected unexpectedly (${how}).`;
  }

  private setStatus(next: DeviceStatus): void {
    // A chunk arrives for every repaint and most of them say what the last one
    // said. Comparing here keeps the status bar from being rewritten a few
    // times a second for no visible difference.
    if (JSON.stringify(next) === JSON.stringify(this.state)) {
      return;
    }
    this.state = next;
    this.emit('status', this.status);
  }
}

function sentence(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
