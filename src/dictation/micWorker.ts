/**
 * The microphone's own thread.
 *
 * PvRecorder's `read()` returns a promise and still blocks: it calls the
 * native read on the thread it was called from, which waits there until a
 * frame has filled. Measured 2026-12-28 on the extension host's own thread,
 * that held the event loop for a whole frame at a time - 32ms on average, 57
 * at worst - and every extension in the window shares that loop. From here it
 * costs the host nothing.
 *
 * A bundle of its own, `dist/micWorker.js`: a worker is started from a file.
 */
import { parentPort, workerData } from 'node:worker_threads';

/** What this thread is started for: to record, or only to name the devices. */
export type MicTask = { module: string } & ({ device: string } | { list: true });

/** What this thread tells the one that started it. */
export type MicMessage =
  | { type: 'audio'; pcm: ArrayBuffer }
  | { type: 'devices'; names: string[] }
  | { type: 'failed'; reason: string };

/** The part of `@picovoice/pvrecorder-node` this uses. */
type PvRecorder = {
  start: () => void;
  read: () => Promise<Int16Array>;
  stop: () => void;
  release: () => void;
};
type PvRecorderModule = {
  PvRecorder: {
    new (frameLength: number, deviceIndex: number): PvRecorder;
    getAvailableDevices: () => string[];
  };
};

/** 32ms at 16 kHz, the module's own rate. */
const FRAME_LENGTH = 512;
/** The module's name for whatever the system's default input is. */
const DEFAULT_DEVICE = -1;

/**
 * A device is remembered by its name, because its number is only its place in
 * today's list. One that is not connected leaves the system's own: a headset
 * left at home should not switch dictation off.
 */
function deviceIndex(name: string, names: () => string[]): number {
  const index = name ? names().indexOf(name) : DEFAULT_DEVICE;
  return index < 0 ? DEFAULT_DEVICE : index;
}

async function run(task: MicTask, port: NonNullable<typeof parentPort>): Promise<void> {
  const say = (message: MicMessage, transfer: ArrayBuffer[] = []) => port.postMessage(message, transfer);
  let on = true;
  // The only thing ever said to this thread is to stop.
  port.once('message', () => {
    on = false;
  });

  let recorder: PvRecorder | undefined;
  try {
    // Found at runtime beside this bundle, so it is not a bundled import.
    const load = require as unknown as (id: string) => PvRecorderModule;
    const { PvRecorder } = load(task.module);
    if ('list' in task) {
      say({ type: 'devices', names: PvRecorder.getAvailableDevices() });
      port.close();
      return;
    }
    recorder = new PvRecorder(
      FRAME_LENGTH,
      deviceIndex(task.device, () => PvRecorder.getAvailableDevices())
    );
    recorder.start();
    while (on) {
      const pcm = (await recorder.read()).buffer as ArrayBuffer;
      say({ type: 'audio', pcm }, [pcm]);
    }
    recorder.stop();
  } catch (error) {
    say({ type: 'failed', reason: error instanceof Error ? (error.stack ?? error.message) : String(error) });
  }
  recorder?.release();
  port.close();
}

if (parentPort) {
  void run(workerData as MicTask, parentPort);
}
