/**
 * What the user is looking at right now, as something a message can carry.
 *
 * This is ambient context rather than an attachment: nobody asked for it, so
 * it travels as a path and a line range and says where it came from. Sending
 * the selected TEXT instead would be the same mistake as sending a dropped
 * file's bytes - Claude reads the lines when it needs them, and they are
 * current when it does rather than as of the moment Send was pressed.
 *
 * Nothing here imports `vscode`, so the decisions are checkable.
 */
import { displayPath } from './filePaths';

export type ActiveFile = {
  /** Workspace-relative where possible, forward slashes. */
  path: string;
  /** 1-based and inclusive, absent when the cursor is not selecting anything. */
  startLine?: number;
  endLine?: number;
};

/** The shape of an editor, with nothing from `vscode` in it. */
export type EditorLike = {
  scheme: string;
  fsPath: string;
  selection: { startLine: number; endLine: number; isEmpty: boolean };
};

/**
 * An editor as an active file, or `undefined` when it is not one worth
 * mentioning. Only files on disk qualify: an output pane, a settings editor,
 * an unsaved buffer and the diff view of a commit all arrive here as text
 * editors, and none of them is a path Claude can read.
 */
export function activeFileFrom(
  editor: EditorLike | undefined,
  workspaceRoot?: string
): ActiveFile | undefined {
  if (!editor || editor.scheme !== 'file') {
    return undefined;
  }
  const path = displayPath(editor.fsPath, workspaceRoot);
  if (editor.selection.isEmpty) {
    return { path };
  }
  // VS Code counts lines from zero and everything a person reads counts from
  // one, including every line reference in the conversation.
  return {
    path,
    startLine: editor.selection.startLine + 1,
    endLine: editor.selection.endLine + 1,
  };
}

/** How the file is referred to in the message: the form Claude already reads. */
export function fileReference(file: ActiveFile): string {
  if (file.startLine === undefined) {
    return file.path;
  }
  return file.endLine === undefined || file.endLine === file.startLine
    ? `${file.path}:${file.startLine}`
    : `${file.path}:${file.startLine}-${file.endLine}`;
}

/**
 * The line that goes into the message. It says where this came from, because
 * a path the user never mentioned is otherwise indistinguishable from one
 * they did - and the difference changes how much weight it deserves.
 */
export function activeFileLine(file: ActiveFile): string {
  const what = file.startLine === undefined ? 'open in the editor' : 'selected in the editor';
  return `${fileReference(file)} (${what})`;
}

/**
 * Whether two views of the editor are the same, so a cursor moving inside one
 * selection does not count as a change worth re-announcing.
 */
export function sameActiveFile(a: ActiveFile | undefined, b: ActiveFile | undefined): boolean {
  if (!a || !b) {
    return a === b;
  }
  return fileReference(a) === fileReference(b);
}
