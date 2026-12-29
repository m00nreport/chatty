import { describe, it, expect } from 'vitest';
import {
  NO_HOLD,
  holdKeyFrom,
  holdKeyLabel,
  holdStep,
  parseHoldKey,
} from '../webview-ui/src/holdToTalk';
import type { Hold, HoldAction, HoldEvent } from '../webview-ui/src/holdToTalk';
import type { DictationFrameState } from '../src/types';

type Press =
  | { down: string; mic?: DictationFrameState; repeat?: boolean }
  | { up: string }
  | Exclude<HoldEvent, { code: string }>;

/**
 * Everything a run of events asks for, which of its keys it kept to itself, and
 * where it ends. The modifiers each press reports are the ones really down,
 * whatever the hold has recorded.
 */
function run(key: string | undefined, ...presses: Press[]): { actions: HoldAction[]; own: string[]; hold: Hold } {
  const keys = key === undefined ? undefined : new Set(key.split('+'));
  const really = new Set<string>();
  const some = (name: string) => [...really].some((code) => code.startsWith(name));
  let hold = NO_HOLD;
  const actions: HoldAction[] = [];
  const own: string[] = [];
  for (const press of presses) {
    let event: HoldEvent;
    if ('down' in press) {
      // Pressed again without a release between is the key repeating.
      const repeat = press.repeat ?? really.has(press.down);
      really.add(press.down);
      const modifiers = { ctrl: some('Control'), alt: some('Alt'), shift: some('Shift'), meta: some('Meta') };
      event = { type: 'down', code: press.down, repeat, modifiers, mic: press.mic ?? 'idle' };
    } else if ('up' in press) {
      really.delete(press.up);
      event = { type: 'up', code: press.up };
    } else {
      event = press;
    }
    const next = holdStep(hold, event, keys);
    hold = next.hold;
    if (next.action) {
      actions.push(next.action);
    }
    if (next.own) {
      own.push('down' in press ? `${press.down} down` : 'up' in press ? `${press.up} up` : '?');
    }
  }
  return { actions, own, hold };
}

const down = (code: string, mic?: DictationFrameState): Press => ({ down: code, ...(mic ? { mic } : {}) });
const up = (code: string): Press => ({ up: code });
const RIGHT = 'ControlRight';
const COMBO = 'ControlLeft+AltLeft+KeyV';
const combo = [down('ControlLeft'), down('AltLeft'), down('KeyV')];

describe('holding the key', () => {
  it('starts on the press and sends on the release', () => {
    expect(run(RIGHT, down(RIGHT)).actions).toEqual(['start']);
    expect(run(RIGHT, down(RIGHT), up(RIGHT))).toMatchObject({ actions: ['start', 'send'], hold: NO_HOLD });
  });

  it('tells the right Ctrl from the left', () => {
    expect(run(RIGHT, down('ControlLeft'), up('ControlLeft')).actions).toEqual([]);
  });

  it('does nothing while it is switched off', () => {
    expect(run(undefined, down(RIGHT), up(RIGHT)).actions).toEqual([]);
  });

  it('is one hold however often the key repeats', () => {
    expect(run('F8', down('F8'), down('F8'), down('F8'), up('F8')).actions).toEqual(['start', 'send']);
  });

  it('wants the whole combination, and ends on whichever part goes up first', () => {
    expect(run(COMBO, down('ControlLeft'), down('AltLeft')).actions).toEqual([]);
    expect(run(COMBO, ...combo, up('KeyV')).actions).toEqual(['start', 'send']);
    expect(run(COMBO, ...combo, up('ControlLeft')).actions).toEqual(['start', 'send']);
  });

  it('starts another only after every key is up', () => {
    const over = [...combo, up('KeyV')];
    expect(run(COMBO, ...over, down('KeyV')).actions).toEqual(['start', 'send']);
    expect(run(COMBO, ...over, up('ControlLeft'), up('AltLeft'), ...combo).actions).toEqual(['start', 'send', 'start']);
  });

  it('is not started by its key among others', () => {
    expect(run('F8', down('ShiftLeft'), down('F8'), up('F8')).actions).toEqual([]);
  });

  it('gives way when a modifier held alone turns out to be a shortcut', () => {
    // The right Ctrl and C: nothing is sent, and the C is still a copy.
    const { actions, own } = run(RIGHT, down(RIGHT), down('KeyC'), up('KeyC'), up(RIGHT));
    expect(actions).toEqual(['start', 'shortcut']);
    expect(own).not.toContain('KeyC down');
  });

  it('carries on when another key is touched during a key that is no modifier', () => {
    expect(run('F8', down('F8'), down('KeyA'), up('KeyA'), up('F8')).actions).toEqual(['start', 'send']);
  });

  it('ends on Cmd, the only release a Mac sends for a combination with it', () => {
    const { actions, hold } = run('MetaLeft+KeyJ', down('MetaLeft'), down('KeyJ'), up('MetaLeft'));
    expect(actions).toEqual(['start', 'send']);
    // J never says it went up. Left behind, it would block the next hold.
    expect(hold).toEqual(NO_HOLD);
  });

  it('forgets a modifier let go of in another window', () => {
    const stuck: Hold = { down: new Set(['AltLeft']), phase: 'off' };
    const modifiers = { ctrl: true, alt: false, shift: false, meta: false };
    const event: HoldEvent = { type: 'down', code: RIGHT, repeat: false, modifiers, mic: 'idle' };
    expect(holdStep(stuck, event, new Set([RIGHT])).action).toBe('start');
  });

  it('is not blocked by Caps Lock, which a Mac reports as down for as long as it is on', () => {
    expect(run('AltRight', down('CapsLock'), down('AltRight'), up('AltRight')).actions).toEqual(['start', 'send']);
  });

  it('is not started by a key that was already down when the panel got the focus', () => {
    expect(run('F8', { down: 'F8', repeat: true }, { down: 'F8', repeat: true }).actions).toEqual([]);
  });
});

