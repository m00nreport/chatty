import { describe, it, expect } from 'vitest';
import { EventEmitter } from 'node:events';
import { resetLogSink, setLogSink } from '../src/log';
import { createBuffer, tail, write } from '../src/terminalOutput';
import { parseDeviceScreen } from '../src/remoteDevice/parse';
import { RemoteDevice, type Spawned } from '../src/remoteDevice/device';
import type { DeviceStatus } from '../src/remoteDevice/parse';

/**
 * Real bytes, not a mock of them.
 *
 * Captured 2026-08-30 by running `claude rc` in this repository with stdin
 * closed and a 15 second timeout - which is also the measurement that says the
 * command works with no tty at all, and therefore that a child process is the
 * right shape for the feature. 661 bytes, two repaints.
 *
 * The escapes are the point. `ESC[1A ESC[J` replaces the Connecting line with
 * the Ready one, and `ESC[6A ESC[J` redraws the whole block a second later; a
 * reader that only stripped escapes would see two Ready lines and two links.
 */
const CAPTURE =
  '\n·|· Connecting · my-repo · main\n' +
  '\u001b[1A\u001b[J·✔︎· Ready · my-repo · main\n' +
  '    Capacity: 0/32 · New sessions will be created in the current directory\n' +
  '\nCode anywhere with the Claude mobile app or ' +
  'https://claude.ai/code?environment=env_01ExampleDeviceForTheTests\n' +
  'space to show QR code · w to toggle spawn mode\n' +
  '\u001b[6A\u001b[J·✔︎· Ready · my-repo · main\n' +
  '    Capacity: 0/32 · New sessions will be created in the current directory\n' +
  '\nCode anywhere with the Claude mobile app or ' +
  'https://claude.ai/code?environment=env_01ExampleDeviceForTheTests\n' +
  'space to show QR code · w to toggle spawn mode\n';

/**
 * The same command a month on, and it never says Ready.
 *
 * Captured 2026-10-06 from CLI 2.1.288 in a folder nothing else was serving.
 * The command now attaches a session of its own at startup, so the headline
 * goes straight from Connecting to `Connected` - and in single-session mode it
 * is the session's title instead. A parser that knew the word Ready held the
 * button at connecting for as long as the device was up, while the phone
 * listed it. The tick in front of the headline is what did not change.
 */
const CAPTURE_2026_10 =
  '\n·|· Connecting · my-app · main\n' +
  '\u001b[1A\u001b[J·✔︎· Connected · my-app · main\n' +
  '    Capacity: 0/32 · New sessions will be created in the current directory\n' +
  '\nContinue coding in the Claude mobile app or ' +
  'https://claude.ai/code?environment=env_01ExampleDeviceOnAnotherDay\n' +
  'Or ask Claude to work in this folder from your projects on claude.ai\n' +
  'space to show QR code · w to toggle spawn mode\n' +
  '\u001b[7A\u001b[J·✔︎· Connected · my-app · main\n' +
  '    Capacity: 1/32 · New sessions will be created in the current directory\n' +
  '    \u001b]8;;https://claude.ai/code/session_01ExampleSessionForTests?from=cli\u0007' +
  'Attached\u001b]8;;\u0007\n' +
  '\nContinue coding in the Claude mobile app or ' +
  'https://claude.ai/code?environment=env_01ExampleDeviceOnAnotherDay\n' +
  'Or ask Claude to work in this folder from your projects on claude.ai\n' +
  'space to show QR code · w to toggle spawn mode\n';

/** What the process layer does: feed the stream in, read the screen back. */
function screenOf(chunks: string[]): string {
  const buffer = createBuffer(64);
  for (const chunk of chunks) {
    write(buffer, chunk);
  }
  return tail(buffer, 64);
}

function pieces(text: string, size: number): string[] {
  const out: string[] = [];
  for (let at = 0; at < text.length; at += size) {
    out.push(text.slice(at, at + size));
  }
  return out;
}

describe('the screen `claude rc` paints', () => {
  it('is one block after the repaints, not three', () => {
    const screen = screenOf([CAPTURE]);
    // The whole reason this goes through the terminal buffer rather than a
    // regex over the raw stream.
    expect(screen.match(/Ready/g)).toHaveLength(1);
    expect(screen.match(/environment=env_/g)).toHaveLength(1);
    expect(screen).not.toContain('Connecting');
  });

  it('reads the same when the stream arrives in pieces', () => {
    // A pipe delivers whatever the kernel had, so an escape sequence is split
    // across two chunks in ordinary use rather than exceptionally.
    expect(screenOf(pieces(CAPTURE, 7))).toBe(screenOf([CAPTURE]));
    expect(screenOf(pieces(CAPTURE, 30))).toBe(screenOf([CAPTURE]));
  });
});

