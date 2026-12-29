/**
 * What a session's webview is allowed to do, and where it may load files from.
 *
 * Its own file because the two callers cannot share one object: `create()`
 * builds a panel and so passes panel options and webview options together,
 * while `revive()` is handed a panel VS Code already made and can only set
 * `panel.webview.options` - which carries no `retainContextWhenHidden`,
 * because that is a property of the panel rather than of its webview. Keeping
 * both here is what makes the one difference between them visible instead of
 * looking like a drift between two hand-written literals.
 */

import * as vscode from 'vscode';
import { previewsDir } from '../filePreviewRead';

/** For a panel VS Code restored, whose webview options are all there is to set. */
export function webviewOptions(
  extensionUri: vscode.Uri,
  globalStorageUri: vscode.Uri
): vscode.WebviewOptions {
  return {
    enableScripts: true,
    // The two folders the panel may load from: its own bundle, and the folder
    // of videos a file card has shown - see `filePreviewRead.ts`, which
    // explains why a video is the one file that goes by URL. That folder
    // holds nothing else.
    localResourceRoots: [
      vscode.Uri.joinPath(extensionUri, 'webview-dist'),
      vscode.Uri.file(previewsDir(globalStorageUri.fsPath)),
    ],
  };
}

/** For `createWebviewPanel`, which takes the panel's options and the webview's at once. */
export function panelOptions(
  extensionUri: vscode.Uri,
  globalStorageUri: vscode.Uri
): vscode.WebviewPanelOptions & vscode.WebviewOptions {
  return {
    ...webviewOptions(extensionUri, globalStorageUri),
    // Without this the webview is torn down whenever its tab loses focus,
    // taking the whole visible transcript with it.
    retainContextWhenHidden: true,
  };
}
