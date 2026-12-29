import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { buildSync } from 'esbuild';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import {
  BUILDS,
  MICROPHONE_FAILED_MESSAGE,
  NO_RECORDER_MESSAGE,
  dictationAvailable,
  findMicrophone,
  listMicrophones,
  startRecorder,
} from '../src/dictation/recorder';

/**
 * The microphone, up to the bytes it hands over.
 *
 * The worker here is the real one, compiled from its source, and only the
 * module it loads is a stand-in: what can go wrong is in the traffic between
 * the two threads, and a mocked worker would not have any.
 */

const MACHINE = `${process.platform}-${process.arch}`;
let worker: string;

beforeAll(() => {
  const built = buildSync({
    entryPoints: [path.join(__dirname, '..', 'src', 'dictation', 'micWorker.ts')],
    bundle: true,
    format: 'cjs',
    platform: 'node',
    write: false,
  });
  worker = built.outputFiles[0].text;
});

let root: string;
let released: string;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'chatty-mic-'));
  released = path.join(root, 'released');
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
});

/** A build folder holding the worker and a recorder module whose body is `source`. */
function plant(source: string): void {
  const module = path.join(root, 'pvrecorder');
  // Every build this extension ships, so the test passes on any of them.
  for (const build of Object.values(BUILDS)) {
    mkdirSync(path.join(module, 'lib', build), { recursive: true });
    writeFileSync(path.join(module, 'lib', build, 'pv_recorder.node'), '');
  }
  writeFileSync(path.join(module, 'index.js'), source);
  writeFileSync(path.join(root, 'micWorker.js'), worker);
}

/** Frames 1, 2, 3... every 5ms, and a file written when the device is let go. */
const working = (extra = '') => `
  class PvRecorder {
    static getAvailableDevices() { return ['Desk', 'Headset']; }
    constructor(length, device) { this.device = device; }
    start() { this.on = true; this.n = 0; }
    async read() {
      await new Promise((r) => setTimeout(r, 5));
      if (!this.on) throw new Error('read after stop');
      this.n += 1;
      ${extra}
      return Int16Array.from([this.n, -this.n]);
    }
    stop() { this.on = false; }
    release() { require('node:fs').writeFileSync(${JSON.stringify(released)}, ''); }
  }
  exports.PvRecorder = PvRecorder;`;

