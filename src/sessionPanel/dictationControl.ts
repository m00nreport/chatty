/**
 * The microphone, from the panel's side: which language it listens in, and the
 * frames the button is drawn from.
 *
 * Its own file because the language question is pure configuration - three
 * settings read in a fixed order - and the start is one object built and one
 * `dictation` frame posted down each of its three exits. What stays on the
 * panel is the field holding the live `Dictation`, because there is exactly
 * one per panel and nothing here should own a second copy of that fact.
 */

import * as vscode from 'vscode';
import { basename } from 'node:path';
import { Dictation, keytermsFor, resolveLanguage } from '../dictation';
import type { HandOver } from '../dictation';
import { readDictationOptions } from '../dictation/options';
import { logError } from '../log';
import type { DictationOptions, HostToWebviewMessage } from '../types';

/**
 * Which language the microphone listens in.
 *
 * `auto` is the editor's own answer rather than a guess about the speaker:
 * VS Code's own accessibility setting for speech, then the
 * language VS Code itself is displayed in. `custom` is the typed code, for a
 * language the offered list does not name.
 */
export function dictationLanguage(): string {
  const settings = vscode.workspace.getConfiguration('claudeCodeCompanion');
  return resolveLanguage({
    configured: settings.get<string>('dictationLanguage'),
    custom: settings.get<string>('dictationLanguageCode'),
    editorSpeech: vscode.workspace.getConfiguration('accessibility.voice').get<string>('speechLanguage'),
    editorLanguage: vscode.env.language,
  });
}

/** Each option of the microphone's menu, and the setting it is kept in. */
const OPTION_SETTINGS: Record<keyof DictationOptions, string> = {
  device: 'dictationDevice',
  language: 'dictationLanguage',
  hold: 'dictationHold',
  holdKey: 'dictationHoldKey',
};

/** The microphone's menu as it is set, for the `dictationOptions` frame. */
export function dictationOptions(): DictationOptions {
  const settings = vscode.workspace.getConfiguration('claudeCodeCompanion');
  return readDictationOptions((option) => settings.get(OPTION_SETTINGS[option]));
}

/**
 * Keep a choice made in that menu.
 *
 * In the user's settings, except for a language this workspace sets itself:
 * the workspace's answer wins over the user's, so writing the user's would
 * look like a menu that does nothing.
 */
export async function setDictationOptions(change: Partial<DictationOptions>): Promise<void> {
  const settings = vscode.workspace.getConfiguration('claudeCodeCompanion');
  for (const option of Object.keys(OPTION_SETTINGS) as (keyof DictationOptions)[]) {
    const value = change[option];
    if (value === undefined) {
      continue;
    }
    const setting = OPTION_SETTINGS[option];
    const inWorkspace = option === 'language' && settings.inspect(setting)?.workspaceValue !== undefined;
    try {
      await settings.update(
        setting,
        value,
        inWorkspace ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global
      );
    } catch (error) {
      logError(`could not save ${setting}`, error);
    }
  }
}

/** Whether a settings change is one the microphone's menu shows. */
export function changesDictationOptions(event: vscode.ConfigurationChangeEvent): boolean {
  return Object.values(OPTION_SETTINGS).some((setting) =>
    event.affectsConfiguration(`claudeCodeCompanion.${setting}`)
  );
}

/**
 * Listen, and send the words up as they arrive.
 *
 * Every ending goes through the same `dictation: idle` frame - the silence
 * timeout, the error, the second press of the button - because the webview
 * draws one state from it and a path that forgets to send it leaves the
 * button lit over a microphone that is no longer on.
 *
 * `holder` is set to the live object BEFORE `start()` and cleared on the way
 * out, in that order: a recorder that ends inside `start()` has to find the
 * panel already holding the thing it is clearing.
 *
 * **A stream speaks for the panel only while it is the one held.** A pause
 * or a hand edit starts a new stream and finishes this one in the same tick,
 * so for a few hundred milliseconds there are two - and the old
 * one's `settling`, `idle` and errors are about a microphone the panel has
 * already handed on. Posting them would put the button out over a microphone
 * that is still listening. Its words and its `dictationFinal` still go up,
 * because those are exactly what the held Send is waiting for.
 *
 * `run` is what the stream starts from: the run the panel counted for a
 * microphone switched on, or the whole `HandOver` of the stream it takes over
 * from. `onPause` is the panel's hand-over, called when this stream has gone
 * quiet after words.
 */
export function beginDictation(
  folder: string,
  post: (message: HostToWebviewMessage) => void,
  holder: { get: () => Dictation | undefined; set: (dictation: Dictation | undefined) => void },
  run: Partial<HandOver> & { onPause: (dictation: Dictation) => void }
): void {
  const { onPause, ...carried } = run;
  const language = dictationLanguage();
  const current = () => holder.get() === dictation;
  /** Why it failed, if it did: the ending says it too, or it would be gone at once. */
  let failure: string | undefined;
  const dictation: Dictation = new Dictation(
    {
      onText: (text, final, epoch) => post({ type: 'dictationText', text, final, epoch }),
      // `language` on every one of these, including the endings: the panel
      // replaces its whole dictation object rather than merging, so leaving
      // it out takes the label off the button until the next start.
      onError: (error) => {
        failure = error;
        if (current()) {
          post({ type: 'dictation', state: 'idle', error, language });
        }
      },
      // The microphone is off, the endpoint still owes the last words, and
      // the holder is deliberately NOT cleared: a second press and a Send
      // both still have something to reach, and the object only goes away at
      // the end below.
      onSettling: () => {
        if (current()) {
          post({ type: 'dictation', state: 'settling', run: dictation.run, language });
        }
      },
      onFinal: (epoch, text) => post({ type: 'dictationFinal', epoch, text }),
      // No `current()` here: a stream that has been handed on is stopping, and
      // stopping clears the pause timer - and `finishDictationRun` refuses a
      // run that is not the held one anyway.
      onPause: () => onPause(dictation),
      onEnd: () => {
        if (current()) {
          holder.set(undefined);
          post({ type: 'dictation', state: 'idle', ...(failure ? { error: failure } : {}), language });
        }
      },
    },
    {
      language,
      // Read per stream, so an edited setting applies at the next press - the
      // order and the checks are `keytermsFor`'s.
      keyterms: keytermsFor({
        configured: vscode.workspace.getConfiguration('claudeCodeCompanion').get('dictationKeyterms'),
        project: folder ? basename(folder) : undefined,
      }),
      device: dictationOptions().device,
      ...carried,
    }
  );
  holder.set(dictation);
  try {
    dictation.start();
    // Not after a start that already failed: a recorder that cannot open goes
    // through `fail()` rather than throwing, and has posted its error by now.
    if (dictation.live) {
      post({ type: 'dictation', state: 'listening', run: dictation.run, language });
    }
  } catch (error) {
    // A microphone handed over from the stream before is running and now feeds
    // nothing that will ever send it - stop it, or it records until the window
    // closes.
    carried.recorder?.stop();
    holder.set(undefined);
    post({
      type: 'dictation',
      state: 'idle',
      error: error instanceof Error ? error.message : String(error),
      language,
    });
  }
}
