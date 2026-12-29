import * as vscode from 'vscode';
import { SessionPanel } from './sessionPanel';
import { askForDeepgramKey, forgetDeepgramKey } from './deepgramKey';
import { SessionsView } from './sessionsView';
import { recentSessions } from './sessions';
import { describeSessionAge } from './duration';
import { registerDiffDocuments } from './diffDocuments';
import { ATTACHMENT_MAX_AGE_MS, attachmentsDir, pruneAttachments } from './attachmentStore';
import { prunePreviews } from './filePreviewRead';
import { pruneWorkflowSnapshots, workflowsDir } from './workflowStore';
import { setLogSink } from './log';
import { activeFileFrom } from './activeSelection';
import { describeEditor } from './sessionPanel/editorWatch';
import { askText, explorerPaths } from './askCommand';
import { createRemoteDevice } from './remoteDevice';
import { startTerminalWatch } from './terminalWatch';
import { setTelemetryEnabled } from './telemetryEnv';
import { forNewTabs, modeFromBeforeAuto, REMEMBERED_SETTINGS_KEY, SESSION_SETTINGS_KEY } from './sessionState';
import type { AskIntent } from './askCommand';
import type { RememberedSettings } from './sessionState';

/**
 * Whether the user's terminals switch permits collecting anything at all.
 *
 * Read here and passed as a closure so the watcher, which exists before any
 * panel does, does not have to know where a panel keeps its settings. Read
 * from storage rather than from a panel for the same reason: at activation
 * there is no panel to ask, and terminals belong to the window while the
 * switch belongs to a tab.
 *
 * Missing means on, matching the switch's own default in `settingsStore.ts` -
 * a fresh install has never written this key, and the feature's whole value is
 * noticing a dev server WITHOUT being asked to look.
 *
 * The approximation is deliberate and errs the safe way. With two tabs
 * disagreeing, the last flip anywhere wins, so one tab turning it off stops
 * collection for the window - the other tab then sees terminals it cannot
 * read, which is the answer this feature is built to give honestly, rather
 * than output the user has just asked us not to keep.
 */
function collectingTerminals(state: vscode.Memento): boolean {
  return state.get<Partial<RememberedSettings>>(REMEMBERED_SETTINGS_KEY)?.terminals !== false;
}

/**
 * The editor's menus and keys, all three of which do the same two things:
 * work out what is being looked at, and hand a sentence to a tab.
 *
 * A session is created when none is open, rather than the entry doing
 * nothing: picking `Explain` from a right click is a request for an answer,
 * and "no panel open" is our problem rather than the reader's.
 */
function askAboutEditor(context: vscode.ExtensionContext, intent: AskIntent): void {
  const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  const file = activeFileFrom(describeEditor(vscode.window.activeTextEditor), root);
  if (!file) {
    // Every rejected case is the same one: there is no path on disk to point
    // at. An untitled buffer, a diff of a commit, an output pane - Claude
    // reads the file rather than the screen, so it has to exist first.
    void vscode.window.showInformationMessage(
      'Save this file first - Claude reads it from disk rather than from the editor.'
    );
    return;
  }
  const session = SessionPanel.forEditor() ?? SessionPanel.create(context);
  session.ask(askText(file, intent));
}

