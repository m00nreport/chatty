/**
 * The microphone's own menu, as rows for `Pick`: which device, which language,
 * and the key to hold.
 *
 * Pure, so the unit suite can read what it offers. The languages and their
 * names are the host's.
 */
import type { DictationLanguage, DictationOptions } from '../../../../src/types';
import type { PickOption } from '../Pick';

/** What the Key row says while a key is being chosen: nothing, waiting, or refused. */
export type KeyChoice = 'no' | 'waiting' | 'refused';

const KEY_CHOICE_DETAIL: Record<Exclude<KeyChoice, 'no'>, string> = {
  waiting: 'Press a key...',
  refused: 'That one types. Try another',
};

/**
 * Two that are set in VS Code's settings and shown here only to someone who
 * has: a code has to be typed there, and `multi` reads like the safe choice
 * while it costs words in the language mostly spoken (measured in
 * `scripts/probe-deepgram-mixed.mjs`).
 */
const SET_ELSEWHERE = ['custom', 'multi'];

function languageOptions(current: string, languages: readonly DictationLanguage[]): PickOption[] {
  return languages
    .filter(({ code }) => code === current || !SET_ELSEWHERE.includes(code))
    .map(({ code, name, own }) => ({ value: code, label: name, find: `${own ?? ''} ${code}` }));
}

const SYSTEM_DEVICE = 'Same as system';

function deviceOptions(current: string, connected: readonly string[]): PickOption[] {
  return [
    { value: '', label: SYSTEM_DEVICE },
    // Two devices can share a name, and a name is all that is remembered.
    ...[...new Set(connected)].map((name) => ({ value: name, label: name })),
    ...(current && !connected.includes(current)
      ? [{ value: current, label: current, description: 'Not connected. The system one is used.' }]
      : []),
  ];
}

export function micMenuOptions({
  options,
  languages,
  microphones,
  mac,
  keyName,
  keyChoice,
  onChange,
}: {
  options: DictationOptions;
  languages: readonly DictationLanguage[];
  /** The connected devices; empty until the host has named them. */
  microphones: readonly string[];
  mac: boolean;
  /** What the key to hold is called. */
  keyName: string;
  keyChoice: KeyChoice;
  onChange: (change: Partial<DictationOptions>) => void;
}): PickOption[] {
  return [
    {
      value: 'device',
      label: 'Microphone',
      description: 'Which one to record from',
      detail: options.device || SYSTEM_DEVICE,
      submenu: {
        title: 'Microphone',
        value: options.device,
        onChange: (device) => onChange({ device }),
        options: deviceOptions(options.device, microphones),
      },
    },
    {
      value: 'language',
      label: 'Language',
      description: 'The language you speak',
      detail: languages.find(({ code }) => code === options.language)?.name ?? options.language,
      submenu: {
        title: 'Language',
        value: options.language,
        onChange: (language) => onChange({ language }),
        options: languageOptions(options.language, languages),
        search: 'Search languages',
      },
    },
    {
      value: 'hold',
      label: 'Hold to talk',
      description: `Hold a key to talk, let go to send. ${mac ? 'Delete' : 'Backspace'} cancels.`,
    },
    ...(options.hold
      ? [
          {
            value: 'key',
            label: 'Key',
            action: true,
            description: 'Click, then press the key you want to hold',
            detail:
              keyChoice === 'no' ? keyName : KEY_CHOICE_DETAIL[keyChoice],
          },
        ]
      : []),
  ];
}
