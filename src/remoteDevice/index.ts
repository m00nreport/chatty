/**
 * The window's device, and the two ways it is reached.
 *
 * The entry point of the folder. Everything that touches `vscode` is here, so
 * the process (`device.ts`) and the parse (`parse.ts`) stay in the lane that
 * runs automatically.
 *
 * **One per window, not per tab.** The Remote switch in a session mirrors THAT
 * conversation to claude.ai; this offers the whole machine, and a session
 * started from the phone is created here by `claude rc` rather than in a
 * panel. So the control is drawn in every open tab and they all show the same
 * thing, which is why the panel is handed a `DeviceControl` rather than a
 * device of its own.
 *
 * **It was in the status bar first, for one evening.** Moved 2026-08-30: the
 * owner's objection was that nobody would find it there, and he was right in
 * the strongest way available - he could not find it himself, and the first
 * placement was a priority low enough that VS Code was entitled to hide it
 * outright. A window-level control still has to live where the window's work
 * is being read.
 */
import * as vscode from 'vscode';
import { resolveClaudeExecutable } from '../claudeBinary';
import { RemoteDevice, withDriveLetterCased } from './device';
import type { DeviceStatus } from './parse';

// Nothing is re-exported from here on purpose. This file imports `vscode`, so
// anything routed through it is unreachable from the unit suite - and a folder
// entry point advertising a surface its own tests cannot import is a trap for
// whoever reads the doc comment above and believes it. The two callers outside
// this folder want `createRemoteDevice` and `deviceControl`; `device.ts` and
// `parse.ts` are imported directly by the suite and by `types.ts`.

/**
 * What anything outside this folder may do with the device.
 *
 * A handful of verbs rather than the class itself, because the two callers are
 * a command and a panel: neither should be able to `start()` it with a
 * directory of its own choosing, and the one place that decides which
 * directory is `connectDevice` below.
 */
export type DeviceControl = {
  status(): DeviceStatus;
  /** Offer this machine, or take it back. */
  toggle(on: boolean): void;
  onChange(listener: (status: DeviceStatus) => void): vscode.Disposable;
  /** The palette command: a menu whose entries depend on the state. */
  actions(): void;
};

/**
 * The one this window made, for reaching it from a panel.
 *
 * A module-level value rather than something threaded through every
 * constructor: a panel is created by a static, from a command, from a drop and
 * from a serializer, and passing a window-wide singleton down five call paths
 * to reach one button is worse than naming it here.
 */
let shared: DeviceControl | undefined;

export function deviceControl(): DeviceControl | undefined {
  return shared;
}

/**
 * That this window was offering its machine when it last went down.
 *
 * **A reload takes the device with it and the session on claude.ai survives
 * one**, which is the asymmetry that was reported on 2026-08-30: the panel
 * came back still mirrored and the machine came back switched off. It is not
 * the same mechanism - a remote SESSION outlives this process because it lives
 * on claude.ai and the panel re-attaches to its id, while the device is a
 * child process that dies with the extension host and has to be started again.
 * So what is kept is not a connection, it is the ANSWER: yes, offer this
 * machine.
 *
 * `workspaceState` rather than `globalState` because a device registers ONE
 * directory. Global would offer every folder the user opens on the strength of
 * a yes given about this one.
 *
 * **The auto-start is not the same act as the first press, and the difference
 * is the whole reason this needed a decision.** A window opening must not
 * register a device on somebody's account by itself - that is why the control
 * ships off. Coming back on after a reload is not that: the user said yes, and
 * a reload is not them saying no.
 */
const OFFERED_KEY = 'claudeCodeCompanion.deviceOffered';

/**
 * What was stored, and why it is a path rather than `true`.
 *
 * The yes is about ONE directory - the first workspace folder, resolved fresh
 * every time `connectDevice` runs - and `workspaceState` is keyed to the
 * workspace, not to that folder. In a saved multi-root workspace the first
 * folder is not stable: add one, or drag one to the top, and the next window
 * would silently register a directory nobody was asked about. Raised by the
 * security review on 2026-08-30, and the answer is to remember which folder
 * the answer was given about and stay off when it is not that one.
 */
type Offered = { cwd: string };

/**
 * The directory this window would offer, cased so it matches what the CLI
 * stores. Undefined when there is no folder open to offer.
 */
function offeredFolder(): string | undefined {
  const cwd = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  return cwd ? withDriveLetterCased(cwd) : undefined;
}

