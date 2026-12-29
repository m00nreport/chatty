import { describe, it, expect, vi } from 'vitest';
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import {
  isAuthFailure,
  isSignedOut,
  parseAuthStatus,
  signInThroughTerminal,
  SIGNED_OUT_MESSAGE,
  startedSignedOut,
  statusOutput,
  SIGN_IN_NOT_FINISHED_MESSAGE,
  SIGN_IN_TIMED_OUT_MESSAGE,
} from '../src/claudeAuth';

/**
 * The sign-in path, and the one property it must never lose: a Sign in button
 * appears only when signing in is actually the answer.
 *
 * Everything here is about failing in the safe direction. The status probe
 * spawns a process on an error path, and a process fails for reasons that have
 * nothing to do with the account - so unreadable, unparseable and
 * absent-binary all have to read as "not signed out", leaving the plain error
 * the user already had. The opposite mistake is the expensive one: a button
 * offering to fix a problem it cannot fix, on top of the real message.
 */

const REAL_STATUS = JSON.stringify({
  loggedIn: true,
  authMethod: 'claude.ai',
  apiProvider: 'firstParty',
  analyticsDisabled: false,
  email: 'someone@example.com',
  orgId: '11111111-2222-4333-8444-555555555555',
  orgName: "someone@example.com's Organization",
  subscriptionType: 'max',
});

describe('parseAuthStatus', () => {
  it('reads whether it is signed in, and keeps nothing about the account', () => {
    // Verbatim shape from `claude auth status --json`, captured 2026-08-27 by
    // `scripts/probe-auth-surface.mjs`, with made-up values. Whole rather than
    // trimmed, because the extra keys are the point: the account's address and
    // plan are in the answer and must not go any further.
    expect(parseAuthStatus(REAL_STATUS)).toEqual({ loggedIn: true });
  });

  it('keeps a signed-out answer, with no optional fields to report', () => {
    expect(parseAuthStatus('{"loggedIn":false}')).toEqual({ loggedIn: false });
  });

  it('gives up rather than guessing, on anything it does not recognise', () => {
    // `loggedIn` missing is the one worth stating: a shape this code does not
    // understand must not collapse to `false`, or a CLI that renames the field
    // signs everybody out at once.
    for (const raw of ['', 'not json', 'null', '[]', '"hello"', '{}', '{"loggedIn":"yes"}']) {
      expect(parseAuthStatus(raw)).toBeUndefined();
    }
  });
});

describe('isAuthFailure', () => {
  /**
   * The frame an expired login produces. Not a thrown error and not a failed
   * session: the CLI answers the turn with an assistant message tagged
   * `authentication_failed`, and the turn then ends normally.
   */
  function assistant(error: string | undefined, parent: string | null = null): SDKMessage {
    return {
      type: 'assistant',
      message: {
        content: [
          {
            type: 'text',
            text: 'Failed to authenticate: OAuth session expired and could not be refreshed',
          },
        ],
      },
      parent_tool_use_id: parent,
      ...(error ? { error } : {}),
      uuid: '00000000-0000-4000-8000-000000000000',
      session_id: 'session',
    } as unknown as SDKMessage;
  }

  it('is true for the frame an expired login produces', () => {
    expect(isAuthFailure(assistant('authentication_failed'))).toBe(true);
  });

  it('is false for every other error the CLI tags an answer with', () => {
    // A sign-in cannot fix a rate limit or an outage, and a button offering
    // to is worse than the plain message.
    for (const error of ['rate_limit', 'billing_error', 'server_error', 'oauth_org_not_allowed']) {
      expect(isAuthFailure(assistant(error))).toBe(false);
    }
    expect(isAuthFailure(assistant(undefined))).toBe(false);
  });

  it('ignores a subagent, whose failure reaches the main thread anyway', () => {
    // Offering from a subagent's frame would clear `busy` mid-turn, while the
    // main thread is still running; its own next request fails the same way
    // and is the frame that ends the turn.
    expect(isAuthFailure(assistant('authentication_failed', 'toolu_1'))).toBe(false);
  });

  it('is false for frames that are not assistant messages', () => {
    const result = { type: 'result', subtype: 'success', is_error: true } as unknown as SDKMessage;
    expect(isAuthFailure(result)).toBe(false);
  });
});

// Measured 2026-12-28: signed out, `claude auth status --json` prints its answer
// AND exits 1. Taking the exit code for a failure threw the answer away, so
// `isSignedOut` could never say yes.
describe('what `claude auth status` printed', () => {
  const exited1 = new Error('Command failed: claude auth status --json');

  it('is its answer even when it exits with an error', () => {
    expect(statusOutput(exited1, '{"loggedIn":false}')).toBe('{"loggedIn":false}');
  });

  it('is a failure when it printed nothing', () => {
    expect(() => statusOutput(exited1, ' \n')).toThrow(exited1);
  });
});

describe('isSignedOut', () => {
  it('is true only when the CLI says so in as many words', async () => {
    expect(await isSignedOut('/claude', async () => '{"loggedIn":false}')).toBe(true);
  });

  it('is false while signed in', async () => {
    expect(await isSignedOut('/claude', async () => REAL_STATUS)).toBe(false);
  });

  it('is false when the probe throws, rather than blaming the account', async () => {
    expect(
      await isSignedOut('/claude', async () => {
        throw new Error('spawn ENOENT');
      })
    ).toBe(false);
  });

  it('is false when the answer cannot be parsed', async () => {
    expect(await isSignedOut('/claude', async () => 'Segmentation fault')).toBe(false);
  });

  it('is false with no binary to ask, and never spawns', async () => {
    const run = vi.fn();
    expect(await isSignedOut(undefined, run)).toBe(false);
    expect(run).not.toHaveBeenCalled();
  });
});

