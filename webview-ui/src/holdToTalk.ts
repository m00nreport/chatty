/**
 * Hold a key to dictate, let it go to send.
 *
 * The panel listens for the key itself rather than through a VS Code
 * keybinding. A keybinding runs a command on the press and says nothing about
 * the release, and the key people want for this is a single one, such as the
 * right Ctrl. `KeyboardEvent.code` tells the two Ctrls apart. The price is that
 * it works only while the panel has the focus.
 */
import type { DictationFrameState } from '../../src/types';

export type Hold = {
  /** The keys down in this panel, by `KeyboardEvent.code`. */
  down: ReadonlySet<string>;
  /**
   * - `off`: nothing is held.
   * - `waiting`: held, but the last message is still catching its final words
   *   and the host takes one microphone at a time. It starts when that ends.
   * - `talking`: held, and the microphone is this hold's.
   * - `spent`: over, with some key still down. Nothing starts until all are up.
   */
  phase: 'off' | 'waiting' | 'talking' | 'spent';
};

export const NO_HOLD: Hold = { down: new Set(), phase: 'off' };

/** Which modifiers the event itself says are down. */
export type Modifiers = { ctrl: boolean; alt: boolean; shift: boolean; meta: boolean };

export type HoldEvent =
  | { type: 'down'; code: string; repeat: boolean; modifiers: Modifiers; mic: DictationFrameState }
  | { type: 'up'; code: string }
  /** The microphone's state changed. */
  | { type: 'mic'; mic: DictationFrameState }
  /** The panel lost focus, and with it the key's release. */
  | { type: 'blur' };

/**
 * - `start`: switch the microphone on.
 * - `adopt`: it was already on, switched on by a click; the hold ends it.
 * - `send`: the key went up.
 * - `stop`: switch it off and keep the words, unsent.
 * - `cancel`: switch it off and put the message box back as it was.
 * - `shortcut`: the key turned out to be part of one, so nothing was being
 *   dictated in the first place.
 */
export type HoldAction = 'start' | 'adopt' | 'send' | 'stop' | 'cancel' | 'shortcut';

type Step = {
  hold: Hold;
  action?: HoldAction;
  /** This key event is the hold's own, and nobody else's to act on. */
  own?: boolean;
};

/**
 * Pressed during a hold, these drop what was said. Two of them because Windows
 * keeps Ctrl and Escape for its Start menu, and Ctrl is the default key.
 */
const CANCEL: ReadonlySet<string> = new Set(['Backspace', 'Escape']);

/** One step of the hold. `key` is what to hold, or nothing while it is off. */
export function holdStep(hold: Hold, event: HoldEvent, key: ReadonlySet<string> | undefined): Step {
  const held = hold.phase === 'talking' || hold.phase === 'waiting';
  const ended = (action: HoldAction) => (hold.phase === 'talking' ? { action } : {});
  switch (event.type) {
    case 'down': {
      // Caps Lock is a state, not a key being held: a Mac sends its press when
      // the light goes on and its release only when it goes off.
      if (event.code === 'CapsLock') {
        return { hold };
      }
      const before = stillDown(hold.down, event.modifiers);
      const mine = key?.has(event.code) === true;
      if (before.has(event.code)) {
        // Repeating. After a cancel, the key that cancelled would otherwise go
        // on to delete what is in the message box.
        const own = hold.phase !== 'off' && (mine || (hold.phase === 'spent' && CANCEL.has(event.code)));
        return { hold: { ...hold, down: before }, own };
      }
      if (event.repeat) {
        // Pressed before the panel was looking, or let go of as far as it could
        // tell (see Cmd, below). Not a press, so it starts nothing.
        return { hold: { ...hold, down: before }, own: mine };
      }
      const down = new Set([...before, event.code]);
      if (held && CANCEL.has(event.code)) {
        return { hold: { down, phase: 'spent' }, own: true, ...ended('cancel') };
      }
      if (held && key && !mine && [...key].every(isModifier)) {
        // The right Ctrl and then C is a copy, not something being said.
        return { hold: { down, phase: 'spent' }, ...ended('shortcut') };
      }
      if (hold.phase !== 'off' || !key || !sameKeys(down, key)) {
        return { hold: { ...hold, down }, own: mine && hold.phase !== 'off' };
      }
      switch (event.mic) {
        case 'settling':
          return { hold: { down, phase: 'waiting' }, own: true };
        case 'listening':
          return { hold: { down, phase: 'talking' }, own: true, action: 'adopt' };
        default:
          return { hold: { down, phase: 'talking' }, own: true, action: 'start' };
      }
    }

    case 'up': {
      // A Mac sends no release for a key let go while Cmd is down, so once Cmd
      // is up nothing recorded before it can be trusted to be down still.
      const meta = event.code.startsWith('Meta');
      const down = new Set(meta ? [] : hold.down);
      down.delete(event.code);
      const own = key?.has(event.code) === true && hold.phase !== 'off';
      if (held && !meta && key && !key.has(event.code)) {
        return { hold: { ...hold, down } };
      }
      const over = held || hold.phase === 'spent';
      return { hold: { down, phase: over && down.size > 0 ? 'spent' : 'off' }, own, ...ended('send') };
    }

    case 'mic':
      return hold.phase === 'waiting' && event.mic !== 'settling'
        ? { hold: { ...hold, phase: 'talking' }, action: event.mic === 'listening' ? 'adopt' : 'start' }
        : { hold };

    case 'blur':
      // Nobody let go of the key, so nobody said to send.
      return { hold: NO_HOLD, ...ended('stop') };
  }
}