describe('parseDeviceScreen', () => {
  it('reads everything the ready screen states', () => {
    expect(parseDeviceScreen(screenOf([CAPTURE]))).toEqual({
      state: 'connected',
      folder: 'my-repo',
      branch: 'main',
      capacity: { used: 0, max: 32 },
      url: 'https://claude.ai/code?environment=env_01ExampleDeviceForTheTests',
      environmentId: 'env_01ExampleDeviceForTheTests',
      sessions: 'New sessions will be created in the current directory',
    });
  });

  it('reads a screen whose headline is Connected rather than Ready', () => {
    expect(parseDeviceScreen(screenOf([CAPTURE_2026_10]))).toEqual({
      state: 'connected',
      folder: 'my-app',
      branch: 'main',
      capacity: { used: 1, max: 32 },
      url: 'https://claude.ai/code?environment=env_01ExampleDeviceOnAnotherDay',
      environmentId: 'env_01ExampleDeviceOnAnotherDay',
      sessions: 'New sessions will be created in the current directory',
    });
  });

  it('reads any headline behind the tick as connected', () => {
    // Single-session mode puts the session's title where the word goes.
    const titled = parseDeviceScreen('·✔︎· Fix the login form · repo · main');
    expect(titled.state).toBe('connected');
    expect(titled.folder).toBe('repo');
    expect(titled.branch).toBe('main');
  });

  it('reads the connecting line, which carries no link yet', () => {
    const first = parseDeviceScreen('·|· Connecting · my-repo · main');
    expect(first.state).toBe('connecting');
    expect(first.folder).toBe('my-repo');
    expect(first.branch).toBe('main');
    // Partial rather than blanked: the caller merges, so a field that has not
    // been printed yet must not arrive as undefined and overwrite one that has.
    expect('url' in first).toBe(false);
    expect('capacity' in first).toBe(false);
  });

  it('is not fooled by the spinner or the tick in front of the headline', () => {
    // Both are drawn before the word and neither is a fixed width, which is
    // why the line is read by splitting on the separator rather than by index.
    expect(parseDeviceScreen('·✔︎· Ready · repo · main').folder).toBe('repo');
    expect(parseDeviceScreen('·|· Connecting · repo · main').folder).toBe('repo');
  });

  it('keeps the capacity sentence as written', () => {
    const parsed = parseDeviceScreen('    Capacity: 3/32 · Anything it decides to say here');
    expect(parsed.capacity).toEqual({ used: 3, max: 32 });
    expect(parsed.sessions).toBe('Anything it decides to say here');
  });

  it('states nothing about a screen it does not recognise', () => {
    expect(parseDeviceScreen('')).toEqual({});
    expect(parseDeviceScreen('space to show QR code · w to toggle spawn mode')).toEqual({});
  });
});

/**
 * A child process that never starts.
 *
 * `kill` emits exit synchronously, which is what a terminate on Windows looks
 * like from here - there is no clean shutdown to wait for.
 */
class FakeChild extends EventEmitter {
  readonly stdout = new EventEmitter();
  readonly stderr = new EventEmitter();
  killed = false;

  kill(): boolean {
    this.killed = true;
    this.emit('exit', null, 'SIGTERM');
    return true;
  }
}

function deviceWithChild(): { device: RemoteDevice; child: FakeChild; seen: DeviceStatus[] } {
  const child = new FakeChild();
  const device = new RemoteDevice(() => child as unknown as Spawned);
  const seen: DeviceStatus[] = [];
  device.on('status', (status) => seen.push(status));
  device.start({ executable: 'claude', cwd: '/repo' });
  return { device, child, seen };
}

