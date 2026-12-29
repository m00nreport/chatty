/**
 * The panel's keys, for the two things the microphone wants of them: the key
 * held to dictate, and choosing which key that is.
 *
 * On the window and in the capture phase, both of them. The key has to work
 * wherever in the panel the focus is, and a key that is the microphone's must
 * not reach the message box or VS Code as well: VS Code hears a panel's keys
 * from a listener of its own on this same window. The rules are in
 * `holdToTalk.ts`, which is pure.
 */
import { useEffect, useRef } from 'react';
import type { DictationFrameState } from '../../../../src/types';
import { KEY } from '../../keys';
import { NO_HOLD, holdKeyFrom, holdStep } from '../../holdToTalk';
import type { HoldAction, HoldEvent } from '../../holdToTalk';

function take(event: KeyboardEvent): void {
  event.preventDefault();
  event.stopImmediatePropagation();
}

/** Follow the key while `key` says there is one. */
export function useHoldToTalk({
  key,
  mic,
  onAction,
}: {
  key: ReadonlySet<string> | undefined;
  mic: DictationFrameState;
  onAction: (action: HoldAction) => void;
}): void {
  const hold = useRef(NO_HOLD);
  // Read when a key moves, not when the listeners were made.
  const latest = useRef({ key, mic, onAction });
  latest.current = { key, mic, onAction };

  const step = useRef((event: HoldEvent, from?: KeyboardEvent) => {
    const next = holdStep(hold.current, event, latest.current.key);
    hold.current = next.hold;
    if (next.own && from) {
      take(from);
    }
    if (next.action) {
      latest.current.onAction(next.action);
    }
  }).current;

  useEffect(() => {
    const onDown = (event: KeyboardEvent) => {
      // AltGr is a Ctrl and an Alt that Windows does not report as either.
      const altGraph = event.getModifierState('AltGraph');
      step(
        {
          type: 'down',
          code: event.code,
          repeat: event.repeat,
          modifiers: {
            ctrl: event.ctrlKey || altGraph,
            alt: event.altKey || altGraph,
            shift: event.shiftKey,
            meta: event.metaKey,
          },
          mic: latest.current.mic,
        },
        event
      );
    };
    const onUp = (event: KeyboardEvent) => step({ type: 'up', code: event.code }, event);
    const onBlur = () => step({ type: 'blur' });
    window.addEventListener('keydown', onDown, true);
    window.addEventListener('keyup', onUp, true);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onDown, true);
      window.removeEventListener('keyup', onUp, true);
      window.removeEventListener('blur', onBlur);
    };
  }, [step]);

  useEffect(() => {
    step({ type: 'mic', mic });
  }, [mic, step]);
}

/**
 * While `active`, every key belongs to this: what is pressed together, up to
 * the first release, is the choice. `onKey` gets it as the setting stores it,
 * or nothing for keys that cannot be held (`holdKeyFrom`), and stays active
 * until told otherwise. Escape, a click or another window leaves it as it was.
 */
export function useKeyChoice({
  active,
  onKey,
  onCancel,
}: {
  active: boolean;
  onKey: (setting: string | undefined) => void;
  onCancel: () => void;
}): void {
  const latest = useRef({ onKey, onCancel });
  latest.current = { onKey, onCancel };

  useEffect(() => {
    if (!active) {
      return;
    }
    let pressed = new Set<string>();
    const cancel = () => latest.current.onCancel();
    const onDown = (event: KeyboardEvent) => {
      take(event);
      if (event.key === KEY.escape) {
        cancel();
      } else if (!event.repeat) {
        pressed.add(event.code);
      }
    };
    const onUp = (event: KeyboardEvent) => {
      // The release of the Enter that chose the row is not a choice of Enter.
      if (pressed.size === 0) {
        return;
      }
      take(event);
      const setting = holdKeyFrom(pressed);
      pressed = new Set();
      latest.current.onKey(setting);
    };
    window.addEventListener('keydown', onDown, true);
    window.addEventListener('keyup', onUp, true);
    window.addEventListener('mousedown', cancel, true);
    window.addEventListener('blur', cancel);
    return () => {
      window.removeEventListener('keydown', onDown, true);
      window.removeEventListener('keyup', onUp, true);
      window.removeEventListener('mousedown', cancel, true);
      window.removeEventListener('blur', cancel);
    };
  }, [active]);
}
