/**
 * What `claude rc` says about itself, read off its own screen.
 *
 * The command has no machine-readable mode that we know of, and `claude rc
 * --help` does not print help, it starts the daemon. What there is instead is a small block of
 * text it repaints, captured here on 2026-08-30 with stdin closed:
 *
 *     ·|· Connecting · my-project · main
 *     ESC[1A ESC[J
 *     ·✔︎· Ready · my-project · main
 *         Capacity: 0/32 · New sessions will be created in the current directory
 *
 *     Code anywhere with the Claude mobile app or https://claude.ai/code?environment=env_…
 *     space to show QR code · w to toggle spawn mode
 *     ESC[6A ESC[J  <the same five lines again>
 *
 * Since CLI 2.1.288 the headline reads `Connected` rather than `Ready` - see
 * `TICK` for why that is not matched as a word.
 *
 * **It repaints by moving the cursor up and erasing**, never with a carriage
 * return, so the raw stream carries every intermediate state. Resolving that
 * is `terminalOutput.ts`'s job and not this file's - what arrives here is the
 * screen as it currently reads, and this turns it into a value.
 *
 * Pure, and the only part of the feature the unit suite can see: the rest is
 * a child process and a button in the composer, both of which need the
 * extension host.
 *
 * **Nothing here recognises a failure**, deliberately. No error output of this
 * command has ever been captured, so a regex for one would be invented rather
 * than measured, and it would be the kind of invention that looks right until
 * the day it matters. `error` is set by the process layer, which does not have
 * to guess: the child exited.
 */

export type DeviceState = 'off' | 'connecting' | 'connected' | 'error';

export type DeviceStatus = {
  state: DeviceState;
  /** The `env_…` id claude.ai and the phone know this machine by. */
  environmentId?: string;
  /** The claude.ai link that opens this machine. Shown and copied as written. */
  url?: string;
  /** Sessions running here against the ceiling it reported, e.g. 0 of 32. */
  capacity?: { used: number; max: number };
  /** The directory it registered, by name rather than by path. */
  folder?: string;
  branch?: string;
  /**
   * Where a session started from the phone will be created, in the command's
   * own words - "in the current directory", or whatever it says under the
   * other spawn mode.
   *
   * Quoted rather than classified because the spawn mode is the command's
   * setting and not ours: it is toggled with `w`, which needs a keypress this
   * process cannot send, so the only honest thing to do with the sentence is
   * repeat it.
   */
  sessions?: string;
  /** Why it is not connected. Shown as written, so keep it a sentence. */
  message?: string;
};

/**
 * The mark in front of the headline whenever the command is up - and the
 * headline itself is not a word to match.
 *
 * It was, until 2026-10-06: `Ready` meant connected, and CLI 2.1.288 never
 * says Ready. It attaches a session of its own at startup, so the headline is
 * `Connected` from the first frame, and in single-session mode it is that
 * session's title. The button sat at connecting for as long as the device was
 * up while the phone listed it. The tick is there in every up state seen;
 * Connecting is drawn behind a spinner.
 */
const TICK = '\u2714';

/** Drawn behind the spinner while it registers. */
const CONNECTING = 'Connecting';

/** The tick, with or without the variation selector the command adds. */
function isTick(field: string): boolean {
  return field.replace(/[\uFE0E\uFE0F]/g, '') === TICK;
}

/**
 * The link is the one thing here worth matching loosely.
 *
 * It is what a user clicks, so a change to the surrounding sentence must not
 * lose it - the id is taken from the URL rather than from a line of its own,
 * because there is no line of its own.
 */
const LINK = /(https:\/\/claude\.ai\/code\?environment=(env_[A-Za-z0-9_-]+))/;

const CAPACITY = /Capacity:\s*(\d+)\s*\/\s*(\d+)/;

/**
 * Everything the screen currently states, and nothing about what it does not.
 *
 * Partial on purpose: a first chunk arrives with the headline and no link, and
 * the caller merges rather than replaces, so a repaint that happens to be read
 * mid-block cannot blank a field that is still on screen.
 *
 * The separator is `·` (U+00B7), which the command uses between every field on
 * a line, so each line is read by splitting on it rather than by position -
 * the headline is preceded by a spinner or a tick, and neither is a fixed
 * width.
 */
export function parseDeviceScreen(screen: string): Partial<DeviceStatus> {
  const found: Partial<DeviceStatus> = {};
  for (const line of screen.split('\n')) {
    const fields = line
      .split('·')
      .map((field) => field.trim())
      .filter(Boolean);

    const tick = fields.findIndex(isTick);
    const connected = tick !== -1;
    const headline = connected ? tick + 1 : fields.indexOf(CONNECTING);
    if (headline !== -1) {
      found.state = connected ? 'connected' : 'connecting';
      // The two fields after it, when it has them. `Connecting` outside a
      // repository draws neither, and a folder with no branch draws one.
      if (fields[headline + 1]) {
        found.folder = fields[headline + 1];
      }
      if (fields[headline + 2]) {
        found.branch = fields[headline + 2];
      }
    }

    const capacity = CAPACITY.exec(line);
    if (capacity) {
      found.capacity = { used: Number(capacity[1]), max: Number(capacity[2]) };
      // The sentence sharing the line, when there is one. Taken as the last
      // field rather than the second, so an extra field appearing between
      // them moves the sentence rather than losing it.
      const sentence = fields[fields.length - 1];
      if (sentence && !CAPACITY.test(sentence)) {
        found.sessions = sentence;
      }
    }

    const link = LINK.exec(line);
    if (link) {
      found.url = link[1];
      found.environmentId = link[2];
    }
  }
  return found;
}
