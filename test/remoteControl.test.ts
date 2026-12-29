import { describe, it, expect, vi } from 'vitest';
import { RemoteControl, type RemoteStatus } from '../src/sessionManager/remoteControl';

/**
 * Remote Control, hosted by the CLI rather than by this extension.
 *
 * The CLI does it under its own login: the SDK's `enableRemoteControl` sends
 * it a `remote_control` control request. Measured with the owner on the phone
 * on 2026-10-13 (`scripts/probe-cli-remote-control.mjs --live`): prompts, a permission
 * answered remotely, Stop and a model switch all work through it.
 *
 * What is left on this side is small and is all here: when to ask, under what
 * name, what to tell the button, and asking again when the CLI is replaced.
 */

/** A CLI that answers `remote_control` the way the measured one did. */
function fakeHost(answer: unknown = { session_url: 'https://claude.ai/code/session_1', bridge_session_id: 'cse_1' }) {
  return { enableRemoteControl: vi.fn().mockResolvedValue(answer) };
}

function watch() {
  const seen: RemoteStatus[] = [];
  const remote = new RemoteControl((status) => seen.push(status));
  return { remote, seen, last: () => seen[seen.length - 1] };
}

describe('switching it on', () => {
  it('asks the running CLI to host it, under the session name', async () => {
    const host = fakeHost();
    const { remote, seen, last } = watch();
    await remote.attach(host);
    await remote.turnOn('Fix the upload spike');

    expect(host.enableRemoteControl).toHaveBeenCalledWith(true, 'Fix the upload spike');
    expect(seen[0].state).toBe('connecting');
    expect(last()).toEqual({ state: 'connected', sessionId: 'cse_1' });
  });

  it('waits for a CLI when none is running, and connects to the first one', async () => {
    const host = fakeHost();
    const { remote, last } = watch();
    await remote.turnOn('Fix the upload spike');
    expect(last().state).toBe('connecting');

    await remote.attach(host);
    expect(host.enableRemoteControl).toHaveBeenCalledWith(true, 'Fix the upload spike');
    expect(last().state).toBe('connected');
  });

  it('leaves a CLI alone when nobody asked', async () => {
    const host = fakeHost();
    const { remote, seen } = watch();
    await remote.attach(host);

    expect(host.enableRemoteControl).not.toHaveBeenCalled();
    expect(seen).toEqual([]);
  });

  it('reattaches to the session it had before a window reload', async () => {
    const host = fakeHost({ bridge_session_id: 'cse_9' });
    const { remote } = watch();
    await remote.attach(host);
    await remote.turnOn('Fix the upload spike', 'cse_9');

    expect(host.enableRemoteControl).toHaveBeenCalledWith(true, 'Fix the upload spike', {
      reattachSessionId: 'cse_9',
    });
  });
});

describe('a CLI that is replaced', () => {
  it('asks the new one to come back to the same claude.ai session', async () => {
    const first = fakeHost();
    const second = fakeHost();
    const { remote, last } = watch();
    await remote.attach(first);
    await remote.turnOn('Fix the upload spike');

    remote.detach();
    expect(last()).toEqual({ state: 'connecting', sessionId: 'cse_1' });

    await remote.attach(second);
    expect(second.enableRemoteControl).toHaveBeenCalledWith(true, 'Fix the upload spike', {
      reattachSessionId: 'cse_1',
    });
    expect(last().state).toBe('connected');
  });

  it('says nothing when it goes away while switched off', () => {
    const { remote, seen } = watch();
    remote.detach();
    expect(seen).toEqual([]);
  });
});

describe('switching it off', () => {
  it('turns it off on the CLI and says so', async () => {
    const host = fakeHost();
    const { remote, last } = watch();
    await remote.attach(host);
    await remote.turnOn('Fix the upload spike');
    await remote.turnOff();

    expect(host.enableRemoteControl).toHaveBeenLastCalledWith(false);
    expect(last()).toEqual({ state: 'off' });
  });

  it('undoes a connect that was still on its way when the switch went off', async () => {
    let answer: (value: unknown) => void = () => undefined;
    const host = {
      enableRemoteControl: vi
        .fn()
        .mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
        .mockResolvedValue(undefined),
    };
    const { remote, seen } = watch();
    await remote.attach(host);
    const connecting = remote.turnOn('Fix the upload spike');
    await remote.turnOff();
    answer({ bridge_session_id: 'cse_late' });
    await connecting;

    expect(host.enableRemoteControl).toHaveBeenLastCalledWith(false);
    expect(seen[seen.length - 1]).toEqual({ state: 'off' });
    expect(seen.some((status) => status.state === 'connected')).toBe(false);
  });
});