describe('the banner over an answer that was refused for want of a sign-in', () => {
  // The CLI tags both the same way: a login that ran out, and an account that
  // never signed in here (measured 2026-12-28 with an empty config folder: "Not
  // logged in"). So the banner says only what is true of both.
  it('does not tell someone who never signed in that a sign-in expired', () => {
    expect(SIGNED_OUT_MESSAGE).not.toMatch(/expired|again/i);
    expect(SIGNED_OUT_MESSAGE).toMatch(/sign in/i);
  });
});

// What `accountInfo()` said in each case, by `scripts/probe-signed-out.mjs`.
describe('a session that started with nobody signed in', () => {
  it('is told by the CLI naming no token and no key', () => {
    expect(startedSignedOut({ tokenSource: 'none', apiProvider: 'firstParty' })).toBe(true);
  });

  it('is not one with a login, a key, a token or another provider', () => {
    for (const account of [
      { email: 'someone@example.com', organization: 'Org', subscriptionType: 'max', apiProvider: 'firstParty' },
      { tokenSource: 'none', apiKeySource: 'ANTHROPIC_API_KEY', apiProvider: 'firstParty' },
      { tokenSource: 'ANTHROPIC_AUTH_TOKEN', apiProvider: 'firstParty' },
      { tokenSource: 'apiKeyHelper', apiKeySource: 'apiKeyHelper', apiProvider: 'firstParty' },
      { apiProvider: 'bedrock' },
      { apiProvider: 'vertex' },
      { tokenSource: 'none', apiProvider: 'gateway' },
    ] as const) {
      expect(startedSignedOut(account)).toBe(false);
    }
  });

  it('is not assumed from an answer that says nothing', () => {
    expect(startedSignedOut(undefined)).toBe(false);
    expect(startedSignedOut({})).toBe(false);
    expect(startedSignedOut({ apiProvider: 'firstParty' })).toBe(false);
  });
});

/**
 * Signing in, in a VS Code terminal running `claude auth login`.
 *
 * The person signs in to the unmodified binary themselves, and the terminal
 * also takes a pasted code when no browser can call back.
 */
describe('signInThroughTerminal', () => {
  /** A terminal whose `claude auth login` exits with `code` when closed. */
  function terminal() {
    let close: (code: number | undefined) => void = () => undefined;
    const closed = new Promise<number | undefined>((resolve) => (close = resolve));
    return { handle: { closed, stopWatching: vi.fn() }, close };
  }
  const never = () => new Promise<void>(() => {});

  // The login process's own exit is the answer, not `claude auth status`:
  // that is taken to report `loggedIn` whenever a token is on disk, expired or
  // not (not measured, `authFailure.ts`), so it said "signed in" before the person had done
  // anything - found by /code-review on 2026-10-13.
  it('is done when the login exits cleanly, and stops listening for the terminal', async () => {
    const { handle, close } = terminal();
    close(0);
    const result = await signInThroughTerminal({ open: () => handle, giveUp: never });
    expect(result).toEqual({ ok: true });
    expect(handle.stopWatching).toHaveBeenCalled();
  });

  it('is not done when the login failed or the terminal was closed on it', async () => {
    for (const code of [1, undefined]) {
      const { handle, close } = terminal();
      close(code);
      const result = await signInThroughTerminal({ open: () => handle, giveUp: never });
      expect(result).toEqual({ ok: false, message: SIGN_IN_NOT_FINISHED_MESSAGE });
    }
  });

  it('gives up once the wait for a login runs out', async () => {
    const { handle } = terminal();
    const result = await signInThroughTerminal({ open: () => handle, giveUp: async () => undefined });
    expect(result).toEqual({ ok: false, message: SIGN_IN_TIMED_OUT_MESSAGE });
    expect(handle.stopWatching).toHaveBeenCalled();
  });

  // Every open tab can offer the button, and the login is the account's. Two
  // terminals racing used to leave the second one saying "closed" in red while
  // the first had signed in perfectly well.
  it('opens one terminal however many tabs ask, and answers them all', async () => {
    const { handle, close } = terminal();
    const open = vi.fn(() => handle);
    const first = signInThroughTerminal({ open, giveUp: never });
    const second = signInThroughTerminal({ open, giveUp: never });
    close(0);
    expect(await first).toEqual({ ok: true });
    expect(await second).toEqual({ ok: true });
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('opens a new terminal once the last one has finished', async () => {
    const { handle, close } = terminal();
    close(1);
    await signInThroughTerminal({ open: () => handle, giveUp: never });
    const next = terminal();
    const open = vi.fn(() => next.handle);
    next.close(0);
    expect(await signInThroughTerminal({ open, giveUp: never })).toEqual({ ok: true });
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('opens a new terminal after one that could not be opened', async () => {
    const broken = () => {
      throw new Error('no terminal');
    };
    await expect(signInThroughTerminal({ open: broken, giveUp: never })).rejects.toThrow(
      'no terminal'
    );
    const { handle, close } = terminal();
    close(0);
    expect(await signInThroughTerminal({ open: () => handle, giveUp: never })).toEqual({
      ok: true,
    });
  });
});