/**
 * The device, and the handle the rest of the extension reaches it by.
 *
 * Called once from `activate`. The command is registered in `extension.ts`,
 * with its id written out, because that is the file the manifest guard reads -
 * see `test/commandContributions.test.ts`.
 */
export function createRemoteDevice(context: vscode.ExtensionContext): DeviceControl {
  const device = new RemoteDevice();
  const control: DeviceControl = {
    status: () => device.status,
    toggle: (on) => {
      // The answer, before the attempt: a connect that fails still leaves the
      // user having asked, and the next window comes back and tries again
      // rather than quietly deciding for them that the answer was no. The
      // folder goes with it - see `Offered`.
      const cwd = offeredFolder();
      void context.workspaceState.update(OFFERED_KEY, on && cwd ? { cwd } : undefined);
      if (on) {
        connectDevice(context, device);
      } else {
        device.stop();
      }
    },
    onChange: (listener) => {
      device.on('status', listener);
      return new vscode.Disposable(() => {
        device.off('status', listener);
      });
    },
    actions: () => void offerActions(control),
  };
  shared = control;

  // Back on if it was on, AND if it is still the same folder being offered.
  // Not a window deciding to register a device - a window honouring an answer
  // already given, about the directory it was given about.
  //
  // Off the activation path, which is measured rather than assumed: `spawn`
  // does its CreateProcessW on the calling thread, and against the 217 MB
  // `claude.exe` that is 7.6-12.9 ms over six runs. Everything below - every
  // command, the tree view, the serializer - would wait on it, and the two
  // housekeeping calls above are already deferred with the same reasoning.
  const offered = context.workspaceState.get<Offered>(OFFERED_KEY);
  if (offered?.cwd && offered.cwd === offeredFolder()) {
    setTimeout(() => connectDevice(context, device), 0);
  }
  context.subscriptions.push({
    dispose: () => {
      device.dispose();
      shared = undefined;
    },
  });
  return control;
}

/** What the palette command offers, which is different in each state. */
async function offerActions(control: DeviceControl): Promise<void> {
  const status = control.status();

  // Everything here goes through `toggle` rather than touching the device, so
  // that the palette and the panel button record the same answer - a stop from
  // one and a stop from the other must both survive the next reload.
  if (status.state === 'connecting') {
    const stop = await vscode.window.showQuickPick(['Stop connecting'], {
      title: 'Connecting this machine',
    });
    if (stop) {
      control.toggle(false);
    }
    return;
  }

  if (status.state !== 'connected') {
    const connect = await vscode.window.showQuickPick(['Connect this device'], {
      title: 'Code on this machine from another device',
      placeHolder: status.message ?? 'Start a session here from claude.ai or the Claude app',
    });
    if (connect) {
      control.toggle(true);
    }
    return;
  }

  const OPEN = 'Open on claude.ai';
  const COPY = 'Copy the link';
  const OFF = 'Disconnect this device';
  const picked = await vscode.window.showQuickPick([OPEN, COPY, OFF], {
    title: [status.folder, status.branch].filter(Boolean).join(' · ') || 'This device',
    placeHolder: status.sessions,
  });
  if (!picked) {
    return;
  }
  if (picked === OFF) {
    control.toggle(false);
    return;
  }
  if (!status.url) {
    return;
  }
  if (picked === OPEN) {
    void vscode.env.openExternal(vscode.Uri.parse(status.url));
  } else {
    await vscode.env.clipboard.writeText(status.url);
    void vscode.window.showInformationMessage('Link copied. Open it on the device you want to code from.');
  }
}

function connectDevice(context: vscode.ExtensionContext, device: RemoteDevice): void {
  // The first folder, which is what every other entry point in this extension
  // uses as the session's directory. A device registers ONE directory, so a
  // multi-root window offers its first rather than asking a question whose
  // answer would then be invisible.
  const cwd = offeredFolder();
  if (!cwd) {
    void vscode.window.showInformationMessage(
      'Open a folder first - a device is offered as somewhere to work, and this window has none.'
    );
    return;
  }
  const executable = resolveClaudeExecutable(
    context.extensionPath,
    vscode.workspace.getConfiguration('claudeCodeCompanion').get<string>('claudePath')
  );
  if (!executable) {
    // Short, and not the banner's list: a notification draws no line breaks.
    void vscode.window.showErrorMessage(
      'Claude Code is not installed yet. A new Chatty tab says how to install it.'
    );
    return;
  }
  device.start({ executable, cwd });
}