describe('when it cannot', () => {
  it('reports a refusal as a sentence rather than throwing', async () => {
    const host = { enableRemoteControl: vi.fn().mockRejectedValue(new Error('Remote Control is disabled by your organization.')) };
    const { remote, last } = watch();
    await remote.attach(host);
    await remote.turnOn('Fix the upload spike');

    expect(last()).toEqual({ state: 'error', message: 'Remote Control is disabled by your organization.' });
  });

  it('says so when the Claude Code it runs is too old to host it', async () => {
    const { remote, last } = watch();
    await remote.attach({});
    await remote.turnOn('Fix the upload spike');

    expect(last().state).toBe('error');
    expect(last().message).toMatch(/update Claude Code/i);
  });
});

describe('what the CLI reports about the connection', () => {
  const bridge = (state: string, detail?: string) => ({
    type: 'system',
    subtype: 'bridge_state',
    state,
    ...(detail ? { detail } : {}),
  });

  it('shows a failure the CLI reports, in its own words', async () => {
    const { remote, last } = watch();
    await remote.attach(fakeHost());
    await remote.turnOn('Fix the upload spike');
    remote.noteFrame(bridge('failed', 'The session was archived on claude.ai.'));

    expect(last()).toEqual({
      state: 'error',
      sessionId: 'cse_1',
      message: 'The session was archived on claude.ai.',
    });
  });

  it('goes back to connected when the CLI says it is', async () => {
    const { remote, last } = watch();
    await remote.attach(fakeHost());
    await remote.turnOn('Fix the upload spike');
    remote.noteFrame(bridge('reconnecting'));
    expect(last()).toEqual({ state: 'connecting', sessionId: 'cse_1' });

    remote.noteFrame(bridge('connected'));
    expect(last()).toEqual({ state: 'connected', sessionId: 'cse_1' });
  });

  it('ignores it while switched off, and ignores every other frame', async () => {
    const { remote, seen } = watch();
    remote.noteFrame(bridge('connected'));
    remote.noteFrame({ type: 'assistant' });
    expect(seen).toEqual([]);
  });
});

describe('found in review', () => {
  it('does not ask a CLI that is already hosting it a second time', async () => {
    const host = fakeHost();
    const { remote } = watch();
    await remote.attach(host);
    await remote.turnOn('Fix the upload spike');
    await remote.turnOn('Fix the upload spike');

    expect(host.enableRemoteControl).toHaveBeenCalledTimes(1);
  });

  it('retries from an error back into the session it had', async () => {
    const host = fakeHost();
    const { remote } = watch();
    await remote.attach(host);
    await remote.turnOn('Fix the upload spike');
    remote.noteFrame({ type: 'system', subtype: 'bridge_state', state: 'failed', detail: 'Lost.' });
    await remote.turnOn('Fix the upload spike');

    expect(host.enableRemoteControl).toHaveBeenLastCalledWith(true, 'Fix the upload spike', {
      reattachSessionId: 'cse_1',
    });
  });

  it('says so when the CLI stopped, instead of connecting forever', async () => {
    const { remote, last } = watch();
    await remote.attach(fakeHost());
    await remote.turnOn('Fix the upload spike');
    remote.detach(true);

    expect(last().state).toBe('error');
    expect(last().sessionId).toBe('cse_1');
    expect(last().message).toMatch(/send a message/i);
  });

  it('keeps a failure the CLI reported while the switch was still on its way', async () => {
    let answer: (value: unknown) => void = () => undefined;
    const host = { enableRemoteControl: vi.fn(() => new Promise((resolve) => (answer = resolve))) };
    const { remote, last } = watch();
    await remote.attach(host);
    const connecting = remote.turnOn('Fix the upload spike');
    remote.noteFrame({ type: 'system', subtype: 'bridge_state', state: 'failed', detail: 'Lost.' });
    answer({ bridge_session_id: 'cse_1' });
    await connecting;

    expect(last()).toMatchObject({ state: 'error', message: 'Lost.' });
  });

  it('stays on when switched back on while the CLI was still switching it off', async () => {
    let release: (value: unknown) => void = () => undefined;
    const host = {
      enableRemoteControl: vi.fn((enabled: boolean) =>
        enabled
          ? Promise.resolve({ bridge_session_id: 'cse_1' })
          : new Promise((resolve) => (release = resolve))
      ),
    };
    const { remote, last } = watch();
    await remote.attach(host);
    await remote.turnOn('Fix the upload spike');
    const off = remote.turnOff();
    await remote.turnOn('Fix the upload spike');
    release(undefined);
    await off;

    expect(last()).toMatchObject({ state: 'connected' });
  });

  it('knows whether it is switched on', async () => {
    const { remote } = watch();
    expect(remote.isOn()).toBe(false);
    await remote.turnOn('Fix the upload spike');
    expect(remote.isOn()).toBe(true);
    await remote.turnOff();
    expect(remote.isOn()).toBe(false);
  });
});
