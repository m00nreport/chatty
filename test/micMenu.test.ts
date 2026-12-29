import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { micMenuOptions } from '../webview-ui/src/components/Composer/micMenu';
import type { KeyChoice } from '../webview-ui/src/components/Composer/micMenu';
import { holdKeyLabel, parseHoldKey } from '../webview-ui/src/holdToTalk';
import { visibleEntries } from '../webview-ui/src/components/Pick/entries';
import { LANGUAGES, resolveLanguage } from '../src/dictation/language';
import { offeredLanguages, readDictationOptions } from '../src/dictation/options';
import type { DictationOptions } from '../src/types';

/** The real ones: what the menu offers is the manifest's list. */
const languages = offeredLanguages(JSON.parse(readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8')));
/** The panel's own list, in the order the manifest shows it: by name. */
const codes = languages.map(({ code }) => code).filter((code) => (LANGUAGES as readonly string[]).includes(code));

const OPTIONS: DictationOptions = { device: '', language: 'auto', hold: false, holdKey: '' };

function menu(
  options: Partial<DictationOptions> = {},
  { microphones = [] as string[], mac = false, keyChoice = 'no' as KeyChoice } = {}
) {
  const changes: Partial<DictationOptions>[] = [];
  const rows = micMenuOptions({
    options: { ...OPTIONS, ...options },
    languages,
    microphones,
    mac,
    keyName: holdKeyLabel(parseHoldKey(options.holdKey ?? '', mac), mac),
    keyChoice,
    onChange: (change) => changes.push(change),
  });
  return { changes, rows, row: (value: string) => rows.find((row) => row.value === value) };
}

describe('the microphone’s menu', () => {
  it('says what each thing is set to without being opened', () => {
    const { row } = menu({ device: 'Headset', language: 'uk', hold: true });
    expect(row('device')?.detail).toBe('Headset');
    expect(row('language')?.detail).toBe('Ukrainian');
    expect(row('key')?.detail).toBe('Right Ctrl');
    expect(menu({ hold: true }, { mac: true }).row('key')?.detail).toBe('Right Option');
  });

  it('offers the key only while holding is on', () => {
    expect(menu().row('key')).toBeUndefined();
    expect(menu({ hold: true }).row('key')?.action).toBe(true);
  });

  it('says what the Key row is waiting for', () => {
    expect(menu({ hold: true }, { keyChoice: 'waiting' }).row('key')?.detail).toBe('Press a key...');
    expect(menu({ hold: true }, { keyChoice: 'refused' }).row('key')?.detail).toContain('Try another');
  });

  it('lists the system’s own microphone first, then what is connected, each once', () => {
    const { row, changes } = menu({}, { microphones: ['Desk', 'Headset', 'Headset'] });
    const list = row('device')?.submenu;
    expect(list?.options.map((option) => option.value)).toEqual(['', 'Desk', 'Headset']);
    list?.onChange('Headset');
    expect(changes).toEqual([{ device: 'Headset' }]);
  });

  it('keeps a chosen microphone that is not connected on the list, and says so', () => {
    const list = menu({ device: 'Left at home' }, { microphones: ['Desk'] }).row('device')?.submenu;
    const absent = list?.options.find((option) => option.value === 'Left at home');
    expect(absent?.description).toContain('Not connected');
  });

  it('is drawn whatever the language says', () => {
    expect(menu({ language: 'not a code!' }).row('language')?.detail).toBe('not a code!');
  });

  it('offers the languages the setting does, by the same names', () => {
    const offered = menu().row('language')!.submenu!.options;
    // These two are VS Code's settings' to offer, and here only once chosen.
    const elsewhere = ['custom', 'multi'];
    expect(offered.map((option) => option.value)).toEqual(['auto', ...codes.filter((code) => code !== 'multi')]);
    for (const language of elsewhere) {
      const list = menu({ language }).row('language')!.submenu!.options;
      expect(list.map((option) => option.value)).toContain(language);
    }
    expect(offered[0].label).toBe('Same as VS Code');
  });

  it('finds a language by its name, by what it calls itself and by its code', () => {
    const { rows } = menu();
    const found = (query: string) =>
      visibleEntries({ options: rows, value: '', selected: [], openSub: 'language', query }).map(
        (entry) => entry.option.label
      );
    expect(found('ukr')).toEqual(['Ukrainian']);
    expect(found('Українська')).toEqual(['Ukrainian']);
    expect(found('zh-tw')).toEqual(['Chinese, Traditional']);
    expect(found('trad chin')).toEqual(['Chinese, Traditional']);
    expect(found('中文')).toContain('Chinese, Simplified');
    // Beginning that way first, and only then with it somewhere inside.
    expect(found('ch').slice(0, 2)).toEqual(['Chinese, Simplified', 'Chinese, Traditional']);
    expect(found('ch')).toContain('French');
    expect(found('  ')).toHaveLength(rows.find((row) => row.value === 'language')!.submenu!.options.length);
    expect(found('klingon')).toEqual([]);
  });
});

describe('the languages read out of the manifest', () => {
  it('gives every one a name, never its bare code', () => {
    // The panel cannot name them itself: VS Code's Chromium does not know twelve.
    const bare = languages.filter(({ code, name }) => !name || name === code || name.includes('('));
    expect(bare).toEqual([]);
    expect(languages.find(({ code }) => code === 'kab')).toEqual({ code: 'kab', name: 'Kabyle', own: 'Taqbaylit' });
  });

  it('does not take the sentence beside a row that is no language for its name', () => {
    expect(languages.find(({ code }) => code === 'auto')).toEqual({ code: 'auto', name: 'Same as VS Code' });
  });

  it('is empty rather than broken for a manifest without the setting', () => {
    expect(offeredLanguages({})).toEqual([]);
  });
});

describe('the menu read out of the settings', () => {
  const read = (settings: Record<string, unknown>) => readDictationOptions((option) => settings[option]);

  it('takes what is there', () => {
    const set = { device: 'Desk', language: 'uk', hold: true, holdKey: 'F8' };
    expect(read(set)).toEqual(set);
  });

  it('is the defaults for settings that are missing or of the wrong kind', () => {
    expect(read({})).toEqual(OPTIONS);
    expect(read({ device: 3, language: ['en'], hold: 'yes', holdKey: null })).toEqual(OPTIONS);
  });

  it('names the language really listened in when the setting is not one of the list', () => {
    // A repository can set this one, to anything.
    for (const language of ['not a code!', '<b>', 'zz', 'ru-RU', 'EN']) {
      expect(read({ language }).language, language).toBe(resolveLanguage({ configured: language }));
    }
    expect(read({ language: 'Auto' }).language).toBe('auto');
    expect(read({ language: 'custom' }).language).toBe('custom');
  });
});