describe('the device process', () => {
  it('says it is connecting before the command has said anything', () => {
    const { device, seen } = deviceWithChild();
    expect(device.status).toEqual({ state: 'connecting' });
    expect(seen).toEqual([{ state: 'connecting' }]);
  });

  it('reaches ready off the command output, through the terminal buffer', () => {
    const { device, child } = deviceWithChild();
    child.stdout.emit('data', Buffer.from(CAPTURE, 'utf8'));
    expect(device.status.state).toBe('connected');
    expect(device.status.environmentId).toBe('env_01ExampleDeviceForTheTests');
    expect(device.status.capacity).toEqual({ used: 0, max: 32 });
  });

  it('keeps the link when a later chunk does not carry one', () => {
    const escape = String.fromCharCode(27);
    const { device, child } = deviceWithChild();
    child.stdout.emit('data', CAPTURE);
    // A repaint read mid-block: the headline is back, the link has not been
    // written yet. Replacing rather than merging would blank it here.
    child.stdout.emit('data', `${escape}[6A${escape}[J·✔︎· Ready · repo · other\n`);
    expect(device.status.url).toBe(
      'https://claude.ai/code?environment=env_01ExampleDeviceForTheTests'
    );
    expect(device.status.branch).toBe('other');
  });

  it('does not rewrite the status when a repaint says the same thing', () => {
    const { child, seen } = deviceWithChild();
    child.stdout.emit('data', CAPTURE);
    const after = seen.length;
    child.stdout.emit('data', CAPTURE);
    expect(seen.length).toBe(after);
  });

  it('reads stderr into the same screen', () => {
    const { device, child } = deviceWithChild();
    child.stderr.emit('data', CAPTURE);
    expect(device.status.state).toBe('connected');
  });

  it('turns an exit nobody asked for into an error that quotes the last line', () => {
    const { device, child } = deviceWithChild();
    child.stdout.emit('data', 'Something went wrong\n');
    child.emit('exit', 1, null);
    expect(device.status.state).toBe('error');
    expect(device.status.message).toContain('exit 1');
    expect(device.status.message).toContain('Something went wrong');
    expect(device.running).toBe(false);
  });

  it('goes off when asked, and the exit that follows is not an error', () => {
    const { device, child, seen } = deviceWithChild();
    child.stdout.emit('data', CAPTURE);
    device.stop();
    expect(child.killed).toBe(true);
    expect(device.status).toEqual({ state: 'off' });
    expect(seen.map((status) => status.state)).toEqual(['connecting', 'connected', 'off']);
  });

  it('starts once however many times it is asked', () => {
    let launches = 0;
    const child = new FakeChild();
    const device = new RemoteDevice(() => {
      launches += 1;
      return child as unknown as Spawned;
    });
    device.start({ executable: 'claude', cwd: '/repo' });
    device.start({ executable: 'claude', cwd: '/repo' });
    expect(launches).toBe(1);
  });

  it('reports a spawn that throws rather than taking the window with it', () => {
    // The failure is logged, and the log sink prints. Swallowed here so a
    // green run does not carry a stack trace that reads like a broken test.
    setLogSink(() => {});
    const device = new RemoteDevice(() => {
      throw new Error('ENOENT');
    });
    device.start({ executable: 'nowhere', cwd: '/repo' });
    resetLogSink();
    expect(device.status).toEqual({ state: 'error', message: 'ENOENT' });
  });
});

describe('the directory the command is started in', () => {
  function cwdSeenBy(cwd: string): string[] {
    const seen: string[] = [];
    const device = new RemoteDevice((_executable, started) => {
      seen.push(started);
      return new FakeChild() as unknown as Spawned;
    });
    device.start({ executable: 'claude', cwd });
    return seen;
  }

  it('carries an upper-case drive letter, whatever VS Code handed over', () => {
    // `Uri.fsPath` lower-cases it, and the CLI's workspace-trust record is
    // keyed on the path as a string - so `c:/repo` is a project the user has
    // never accepted even when `C:/repo` is one they use every day. Reported
    // 2026-08-30 as a device that came up saying "Workspace not trusted"
    // while a terminal in that same directory was connected.
    expect(cwdSeenBy('c:/m00nsolutions/claude-code-companion')).toEqual([
      'C:/m00nsolutions/claude-code-companion',
    ]);
  });

  it('leaves a path that is not a Windows one alone', () => {
    // The whole rule is two characters long and cannot match a posix path, so
    // a Mac keeps the directory it was given.
    expect(cwdSeenBy('/Users/someone/repo')).toEqual(['/Users/someone/repo']);
    expect(cwdSeenBy('C:/already/upper')).toEqual(['C:/already/upper']);
  });
});
