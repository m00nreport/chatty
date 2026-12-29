import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import * as path from 'node:path';
import { Worker } from 'node:worker_threads';

import { logError } from '../log';
import type { MicMessage, MicTask } from './micWorker';
import { SAMPLE_RATE } from './protocol';

/**
 * Where the audio comes from: PvRecorder, or a command-line recorder.
 *
 * Its own file because all three backends answer the same question - hand me
 * raw 16 kHz mono PCM - and because finding them is the half of dictation that
 * runs before anything is opened. `dictationAvailable` is what the panel asks
 * to decide whether the microphone button exists at all, and it must be cheap
 * and must never throw.
 */

/**
 * The builds of PvRecorder in the package, by the machine they run on. Named
 * the way the module names its own folders, and copied by `esbuild.js`.
 */
export const BUILDS: Readonly<Record<string, string>> = {
  'win32-x64': 'windows/amd64',
  'win32-arm64': 'windows/arm64',
  'darwin-x64': 'mac/x86_64',
  'darwin-arm64': 'mac/arm64',
  'linux-x64': 'linux/x86_64',
};

export const NO_RECORDER_MESSAGE = 'Nothing here can record from a microphone. Install sox (`rec`), then try again.';
export const MICROPHONE_FAILED_MESSAGE =
  'The microphone could not be opened. Check which input device is selected.';

/** Where to look, which only a test says: the bundle's own folder, and the PATH. */
export type RecorderSources = { root?: string; findCommand?: () => string | undefined };

/** The module's own thread, given one thing to do. */
function startWorker(root: string, task: MicTask): Worker {
  return new Worker(path.join(root, 'micWorker.js'), { workerData: task });
}

/**
 * The input devices, by the names the system gives them. Empty when the module
 * cannot say, and then the only choice there is, is the system's own.
 */
export function listMicrophones({ root = __dirname }: RecorderSources = {}): Promise<string[]> {
  const module = findMicrophone(root);
  if (!module) {
    return Promise.resolve([]);
  }
  return new Promise((resolve) => {
    const worker = startWorker(root, { module, list: true });
    worker.on('message', (message: MicMessage) => {
      if (message.type === 'devices') {
        resolve(message.names);
      } else if (message.type === 'failed') {
        logError('could not list the microphones', message.reason);
      }
    });
    worker.on('error', (error) => logError('could not list the microphones', error));
    // Last whatever happened, and a no-op after an answer.
    worker.on('exit', () => resolve([]));
  });
}

/** The module's folder beside this bundle, if it holds a build for this machine. */
export function findMicrophone(
  root = __dirname,
  machine = `${process.platform}-${process.arch}`
): string | undefined {
  const build = BUILDS[machine];
  const module = path.join(root, 'pvrecorder');
  return build && existsSync(path.join(module, 'lib', build, 'pv_recorder.node')) ? module : undefined;
}

/** `rec` from sox, or `arecord` from alsa. Either can stand in for the module. */
export function findRecorderCommand(): string | undefined {
  const which = process.platform === 'win32' ? 'where' : 'which';
  for (const command of ['rec', 'arecord']) {
    try {
      execFileSync(which, [command], { stdio: 'ignore' });
      return command;
    } catch {
      // Not on PATH. Try the next one.
    }
  }
  return undefined;
}

/** Whether dictation can run at all here - the panel hides the button if not. */
export function dictationAvailable({ root, findCommand = findRecorderCommand }: RecorderSources = {}): boolean {
  return findMicrophone(root) !== undefined || findCommand() !== undefined;
}

// Both vectors ask for the one format SAMPLE_RATE names, in each recorder's own
// spelling of it. The rate is read from there rather than written again, so the
// three cannot drift apart. PvRecorder has no such setting: 16 kHz is all it does.
const REC_ARGS = [
  '-q',
  '--buffer',
  '1024',
  '-t',
  'raw',
  '-r',
  String(SAMPLE_RATE),
  '-e',
  'signed',
  '-b',
  '16',
  '-c',
  '1',
  '-',
];
const ARECORD_ARGS = ['-q', '-f', 'S16_LE', '-r', String(SAMPLE_RATE), '-c', '1', '-t', 'raw'];

