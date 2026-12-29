/**
 * Whether the account this panel runs on is signed in, and the sign-in flow
 * for when it is not: `claude auth login` in a VS Code terminal, whose exit
 * code says how it went. See `signInThroughTerminal` for why it is a terminal.
 */

import { execFile } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import type { AccountInfo } from '@anthropic-ai/claude-agent-sdk';
import { cliEnv } from './telemetryEnv';

/**
 * What `claude auth status --json` answers. Only the field this panel reads: it
 * also names the account and its plan, and neither is kept.
 */
export type CliAuthStatus = { loggedIn: boolean };

/**
 * The banner text for a turn that failed for want of a sign-in.
 *
 * One text for a sign-in that ran out and for an account that never signed in
 * here, because the CLI tags both the same way. It said "has expired" to both
 * until 2026-12-28, and the second is everybody's first message.
 *
 * It does not name a terminal command any more. The button beside it does the
 * work, and an instruction the user cannot follow inside this panel was the
 * whole complaint. The CLI's own wording is already in the transcript, which
 * is why this does not repeat it.
 */
export const SIGNED_OUT_MESSAGE =
  'You are not signed in to Claude. Sign in to carry on.';

/**
 * `claude auth status --json`, parsed, or undefined when it could not be read.
 *
 * Undefined is deliberately NOT "signed out". The probe spawns a process, and
 * a process can fail for reasons that have nothing to do with the account -
 * the binary moved, the disk is busy, an antivirus held the exec. Treating
 * that as signed out would put a Sign in button under an error it cannot fix,
 * which is worse than the plain error it replaced.
 */
export function parseAuthStatus(raw: string): CliAuthStatus | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return undefined;
  }
  const status = parsed as Record<string, unknown>;
  // `loggedIn` missing is a shape this code does not understand, not a false.
  if (typeof status.loggedIn !== 'boolean') {
    return undefined;
  }
  return { loggedIn: status.loggedIn };
}

// Lives in a file of its own so the webview can import it too; re-exported so
// the host keeps one door for everything about signing in.
export { isAuthFailure } from './authFailure';

/** Runs the status subcommand. Injected so the suite never spawns anything. */
export type StatusRunner = (executable: string) => Promise<string>;

/**
 * What the status subcommand said. Signed out, it exits 1 and still prints its
 * answer, so only an empty output is a failure.
 */
export function statusOutput(error: Error | null, stdout: string): string {
  if (error && !stdout.trim()) {
    throw error;
  }
  return stdout;
}

const spawnStatus: StatusRunner = (executable) =>
  new Promise((resolve, reject) => {
    execFile(
      executable,
      ['auth', 'status', '--json'],
      // Generous, because a slow answer still beats a wrong one. What waits on
      // it is the wording of a banner, and a tab come back to after a sign-in
      // done somewhere else (`lookForSignIn`).
      // VS Code's telemetry switch, as every process here - `telemetryEnv.ts`.
      { timeout: 15000, windowsHide: true, env: cliEnv() },
      (error, stdout) => {
        try {
          resolve(statusOutput(error, stdout));
        } catch (failure) {
          reject(failure);
        }
      }
    );
  });

/**
 * Whether a session's CLI started with nobody signed in, from its own
 * `accountInfo()`.
 *
 * It costs nothing: the answer came with the handshake, 0ms against the 100 to
 * 330 of `claude auth status`. The CLI says it as a `tokenSource` of `none`;
 * a key, a token, a key helper and the other providers each read differently
 * (measured 2026-12-28, `scripts/probe-signed-out.mjs`). Anything else,
 * silence included, is not taken as signed out. It says what was true at the
 * start, so a later sign-in needs a new session to show here.
 */
export function startedSignedOut(account: AccountInfo | undefined): boolean {
  return (
    account?.tokenSource === 'none' && !account.apiKeySource && account.apiProvider === 'firstParty'
  );
}

/**
 * Is the account signed out right now?
 *
 * A process of its own, so asked only where that is already in doubt: after a
 * session has failed, and on coming back to a tab that started signed out. The
 * CLI refreshes an expiring token by itself, and what a session started with is
 * `startedSignedOut`, for free.
 */
export async function isSignedOut(
  executable: string | undefined,
  run: StatusRunner = spawnStatus
): Promise<boolean> {
  if (!executable) {
    return false;
  }
  try {
    return parseAuthStatus(await run(executable))?.loggedIn === false;
  } catch {
    return false;
  }
}

export const SIGN_IN_NOT_FINISHED_MESSAGE =
  'The sign-in terminal was closed before Claude Code was signed in. Press Sign in to try again.';

/** How long a login is left waiting; the message below says it in words. */
const GIVE_UP_MS = 10 * 60 * 1000;

export const SIGN_IN_TIMED_OUT_MESSAGE =
  'Still not signed in after ten minutes. Finish in the terminal, then press Sign in again.';

/**
 * The terminal a sign-in runs in, as much of it as the wait needs: when it
 * closes and with what exit code (none when the person closed it on a running
 * login), and a way to stop listening for that once the wait is over.
 */
export type SignInTerminal = { closed: Promise<number | undefined>; stopWatching(): void };

type SignInOutcome = { ok: true } | { ok: false; message: string };

type SignInRequest = { open: () => SignInTerminal; giveUp?: () => Promise<void> };

/** The login being waited on, if one is. See `signInThroughTerminal`. */
let loginUnderWay: Promise<SignInOutcome> | undefined;

/**
 * Sign in by running `claude auth login` in a terminal, and resolve once the
 * login process says it worked.
 *
 * One login at a time, whoever asks. The sign-in is the account's and every open
 * tab can offer the button, and a webview reloaded mid-wait forgets it pressed
 * it. A second caller therefore joins the wait and gets the same answer: two
 * terminals would race, and closing the spare one reports a failure on a login
 * that worked.
 *
 * In a terminal it is the person signing in to the unmodified binary
 * themselves, which is what Anthropic's rules allow
 * (https://code.claude.com/docs/en/legal-and-compliance), and the terminal also
 * takes a pasted code when no browser can call back.
 *
 * The terminal's process IS `claude auth login`, and its exit code is the
 * answer: 0 is taken as signed in and anything else as not (not yet seen on a
 * login that failed). VS Code disposes
 * the terminal the moment that process exits. NOT `claude auth status`, which
 * this asked until /code-review caught it the same day: that is taken to
 * report `loggedIn` whenever a token is on disk, expired or not (not measured,
 * `authFailure.ts`), so on the expired login this button exists for it said yes before the
 * person had done anything. The give-up is only for a login left waiting.
 */
export function signInThroughTerminal(request: SignInRequest): Promise<SignInOutcome> {
  loginUnderWay ??= waitForLogin(request).finally(() => {
    loginUnderWay = undefined;
  });
  return loginUnderWay;
}

async function waitForLogin({
  open,
  giveUp = () => sleep(GIVE_UP_MS),
}: SignInRequest): Promise<SignInOutcome> {
  const terminal = open();
  const gaveUp = Symbol('gave up');
  try {
    const code = await Promise.race([terminal.closed, giveUp().then(() => gaveUp)]);
    if (code === gaveUp) {
      return { ok: false, message: SIGN_IN_TIMED_OUT_MESSAGE };
    }
    return code === 0 ? { ok: true } : { ok: false, message: SIGN_IN_NOT_FINISHED_MESSAGE };
  } finally {
    terminal.stopWatching();
  }
}
