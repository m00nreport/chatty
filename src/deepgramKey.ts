/**
 * The user's own Deepgram key, which dictation runs on.
 *
 * The claude.ai sign-in is not ours to spend on speech: a third party may not
 * handle a user's Claude credentials (https://code.claude.com/docs/en/legal-and-compliance).
 * A key the extension shipped with would be public the moment the VSIX is
 * unzipped - the Marketplace also refuses to publish one - so each person
 * brings their own; Deepgram gives a new account free credit and asks for no
 * card.
 *
 * Kept in VS Code's secret storage, which the OS keychain backs, and never in
 * a setting: settings sync, get pasted into issues, and sit in plain text in
 * `settings.json`.
 */
import * as vscode from 'vscode';

const SECRET = 'claudeCodeCompanion.deepgramKey';

export const KEY_STORAGE_FAILED_MESSAGE =
  'VS Code could not open its secret storage to keep the Deepgram key. Press the microphone to try again.';

export function readDeepgramKey(secrets: vscode.SecretStorage): Thenable<string | undefined> {
  return secrets.get(SECRET);
}

/**
 * Ask for the key, store it, and hand it back - or undefined when the box was
 * dismissed. The prompt says where a key comes from and what it costs, since
 * the person reading it may be meeting Deepgram for the first time here.
 */
export async function askForDeepgramKey(secrets: vscode.SecretStorage): Promise<string | undefined> {
  const entered = await vscode.window.showInputBox({
    title: 'Deepgram API key',
    prompt:
      'Dictation runs on your own Deepgram account. Create a key at console.deepgram.com - a new account comes with free credit.',
    password: true,
    ignoreFocusOut: true,
    validateInput: (value) => (value.trim() ? undefined : 'Paste the key, or press Escape.'),
  });
  const key = entered?.trim();
  if (!key) {
    return undefined;
  }
  await secrets.store(SECRET, key);
  return key;
}

export function forgetDeepgramKey(secrets: vscode.SecretStorage): Thenable<void> {
  return secrets.delete(SECRET);
}