/** True once a chunk holds anything but silence. */
export function hasSignal(chunk: Buffer): boolean {
  for (let index = 0; index + 1 < chunk.length; index += 2) {
    if (chunk[index] !== 0 || chunk[index + 1] !== 0) {
      return true;
    }
  }
  return false;
}

type OnChunk = (chunk: Buffer) => void;
type OnError = (message: string) => void;

/**
 * A running microphone. `retarget` points it at another stream without
 * stopping it, which is how a Send, a pause and an edit hand the microphone
 * from one stream to the next - see `Dictation.handOver`. The errors move
 * with the audio, or a microphone that dies would tell a stream already gone.
 */
export type Recorder = {
  stop: () => void;
  retarget: (onChunk: OnChunk, onError: OnError) => void;
};

/** One backend at work: call it to stop it. */
type Backend = () => void;

function startModule(
  root: string,
  task: { module: string; device: string },
  onChunk: OnChunk,
  onFailed: () => void
): Backend {
  const worker = startWorker(root, task);
  let ended = false;
  const failed = (reason: unknown) => {
    if (!ended) {
      ended = true;
      logError('the microphone module failed', reason);
      onFailed();
    }
  };
  worker.on('message', (message: MicMessage) => {
    if (message.type === 'failed') {
      failed(message.reason);
    } else if (message.type === 'audio' && !ended) {
      onChunk(Buffer.from(message.pcm));
    }
  });
  worker.on('error', failed);
  // Ends by itself only after a stop or a failure, and by then this is spent.
  worker.on('exit', (code) => failed(`its thread ended with code ${code}`));
  return () => {
    if (ended) {
      return;
    }
    ended = true;
    // And never `terminate()`, however long it takes. Only the thread's own
    // code lets the device go, and ending it first would leave the microphone
    // open with nobody to close it. A call stuck in the module is not something
    // `terminate()` could interrupt either; the thread ends when it returns.
    worker.postMessage('stop');
  };
}

function startCommand(command: string, onChunk: OnChunk, onFailed: () => void): Backend {
  const child = spawn(command, command === 'rec' ? REC_ARGS : ARECORD_ARGS, {
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  let ended = false;
  child.stdout.on('data', (chunk: Buffer) => {
    if (!ended) {
      onChunk(chunk);
    }
  });
  child.on('error', (error) => {
    if (!ended) {
      ended = true;
      logError(`${command} could not be started`, error);
      onFailed();
    }
  });
  return () => {
    ended = true;
    child.kill();
  };
}

/**
 * Open the microphone. Throws only when nothing here can record; anything that
 * goes wrong later, opening the device included, arrives through `onError`,
 * once, because the device is opened on another thread.
 *
 * `device` is one of `listMicrophones`, or empty for the system's own - which
 * is all `rec` and `arecord` are asked for.
 */
export function startRecorder(
  onChunk: OnChunk,
  onError: OnError,
  { root = __dirname, findCommand = findRecorderCommand, device = '' }: RecorderSources & { device?: string } = {}
): Recorder {
  // Every backend reads its sinks through these, so they can be moved while
  // the audio keeps coming.
  let chunkSink = onChunk;
  let errorSink = onError;
  const hear: OnChunk = (chunk) => chunkSink(chunk);
  const fail = () => errorSink(MICROPHONE_FAILED_MESSAGE);

  const fallBack = (otherwise: () => void): Backend => {
    const command = findCommand();
    if (command) {
      return startCommand(command, hear, fail);
    }
    otherwise();
    return () => {};
  };

  const module = findMicrophone(root);
  let stop: Backend = module
    ? startModule(root, { module, device }, hear, () => {
        stop = fallBack(fail);
      })
    : fallBack(() => {
        throw new Error(NO_RECORDER_MESSAGE);
      });

  return {
    stop: () => stop(),
    retarget: (nextChunk, nextError) => {
      chunkSink = nextChunk;
      errorSink = nextError;
    },
  };
}