describe('a hold and a microphone that is not free', () => {
  const idle: Press = { type: 'mic', mic: 'idle' };

  it('waits for the last message to finish, then starts', () => {
    expect(run(RIGHT, down(RIGHT, 'settling')).actions).toEqual([]);
    expect(run(RIGHT, down(RIGHT, 'settling'), idle, up(RIGHT)).actions).toEqual(['start', 'send']);
  });

  it('asks for nothing when let go before that', () => {
    expect(run(RIGHT, down(RIGHT, 'settling'), up(RIGHT), idle).actions).toEqual([]);
  });

  it('takes over a microphone switched on with a click', () => {
    expect(run(RIGHT, down(RIGHT, 'listening'), up(RIGHT)).actions).toEqual(['adopt', 'send']);
  });

  it('does not restart one that switched itself off while the key is down', () => {
    expect(run(RIGHT, down(RIGHT), { type: 'mic', mic: 'listening' }, idle, down(RIGHT)).actions).toEqual(['start']);
  });
});

describe('a hold that is not let go of', () => {
  it('stops without sending when the panel loses focus', () => {
    // The release will go to whatever took the focus.
    expect(run(RIGHT, down(RIGHT), { type: 'blur' })).toMatchObject({ actions: ['start', 'stop'], hold: NO_HOLD });
  });

  it.each(['Backspace', 'Escape'])('is cancelled by %s, once, and not started again under the same press', (code) => {
    const cancelled = [down(RIGHT), down(code), up(code)];
    expect(run(RIGHT, ...cancelled, down(RIGHT), up(RIGHT)).actions).toEqual(['start', 'cancel']);
    expect(run(RIGHT, ...cancelled, up(RIGHT), down(RIGHT)).actions).toEqual(['start', 'cancel', 'start']);
  });

  it('drops a hold still waiting for the microphone without a word to the host', () => {
    expect(run(RIGHT, down(RIGHT, 'settling'), down('Backspace'), { type: 'mic', mic: 'idle' }).actions).toEqual([]);
  });
});

describe('whose key event it is', () => {
  it('is the hold’s from the press that completes it to the last release', () => {
    const { own } = run(COMBO, ...combo, down('KeyV'), up('KeyV'), up('ControlLeft'), up('AltLeft'));
    // Ctrl and Alt on their way down could still have become any shortcut.
    expect(own).toEqual(['KeyV down', 'KeyV down', 'KeyV up', 'ControlLeft up', 'AltLeft up']);
  });

  it('is everybody’s otherwise', () => {
    expect(run(COMBO, down('ControlLeft'), down('KeyS'), up('KeyS'), up('ControlLeft')).own).toEqual([]);
    expect(run('F8', down('F8'), down('KeyC'), up('KeyC')).own).toEqual(['F8 down']);
    expect(run(COMBO, down('KeyV'), down('KeyV'), up('KeyV')).own).toEqual([]);
  });

  it('keeps the key that cancelled from deleting what is in the box, however long it is held', () => {
    const { own } = run(RIGHT, down(RIGHT), down('Backspace'), down('Backspace'), down('Backspace'));
    expect(own).toEqual(['ControlRight down', 'Backspace down', 'Backspace down', 'Backspace down']);
  });

  it('keeps a letter still repeating after Cmd went up out of the box', () => {
    const { own, actions } = run('MetaLeft+KeyJ', down('MetaLeft'), down('KeyJ'), up('MetaLeft'), down('KeyJ'));
    expect(actions).toEqual(['start', 'send']);
    expect(own).toEqual(['KeyJ down', 'MetaLeft up', 'KeyJ down']);
  });
});

describe('choosing the key', () => {
  const from = (...codes: string[]) => holdKeyFrom(new Set(codes));

  it('takes a modifier alone, a key that types nothing, or a combination', () => {
    expect(from('ControlRight')).toBe('ControlRight');
    expect(from('F8')).toBe('F8');
    expect(from('KeyV', 'AltLeft', 'ControlLeft')).toBe(COMBO);
  });

  it('refuses one that would write in the message box', () => {
    for (const code of ['KeyV', 'Space', 'Enter', 'Backspace', 'ArrowUp', 'Escape', 'F25']) {
      expect(from(code), code).toBeUndefined();
    }
    expect(from('ShiftLeft', 'KeyV')).toBeUndefined();
    expect(from('ControlLeft', 'KeyA', 'KeyB')).toBeUndefined();
    expect(from()).toBeUndefined();
  });

  it('falls back to a key this system has when the setting is empty or unusable', () => {
    expect([...parseHoldKey('', false)]).toEqual(['ControlRight']);
    expect([...parseHoldKey('', true)]).toEqual(['AltRight']);
    expect([...parseHoldKey('KeyV', false)]).toEqual(['ControlRight']);
    expect([...parseHoldKey(COMBO, true)]).toEqual(COMBO.split('+'));
  });

  it('names them the way the keyboard does', () => {
    const name = (setting: string, mac = false) => holdKeyLabel(parseHoldKey(setting, mac), mac);
    expect(name('')).toBe('Right Ctrl');
    expect(name('', true)).toBe('Right Option');
    expect(name(COMBO)).toBe('Ctrl + Alt + V');
    expect(name('MetaRight+Digit1', true)).toBe('Right Cmd + 1');
    expect(name('F12')).toBe('F12');
    expect(name('ScrollLock')).toBe('Scroll Lock');
  });
});
