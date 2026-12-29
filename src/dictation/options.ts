/**
 * The microphone's menu, read out of the settings.
 *
 * Its own file, without `vscode`, so the reading can be tested: a settings
 * file holds whatever was typed into it, and the language can come from the
 * repository's own `.vscode/settings.json`. What leaves here is always
 * something the panel can draw.
 */
import type { DictationLanguage, DictationOptions } from '../types';
import { configuredLanguage } from './language';

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/** A contributed setting with a list, as `package.json` holds it. */
type ListSetting = { enum?: string[]; enumItemLabels?: string[]; enumDescriptions?: string[] };
type Manifest = {
  contributes?: { configuration?: { properties?: Record<string, ListSetting> }[] };
};

/**
 * The languages the setting offers, by the names it gives them.
 *
 * Out of the manifest rather than from the panel's own `Intl`: the Chromium in
 * VS Code carries no name for twelve of them, Kabyle and Luo among them
 * (measured 2026-12-28 on 1.151), and the menu would have shown bare codes.
 */
export function offeredLanguages(manifest: Manifest): DictationLanguage[] {
  const setting = (manifest.contributes?.configuration ?? [])
    .map((block) => block.properties?.['claudeCodeCompanion.dictationLanguage'])
    .find(Boolean);
  return (setting?.enum ?? []).map((code, index) => {
    const label = setting?.enumItemLabels?.[index] ?? code;
    const listed = label.endsWith(` (${code})`);
    return {
      code,
      name: listed ? label.slice(0, -` (${code})`.length) : label,
      // What the language calls itself. The rows that are not one language
      // have a sentence in that place instead.
      ...(listed && setting?.enumDescriptions?.[index] ? { own: setting.enumDescriptions[index] } : {}),
    };
  });
}

export function readDictationOptions(read: (option: keyof DictationOptions) => unknown): DictationOptions {
  return {
    device: text(read('device')),
    language: configuredLanguage(text(read('language'))),
    hold: read('hold') === true,
    holdKey: text(read('holdKey')),
  };
}
