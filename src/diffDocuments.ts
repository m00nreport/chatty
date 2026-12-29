import * as vscode from 'vscode';

/**
 * Read-only documents for the diff view.
 *
 * The left-hand side of a diff is a file that no longer exists - the version
 * before the edit - so it needs a document without a file behind it. A content
 * provider is how VS Code does that: the URI is a key into this store, and the
 * editor treats it like any other read-only document.
 */
export const DIFF_SCHEME = 'claude-companion-diff';

/** How many previous versions stay openable. Older tabs go blank, not stale. */
const KEEP = 40;

class DiffDocuments implements vscode.TextDocumentContentProvider {
  private readonly contents = new Map<string, string>();
  private next = 1;

  provideTextDocumentContent(uri: vscode.Uri): string {
    return this.contents.get(uri.path) ?? '';
  }

  /**
   * A URI serving this text. The name is the last segment so the diff tab is
   * titled with the file, and the counter keeps two versions of one file apart.
   */
  add(name: string, content: string): vscode.Uri {
    const path = `/${this.next++}/${name}`;
    this.contents.set(path, content);
    while (this.contents.size > KEEP) {
      const oldest = this.contents.keys().next();
      if (oldest.done) {
        break;
      }
      this.contents.delete(oldest.value);
    }
    return vscode.Uri.from({ scheme: DIFF_SCHEME, path });
  }
}

export const diffDocuments = new DiffDocuments();

export function registerDiffDocuments(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.workspace.registerTextDocumentContentProvider(DIFF_SCHEME, diffDocuments)
  );
}
