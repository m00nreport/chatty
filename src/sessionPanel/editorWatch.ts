/**
 * Following what the user is looking at, and telling the panel when it
 * changes.
 *
 * Its own file because it is a set of editor subscriptions rather than
 * anything about a session: three of them keep the active-file chip honest and
 * the fourth keeps the microphone button's label honest. The one piece of
 * panel state it needs - the file currently on the chip - is passed in as a
 * getter and a setter, so the panel goes on owning it and there is no second
 * copy to disagree with.
 */

import * as vscode from 'vscode';
import { activeFileFrom, sameActiveFile } from '../activeSelection';
import type { ActiveFile } from '../activeSelection';
import type { HostToWebviewMessage } from '../types';
import { changesDictationOptions } from './dictationControl';
import { rememberFile } from './mentionSearch';

/**
 * An editor reduced to the fields the decision actually needs.
 *
 * Exported because the editor's own menus ask the same question from a
 * different place - a right click has to reduce the very same editor to the
 * very same shape, and two copies of this would be two rules to keep in step.
 */
export function describeEditor(editor: vscode.TextEditor | undefined) {
  if (!editor) {
    return undefined;
  }
  const { selection } = editor;
  return {
    scheme: editor.document.uri.scheme,
    fsPath: editor.document.uri.fsPath,
    selection: {
      startLine: selection.start.line,
      endLine: selection.end.line,
      isEmpty: selection.isEmpty,
    },
  };
}

/**
 * Follow what the user is looking at. Both events matter: switching file,
 * and selecting lines inside the one already open.
 */
export function watchEditor(host: {
  /** Read fresh on every publish: a window can be given a different folder. */
  root: () => string;
  activeFile: () => ActiveFile | undefined;
  setActiveFile: (file: ActiveFile | undefined) => void;
  /**
   * The `dictation` frame as the microphone stands, built by the panel - the
   * one derivation it shares with its own `ready` handler, so the two cannot
   * disagree about a frame they both post.
   */
  dictationFrame: () => HostToWebviewMessage;
  /** The `dictationOptions` frame, built by the panel for the same reason. */
  dictationOptionsFrame: () => HostToWebviewMessage;
  post: (message: HostToWebviewMessage) => void;
}): vscode.Disposable {
  const publish = () => {
    const next = activeFileFrom(describeEditor(vscode.window.activeTextEditor), host.root());
    // Focusing this panel is not the user closing their file: VS Code reports
    // no active text editor while a webview has focus, and clearing on that
    // would make the chip vanish the moment they came here to type.
    if (!next && vscode.window.activeTextEditor === undefined) {
      return;
    }
    if (next) {
      rememberFile(next.path);
    }
    if (sameActiveFile(next, host.activeFile())) {
      return;
    }
    host.setActiveFile(next);
    host.post({ type: 'activeFile', file: next });
  };

  const watching = vscode.Disposable.from(
    vscode.window.onDidChangeActiveTextEditor(publish),
    vscode.window.onDidChangeTextEditorSelection(publish),
    // A file that is no longer open anywhere is not what anyone is looking at.
    vscode.workspace.onDidCloseTextDocument(() => {
      if (vscode.window.visibleTextEditors.length === 0 && host.activeFile()) {
        host.setActiveFile(undefined);
        host.post({ type: 'activeFile', file: undefined });
      }
    }),
    // The button names the language it will listen in, so a setting changed
    // while the panel is open has to reach it - otherwise the label goes on
    // promising the language the last one used.
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (
        event.affectsConfiguration('claudeCodeCompanion.dictationLanguage') ||
        // Its own line, not covered by the one above: `affectsConfiguration`
        // matches whole dotted segments, so `dictationLanguage` is not a
        // prefix of `dictationLanguageCode` as far as VS Code is concerned.
        event.affectsConfiguration('claudeCodeCompanion.dictationLanguageCode') ||
        event.affectsConfiguration('accessibility.voice.speechLanguage')
      ) {
        host.post(host.dictationFrame());
      }
      if (changesDictationOptions(event)) {
        host.post(host.dictationOptionsFrame());
      }
    })
  );
  publish();
  return watching;
}
