/**
 * The document the panel loads: the two asset URLs, the cache-busting stamp on
 * them, and the CSP that decides what the webview may fetch at all.
 *
 * Its own file because none of it is about a session. It reads the extension's
 * own build output and hands back a string, so the one rule that matters here -
 * a rebuilt bundle must produce a different URL - can be read in one place
 * rather than found in the middle of the panel's wiring.
 */

import * as vscode from 'vscode';
import { statSync } from 'node:fs';

/**
 * When a built asset was last written, for the URL that loads it.
 *
 * The webview bundle is emitted under a fixed name - vite is configured with
 * no content hash so the HTML can reference it - so its URL never changes and
 * the webview is free to keep serving the copy it already has. That fails in
 * the worst way: the host half of a change takes effect on the next reload
 * and the webview half silently does not, so a fix reads as not working
 * rather than as not loaded.
 *
 * Falls back to a constant rather than throwing. A missing bundle is a
 * broken build, and the blank panel says that better than a crash here.
 */
function buildStamp(fsPath: string): number {
  try {
    return Math.floor(statSync(fsPath).mtimeMs);
  } catch {
    return 0;
  }
}

export function getHtml(extensionUri: vscode.Uri, webview: vscode.Webview): string {
  const webviewDistUri = vscode.Uri.joinPath(extensionUri, 'webview-dist');
  // The bundle is emitted under a FIXED name - vite is configured without a
  // content hash so this can reference it - which means the URL never
  // changes and the webview is free to keep serving the copy it already
  // has. That is invisible in the worst way: the host half of a change
  // takes effect on reload and the webview half silently does not, so a fix
  // reads as not working rather than as not loaded. Stamping the build time
  // on the URL makes every rebuild a different resource.
  const script = vscode.Uri.joinPath(webviewDistUri, 'assets', 'index.js');
  const style = vscode.Uri.joinPath(webviewDistUri, 'assets', 'index.css');
  const scriptUri = `${webview.asWebviewUri(script)}?v=${buildStamp(script.fsPath)}`;
  const styleUri = `${webview.asWebviewUri(style)}?v=${buildStamp(style.fsPath)}`;

  return /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <!-- data: is for attached images, which are held in the webview as data URLs
       and never written to disk; without it default-src 'none' blocks them.
       blob: is for a picture show_file put in the chat: the host sends its
       bytes and the panel makes a URL for them itself. A video plays from
       cspSource instead - the extension's previews folder, which holds only
       videos already shown (filePreviewRead.ts says why). https: in
       media-src is the radio: the user's own stations, on any host, HTTPS
       only (radio.ts). Media only - no connect-src, so nothing the panel
       runs can fetch from those hosts. -->
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src ${webview.cspSource}; img-src ${webview.cspSource} data: blob:; media-src ${webview.cspSource} https:;" />
  <link rel="stylesheet" href="${styleUri}" />
  <title>Chatty</title>
</head>
<body>
  <div id="root"></div>
  <script type="module" src="${scriptUri}"></script>
</body>
</html>`;
}
