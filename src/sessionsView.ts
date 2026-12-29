import * as vscode from 'vscode';
import { SessionPanel } from './sessionPanel';
import { droppedPaths } from './filePaths';
import { chooseDropTarget } from './sessionState';

/** What a file drag carries, whether it started in the explorer or the OS. */
const URI_LIST = 'text/uri-list';

/**
 * The list behind the activity-bar icon: every session open in this window, so
 * a conversation buried under a dozen file tabs can still be found. Clicking a
 * row brings its tab forward.
 *
 * It is also the drop target for files. A webview cannot be one: the editor
 * area's own drop overlay takes the drag first, which is why dropping onto a
 * session tab needs Shift held and there is no API to change that. A tree view
 * has a documented drop controller and no overlay above it, so dragging a file
 * from the explorer onto this list just works.
 */
export class SessionsView
  implements vscode.TreeDataProvider<SessionPanel>, vscode.TreeDragAndDropController<SessionPanel>
{
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;

  readonly dropMimeTypes = [URI_LIST];
  /** Nothing is dragged out of this list, only into it. */
  readonly dragMimeTypes: readonly string[] = [];

  constructor() {
    SessionPanel.onDidChangeSessions(() => this.changed.fire());
  }

  async handleDrop(
    target: SessionPanel | undefined,
    sources: vscode.DataTransfer
  ): Promise<void> {
    const item = sources.get(URI_LIST);
    if (!item) {
      return;
    }
    const paths = droppedPaths(
      await item.asString(),
      vscode.workspace.workspaceFolders?.[0]?.uri.fsPath
    );
    if (paths.length === 0) {
      return;
    }
    const session = chooseDropTarget(target, SessionPanel.openSessions());
    if (session) {
      session.attachPaths(paths);
    } else {
      void vscode.commands.executeCommand('claude-code-companion.newSessionWith', paths);
    }
  }

  getTreeItem(session: SessionPanel): vscode.TreeItem {
    const item = new vscode.TreeItem(session.title);
    // The same blue dot the tab wears (`tabAttention.ts`), ahead of the
    // spinner: a session blocked on an ask is still mid-turn, and "working"
    // would say the opposite of what it needs.
    const mark = session.mark;
    item.iconPath =
      mark === 'plain'
        ? new vscode.ThemeIcon(session.isBusy ? 'loading~spin' : 'comment')
        : new vscode.ThemeIcon('circle-filled', new vscode.ThemeColor('charts.blue'));
    item.description =
      mark === 'waiting' ? 'waiting for you' : session.isBusy ? 'working' : undefined;
    item.command = {
      command: 'claude-code-companion.revealSession',
      title: 'Open',
      arguments: [session],
    };
    return item;
  }

  getChildren(): SessionPanel[] {
    return SessionPanel.openSessions();
  }
}