const MODIFIER = /^(Control|Alt|Shift|Meta)(Left|Right)$/;
const isModifier = (code: string) => MODIFIER.test(code);

/**
 * The recorded keys, less any modifier the event says is up. A release that
 * went to another window would otherwise leave its key down here for good, and
 * no hold would ever match again.
 */
function stillDown(down: ReadonlySet<string>, now: Modifiers): Set<string> {
  const up = (code: string) =>
    (code.startsWith('Control') && !now.ctrl) ||
    (code.startsWith('Alt') && !now.alt) ||
    (code.startsWith('Shift') && !now.shift) ||
    (code.startsWith('Meta') && !now.meta);
  return new Set([...down].filter((code) => !isModifier(code) || !up(code)));
}

function sameKeys(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  return left.size === right.size && [...left].every((code) => right.has(code));
}

/** A setting's value as the keys to hold. Empty is the default for this system. */
export function parseHoldKey(setting: string, mac: boolean): ReadonlySet<string> {
  const codes = setting.split('+').filter(Boolean);
  // A MacBook has no right Ctrl; the right Option is the key in its place.
  return new Set(holdKeyFrom(new Set(codes)) ? codes : [mac ? 'AltRight' : 'ControlRight']);
}

const ORDER = ['Control', 'Alt', 'Shift', 'Meta'];
const rank = (code: string) => (isModifier(code) ? ORDER.findIndex((name) => code.startsWith(name)) : ORDER.length);

/** Keys that put nothing in the message box and move nothing in it. */
const SILENT = /^(F([1-9]|1\d|2[0-4])|Pause|ScrollLock|Insert)$/;

/**
 * The keys pressed together, as the setting stores them - or nothing, when
 * holding them would write in the message box. A key that types is fine with
 * Ctrl, Alt or Cmd beside it.
 */
export function holdKeyFrom(codes: ReadonlySet<string>): string | undefined {
  const others = [...codes].filter((code) => !isModifier(code));
  const commanding = [...codes].some((code) => isModifier(code) && !code.startsWith('Shift'));
  if (
    codes.size === 0 ||
    others.length > 1 ||
    others.includes('Escape') ||
    !others.every((code) => commanding || SILENT.test(code))
  ) {
    return undefined;
  }
  return [...codes].sort((a, b) => rank(a) - rank(b)).join('+');
}

/** What the keys are called on the button and in its menu. */
export function holdKeyLabel(key: ReadonlySet<string>, mac: boolean): string {
  const alone = key.size === 1;
  return [...key].map((code) => keyName(code, mac, alone)).join(' + ');
}

function keyName(code: string, mac: boolean, alone: boolean): string {
  const modifier = MODIFIER.exec(code);
  if (modifier) {
    const names: Record<string, string> = {
      Control: 'Ctrl',
      Alt: mac ? 'Option' : 'Alt',
      Shift: 'Shift',
      Meta: mac ? 'Cmd' : 'Win',
    };
    // Which side matters when it is the whole key. The left one of a
    // combination is what everybody means by its plain name.
    return alone || modifier[2] === 'Right' ? `${modifier[2]} ${names[modifier[1]]}` : names[modifier[1]];
  }
  return code
    .replace(/^(Key|Digit)/, '')
    .replace(/([a-z])([A-Z0-9])/g, '$1 $2');
}
