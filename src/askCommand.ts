/**
 * What the editor's own surfaces - a right click, a keystroke, a menu on a
 * file in the explorer - hand to the panel.
 *
 * Two decisions live here and neither of them needs `vscode`, which is what
 * makes them checkable: **what text goes into the composer**, and **which
 * open tab receives it**.
 *
 * The first follows `activeSelection.ts` exactly: a REFERENCE travels, never
 * the selected bytes. Claude reads the lines when it needs them and they are
 * current when it does, rather than as of the moment the menu was clicked.
 * `fileReference()` builds it, so the form a right click produces is the same
 * form the active-file chip has always produced.
 *
 * The second exists because `SessionPanel.active()` cannot answer it. That one
 * returns the panel VS Code reports as focused, and every caller here is
 * invoked while the EDITOR has focus - so it returns undefined exactly when it
 * is needed. What is wanted is the tab the user was last in, which is an
 * ordering rather than a flag.
 */
import { fileReference } from './activeSelection';
import type { ActiveFile } from './activeSelection';

/**
 * Which of the editor entry points was used.
 *
 * `ask` is the plain one: it puts the reference in and stops, leaving the
 * person to type the question - which is what the official extension's
 * at-mention does, and it is the only one of the three that does not put words
 * in their mouth.
 */
export type AskIntent = 'ask' | 'explain' | 'tests';

/**
 * The text a menu entry drops into the composer.
 *
 * Never sent on its own: this lands in the draft with the cursor after it, so
 * every one of these is an opening rather than a whole prompt. That is why
 * `ask` is allowed to be a bare path - the sentence is the user's.
 */
export function askText(file: ActiveFile, intent: AskIntent): string {
  const where = fileReference(file);
  switch (intent) {
    case 'explain':
      return `Explain ${where}`;
    case 'tests':
      return `Add tests for ${where}`;
    default:
      return where;
  }
}

/**
 * Move a panel to the end of the set, which is how the set becomes an ordering
 * by how recently each tab was looked at.
 *
 * A `Set` keeps insertion order, so deleting and re-adding is the whole
 * mechanism. **Only if it was there**: a panel that has been disposed is gone
 * from the set on purpose, and a plain `add` would put it back and hand a
 * later `mostRecent` a tab that no longer exists.
 */
export function promote<T>(panels: Set<T>, panel: T): void {
  if (panels.delete(panel)) {
    panels.add(panel);
  }
}

/** The tab the user was in last, or nothing when none is open. */
export function mostRecent<T>(panels: Set<T>): T | undefined {
  let last: T | undefined;
  for (const panel of panels) {
    last = panel;
  }
  return last;
}

/** A `vscode.Uri` reduced to the one field a path needs. */
export type UriLike = { fsPath: string };

/**
 * The paths behind an explorer context-menu invocation.
 *
 * VS Code passes that menu's command two arguments: the item clicked, and the
 * whole selection when more than one row is selected. The second is the one to
 * prefer - right-clicking inside a multi-select passes both, and honouring
 * only the first would silently drop the other files. The same command is also
 * called from the Sessions view's drop controller with plain paths, which is
 * the third shape.
 */
export function explorerPaths(
  first: string[] | UriLike | undefined,
  rest?: UriLike[]
): string[] {
  if (rest && rest.length > 0) {
    return rest.map((uri) => uri.fsPath);
  }
  if (Array.isArray(first)) {
    return first;
  }
  return first ? [first.fsPath] : [];
}
