/**
 * The microphone, inside the input rather than beside Send.
 *
 * Its own file because where it SITS is the point of it. It used to stand in
 * the button row, and Stop appears in that row the moment a turn starts -
 * arriving in the gap immediately beside it. A near miss on a toggle is
 * nothing; a near miss that interrupts the turn is not, and the owner hit it
 * within minutes of using dictation for real.
 *
 * So it lives in the top-right corner of the textarea now, and the corner is
 * chosen rather than incidental: the composer is pinned to the bottom of the
 * panel and grows upward, so an icon anchored to the TOP of the input rides up
 * as the draft gets longer and away from the buttons. Anchored to the bottom it
 * would sit still, a few pixels above Stop - the same trap one floor up.
 *
 * Its options are on the right button, since the left one already means
 * something: `micMenu.ts` has the rows.
 */

import type { DictationLanguage, DictationOptions } from '../../../../src/types';
import { Pick } from '../Pick';
import { MicIcon } from '../icons';
import { onMac } from '../../keys';
import type { DictationState } from '../../session/panelState';
import { holdKeyLabel, parseHoldKey } from '../../holdToTalk';
import { micMenuOptions } from './micMenu';
import type { KeyChoice } from './micMenu';
import { useKeyChoice } from './useHoldToTalk';

type Props = {
  /**
   * Whether the Microphone switch in Settings is on.
   *
   * Held apart from `dictation.state` because they answer different questions
   * - may this machine dictate, and can it - and only the second one is worth
   * a round trip. This one is already in the panel, so the button appears and
   * goes on the click rather than on the answer to one.
   */
  offered: boolean;
  /**
   * The microphone. `unavailable` draws no button at all: an offer to dictate
   * that cannot dictate is worse than no offer.
   */
  dictation: DictationState;
  /** Already in the shape the tooltips splice in: ` (en-GB)`, or empty. */
  language: string;
  onDictate: (on: boolean) => void;
  options: DictationOptions;
  languages: readonly DictationLanguage[];
  /** The connected devices, once the host has named them. */
  microphones: readonly string[];
  onOptions: (change: Partial<DictationOptions>) => void;
  /** The menu opened: devices come and go, so they are asked for each time. */
  onReadMicrophones: () => void;
  /** Whether a key to hold is being chosen, which the composer has to know too. */
  keyChoice: KeyChoice;
  onKeyChoice: (choice: KeyChoice) => void;
};

export function MicButton({
  offered,
  dictation,
  language,
  onDictate,
  options,
  languages,
  microphones,
  onOptions,
  onReadMicrophones,
  keyChoice,
  onKeyChoice,
}: Props) {
  useKeyChoice({
    active: keyChoice !== 'no',
    onKey: (setting) => {
      if (setting !== undefined) {
        onOptions({ holdKey: setting });
      }
      onKeyChoice(setting === undefined ? 'refused' : 'no');
    },
    onCancel: () => onKeyChoice('no'),
  });

  if (!offered || dictation.state === 'unavailable') {
    return null;
  }
  // The microphone is already off and the endpoint owes the last words. The
  // button stops blinking at once, because the microphone really is off - but
  // it does not become a Dictate button yet: a press here would ask for a
  // second dictation the host refuses while it still holds this one, and the
  // click would do nothing whatever this said.
  //
  // `aria-disabled` rather than `disabled`, and the difference is the hint.
  // Chromium dispatches no pointer events for a disabled control, so the
  // tooltip explaining why the button is inert would be exactly the one that
  // never appears - `test/tooltipAnchors.test.ts` fails on it, and it failed
  // on this button first.
  const listening = dictation.state === 'listening';
  const settling = dictation.state === 'settling';
  const change = (value: string) => {
    if (value === 'hold') {
      onOptions({ hold: !options.hold });
    } else {
      onKeyChoice('waiting');
    }
  };
  const mac = onMac();
  const keyName = holdKeyLabel(parseHoldKey(options.holdKey, mac), mac);
  return (
    <Pick
      className="mic-pick"
      title="Dictation"
      value=""
      selected={options.hold ? ['hold'] : []}
      onChange={change}
      onOpen={onReadMicrophones}
      options={micMenuOptions({
        options,
        languages,
        microphones,
        mac,
        keyName,
        keyChoice,
        onChange: onOptions,
      })}
      trigger={({ open, toggle }) => (
        <button
          type="button"
          className={listening ? 'mic is-listening' : 'mic'}
          onClick={() => {
            if (!settling) {
              onDictate(!listening);
            }
          }}
          onContextMenu={(event) => {
            event.preventDefault();
            toggle();
          }}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-disabled={settling}
          aria-pressed={listening}
          aria-label={settling ? 'Finishing dictation' : listening ? 'Stop dictating' : 'Dictate'}
          data-tooltip={
            dictation.error ??
            (settling
              ? 'Catching the last words...'
              : listening
                ? `Listening${language}. Click to stop, Esc to cancel.`
                : `Dictate${language}. ${
                    options.hold ? `Hold ${keyName} to talk, let go to send. ` : ''
                  }Right-click for options.`)
          }
        >
          <MicIcon />
        </button>
      )}
    />
  );
}