const until = async (what: () => boolean, ms = 3000) => {
  const end = Date.now() + ms;
  while (!what()) {
    if (Date.now() > end) {
      throw new Error('timed out waiting');
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

const noCommand = () => undefined;

describe('finding the microphone module', () => {
  it('finds the build for this machine beside the bundle', () => {
    plant(working());
    expect(findMicrophone(root, 'win32-x64')).toBe(path.join(root, 'pvrecorder'));
    expect(findMicrophone(root, 'darwin-arm64')).toBe(path.join(root, 'pvrecorder'));
  });

  it('answers nothing for a machine no build is shipped for', () => {
    plant(working());
    expect(findMicrophone(root, 'linux-arm64')).toBeUndefined();
    expect(findMicrophone(root, 'sunos-x64')).toBeUndefined();
  });

  it('answers nothing when the files are not there', () => {
    expect(findMicrophone(root, MACHINE)).toBeUndefined();
    expect(findMicrophone(path.join(root, 'nowhere'), MACHINE)).toBeUndefined();
  });

  it('offers dictation when either the module or a command can record', () => {
    expect(dictationAvailable({ root, findCommand: noCommand })).toBe(false);
    expect(dictationAvailable({ root, findCommand: () => 'rec' })).toBe(true);
    plant(working());
    expect(dictationAvailable({ root, findCommand: noCommand })).toBe(SHIPPED);
  });
});

// A machine no build is shipped for (Linux on ARM) records with `rec` or
// `arecord`, so there is no module here to start.
const SHIPPED = MACHINE in BUILDS;

describe.runIf(SHIPPED)('recording through the module', () => {
  it('hands over 16-bit little-endian samples, in order', async () => {
    plant(working());
    const chunks: Buffer[] = [];
    const recorder = startRecorder((chunk) => chunks.push(chunk), () => {}, { root, findCommand: noCommand });
    await until(() => chunks.length >= 3);
    recorder.stop();
    // The thread writes its last file as it goes; the folder is removed after.
    await until(() => existsSync(released));
    expect(chunks.slice(0, 3).map((chunk) => [chunk.readInt16LE(0), chunk.readInt16LE(2)])).toEqual([
      [1, -1],
      [2, -2],
      [3, -3],
    ]);
  });

  it('sends nothing after a stop, and lets the device go', async () => {
    plant(working());
    let count = 0;
    const errors: string[] = [];
    const recorder = startRecorder(() => (count += 1), (message) => errors.push(message), {
      root,
      findCommand: noCommand,
    });
    await until(() => count > 0);
    recorder.stop();
    const heard = count;
    await until(() => existsSync(released));
    expect(count).toBe(heard);
    // The read that was under way when it stopped is not a broken microphone.
    expect(errors).toEqual([]);
  });

  it('lets the device go when stopped before it has opened', async () => {
    plant(working());
    let count = 0;
    startRecorder(() => (count += 1), () => {}, { root, findCommand: noCommand }).stop();
    await until(() => existsSync(released));
    expect(count).toBe(0);
  });

  it('lets a device go that was slower to open than anybody would wait', async () => {
    // A headset changing its profile, or a Mac asking for permission. Ending
    // the thread would leave the device open with nobody to close it.
    plant(working().replace('start() {', 'start() { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2300);'));
    startRecorder(() => {}, () => {}, { root, findCommand: noCommand }).stop();
    await until(() => existsSync(released), 6000);
  }, 10000);

  it('moves the audio and the errors to the stream that takes over', async () => {
    plant(working('if (this.n === 20) throw new Error("unplugged");'));
    const first: string[] = [];
    const second: string[] = [];
    let moved = 0;
    const recorder = startRecorder(() => {}, (message) => first.push(message), { root, findCommand: noCommand });
    recorder.retarget(() => (moved += 1), (message) => second.push(message));
    await until(() => second.length > 0 && existsSync(released));
    expect(moved).toBeGreaterThan(0);
    expect(first).toEqual([]);
    expect(second).toEqual([MICROPHONE_FAILED_MESSAGE]);
  });

  it.each([
    ['cannot open the device', 'exports.PvRecorder = class { constructor() { throw new Error("no device"); } };'],
    ['cannot start', 'exports.PvRecorder = class { start() { throw new Error("busy"); } stop() {} release() {} };'],
    ['does not load', 'throw new Error("wrong architecture");'],
    ['ends its thread', 'process.exit(3);'],
  ])('says so once when the module %s', async (_, source) => {
    plant(source);
    const errors: string[] = [];
    startRecorder(() => {}, (message) => errors.push(message), { root, findCommand: noCommand });
    await until(() => errors.length > 0);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(errors).toEqual([MICROPHONE_FAILED_MESSAGE]);
  });

  it('reports a dead command too, when that is what stood in for the module', async () => {
    plant('throw new Error("wrong architecture");');
    const errors: string[] = [];
    startRecorder(() => {}, (message) => errors.push(message), {
      root,
      findCommand: () => path.join(root, 'no-such-recorder'),
    });
    await until(() => errors.length > 0);
    expect(errors).toEqual([MICROPHONE_FAILED_MESSAGE]);
  });

  it('refuses at once when nothing here can record', () => {
    expect(() => startRecorder(() => {}, () => {}, { root, findCommand: noCommand })).toThrow(NO_RECORDER_MESSAGE);
  });
});

describe.runIf(SHIPPED)('choosing the microphone', () => {
  /** The number of the device a recording opened, sent back as its samples. */
  async function opened(device?: string): Promise<number> {
    plant(working('return Int16Array.from([this.device]);'));
    const chunks: Buffer[] = [];
    const recorder = startRecorder((chunk) => chunks.push(chunk), () => {}, { root, findCommand: noCommand, device });
    await until(() => chunks.length > 0);
    recorder.stop();
    await until(() => existsSync(released));
    return chunks[0].readInt16LE(0);
  }

  it('names what is connected', async () => {
    plant(working());
    expect(await listMicrophones({ root })).toEqual(['Desk', 'Headset']);
  });

  it('names nothing when the module is missing or broken, rather than failing', async () => {
    expect(await listMicrophones({ root })).toEqual([]);
    plant('throw new Error("wrong architecture");');
    expect(await listMicrophones({ root })).toEqual([]);
  });

  it('opens the one asked for', async () => {
    expect(await opened('Headset')).toBe(1);
  });

  it('opens the system’s own when none is, or when it is not connected', async () => {
    expect(await opened()).toBe(-1);
    expect(await opened('Left at home')).toBe(-1);
  });
});

describe('what the package carries', () => {
  const dist = path.join(__dirname, '..', 'dist');

  it.each(Object.keys(BUILDS))(
    'has the module for %s after a build',
    (machine) => {
      // Fails after a version bump that moves the module's folders, which would
      // otherwise show only as a microphone button missing on that system.
      expect(findMicrophone(dist, machine), 'run "npm run build"').toBe(path.join(dist, 'pvrecorder'));
    }
  );

  it('has the licence the module asks to be copied with it', () => {
    expect(readFileSync(path.join(dist, 'pvrecorder', 'LICENSE'), 'utf8')).toContain('Apache License');
  });

  it('has the thread and the module named in the allowlist', () => {
    const allowed = readFileSync(path.join(__dirname, '..', '.vscodeignore'), 'utf8').split(/\r?\n/);
    expect(allowed).toContain('!dist/micWorker.js');
    expect(allowed).toContain('!dist/pvrecorder/**');
  });
});