export function activate(context: vscode.ExtensionContext): void {
  // Somewhere a user can actually read a failure, and copy it. Created here
  // rather than in log.ts, which imports nothing on purpose - a logger that
  // dragged `vscode` in would take the editor with it into every host module
  // that logs, including the two whose tests run in plain node because they
  // touch no editor at all.
  //
  // Not shown automatically: everything routed to it is something the panel
  // already handled and carried on from, so taking over the panel area to
  // announce it would be louder than the fault. What is worth interrupting for
  // goes through showErrorMessage at its own call site, and two places do.
  const output = vscode.window.createOutputChannel('Chatty');
  setLogSink((line) => output.appendLine(line));
  context.subscriptions.push(output);

  // Before anything can start a Claude Code process, and kept current: every
  // one of them reads VS Code's telemetry switch from here - see telemetryEnv.ts.
  setTelemetryEnabled(vscode.env.isTelemetryEnabled);
  context.subscriptions.push(vscode.env.onDidChangeTelemetryEnabled(setTelemetryEnabled));

  // Before any panel reads its settings, a revived one included.
  const before = modeFromBeforeAuto(
    context.globalState.get(REMEMBERED_SETTINGS_KEY),
    context.globalState.get(SESSION_SETTINGS_KEY)
  );
  if (before) {
    void context.globalState.update(REMEMBERED_SETTINGS_KEY, forNewTabs(before));
  }

  /**
   * Terminals, before anything else that could take time.
   *
   * Position is the whole feature. A command's output is readable only by a
   * subscriber that caught its start, and a window reload wipes everything
   * known about the ones already running - measured 2026-08-29: twenty seconds
   * after a reload, against a process printing every 700ms, zero events and
   * zero bytes. So every millisecond between the window coming up and this
   * line is a command that can never be read.
   *
   * Paired with `onStartupFinished` in the manifest, which is what gets us
   * here before a panel exists rather than when one is opened.
   *
   * Early, but not unconditional. The switch used to gate only the prompt and
   * the two tools (`sessionOptions.ts`), so output was collected into this
   * process whatever it said - and since the watcher is one per window while
   * the switch is per tab, another tab could read what was collected while it
   * was off. It is passed as a function rather than a value because activation
   * runs once and the user changes their mind afterwards.
   */
  startTerminalWatch(context.subscriptions, () => collectingTerminals(context.globalState));

  // The before side of a diff is a file that no longer exists, so it needs a
  // document with no file behind it.
  registerDiffDocuments(context);

  // Copies of dropped files accumulate in storage the user never opens. They
  // have to outlive their turn - a resumed session can re-read the path days
  // later - so they are aged out here rather than deleted when a panel closes.
  // Fire and forget: housekeeping failing is not worth delaying activation.
  void pruneAttachments(
    attachmentsDir(context.globalStorageUri.fsPath),
    ATTACHMENT_MAX_AGE_MS,
    Date.now()
  );

  // Same problem, same answer: a Workflow run's own account of itself is kept
  // beside the session because the CLI writes it nowhere, and a session nobody
  // has reopened in a week is one whose rows nobody is going to miss.
  void pruneWorkflowSnapshots(workflowsDir(context.globalStorageUri.fsPath), Date.now());
  // Videos a file card staged to play, a week after each was staged.
  void prunePreviews(context.globalStorageUri.fsPath, Date.now());

  // The machine itself, offered to the phone. Off until asked for: connecting
  // registers a device on the user's account, which is not something a window
  // opening should decide.
  const device = createRemoteDevice(context);

  context.subscriptions.push(
    vscode.commands.registerCommand('claude-code-companion.newSession', () => {
      SessionPanel.create(context);
    }),
    /**
     * The device, reachable without a panel open.
     *
     * What it offers depends on whether it is connected, so there is one
     * command rather than a connect and a disconnect: two entries in the
     * palette, one of which does nothing in the state the reader is in, is
     * worse than a short menu. It also carries the two things the button in
     * the composer has no room for - the link, and copying it.
     */
    vscode.commands.registerCommand('claude-code-companion.remoteDevice', () => device.actions()),
    vscode.commands.registerCommand(
      'claude-code-companion.revealSession',
      (session: SessionPanel) => session.reveal()
    ),
    vscode.commands.registerCommand('claude-code-companion.rewind', (session?: SessionPanel) => {
      const target = session ?? SessionPanel.active();
      if (target) {
        void target.rewind();
      }
    }),
    /**
     * Rename the session in the active tab, or one picked from the list.
     *
     * The Sessions view passes the row it was invoked on; from the editor
     * title bar there is no argument, so it is whichever tab is in front.
     */
    vscode.commands.registerCommand(
      'claude-code-companion.renameSession',
      (session?: SessionPanel) => {
        const target = session ?? SessionPanel.active();
        if (target) {
          void target.rename();
        }
      }
    ),
    vscode.commands.registerCommand('claude-code-companion.groupSession', (session?: SessionPanel) => {
      void (session ?? SessionPanel.active())?.group();
    }),
    // createTreeView, not registerTreeDataProvider: only this form takes a
    // drag-and-drop controller, which is what makes the list a drop target.
    (() => {
      const sessions = new SessionsView();
      return vscode.window.createTreeView('claudeCodeCompanion.sessions', {
        treeDataProvider: sessions,
        dragAndDropController: sessions,
      });
    })(),
    /**
     * Past sessions, in the editor's own picker.
     *
     * A QuickPick rather than a panel of our own: it already has the search
     * box, the keyboard handling and the look of every other list in the
     * editor, and none of that is what this feature is about.
     */
    vscode.commands.registerCommand('claude-code-companion.showHistory', async () => {
      const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? process.cwd();
      const sessions = await recentSessions(folder);
      if (sessions.length === 0) {
        void vscode.window.showInformationMessage(
          'No past Claude Code sessions in this workspace yet.'
        );
        return;
      }
      const picked = await vscode.window.showQuickPick(
        sessions.map((session) => ({
          label: session.summary,
          // The age answers the only question being asked of this list: is
          // this the one I was just in - plus, on a session started somewhere
          // else, that it was. Shared with the panel's own list rather than
          // matched by hand: `describeSessionAge` in `duration.ts`.
          description: describeSessionAge(session.lastModified, session.startedRemotely),
          detail: session.gitBranch,
          sessionId: session.sessionId,
        })),
        { title: 'Reopen a session', placeHolder: 'Search sessions', matchOnDetail: true }
      );
      if (picked) {
        SessionPanel.createResumed(context, picked.sessionId);
      }
    }),
    /**
     * A file becomes a new session, from a drop on the Sessions list or from
     * the explorer's right click.
     *
     * One command for both because they are the same request; the two argument
     * shapes VS Code and the drop controller pass are reconciled by
     * `explorerPaths`, which is where the multi-select case is handled.
     */
    vscode.commands.registerCommand(
      'claude-code-companion.newSessionWith',
      (first: string[] | vscode.Uri, rest?: vscode.Uri[]) => {
        const paths = explorerPaths(first, rest);
        if (paths.length > 0) {
          SessionPanel.create(context).attachPaths(paths);
        }
      }
    ),
    // The three editor entry points. Separate commands rather than one taking
    // an argument, because a menu entry cannot pass one.
    vscode.commands.registerCommand('claude-code-companion.askAboutSelection', () =>
      askAboutEditor(context, 'ask')
    ),
    vscode.commands.registerCommand('claude-code-companion.explainSelection', () =>
      askAboutEditor(context, 'explain')
    ),
    vscode.commands.registerCommand('claude-code-companion.testSelection', () =>
      askAboutEditor(context, 'tests')
    ),
    /**
     * Jump to the conversation and back, on one key.
     *
     * `reveal()` posts the focus frame through the view-state handler, so the
     * cursor lands in the composer rather than merely on the tab. The return
     * leg is its own command only because a keybinding may only name a command
     * this extension contributes - it does nothing but hand focus back.
     */
    vscode.commands.registerCommand('claude-code-companion.focusSession', () => {
      const session = SessionPanel.forEditor() ?? SessionPanel.create(context);
      session.reveal();
    }),
    vscode.commands.registerCommand('claude-code-companion.blurSession', () => {
      void vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup');
    }),
    // Dictation's key, set or dropped by hand. The microphone asks for it the
    // first time too, so these are for changing it - see `deepgramKey.ts`.
    vscode.commands.registerCommand('claude-code-companion.setDeepgramKey', () =>
      askForDeepgramKey(context.secrets)
    ),
    vscode.commands.registerCommand('claude-code-companion.forgetDeepgramKey', async () => {
      await forgetDeepgramKey(context.secrets);
      void vscode.window.showInformationMessage(
        'The Deepgram key is forgotten. Dictation will ask for one next time.'
      );
    }),
    // Without a serializer VS Code discards the panel on a window reload and
    // the tab just vanishes.
    vscode.window.registerWebviewPanelSerializer(SessionPanel.restoreViewType, {
      async deserializeWebviewPanel(panel: vscode.WebviewPanel, state: unknown) {
        SessionPanel.revive(context, panel, state);
      },
    })
  );
}

export function deactivate(): void {
  SessionPanel.disposeAll();
}
