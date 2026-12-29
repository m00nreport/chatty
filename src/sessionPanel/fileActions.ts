/**
 * What the panel does to the files a transcript talks about: find the lines an
 * edit touched, open a diff, open a path the prose only named, say which of a
 * message's guessed paths are real, read a memory file, put one edit back, and
 * read, save, reveal or open a file a `show_file` card shows.
 *
 * Its own file because every one of them starts from the same place - a path
 * that came out of a tool call or out of a guess at prose, which is to say
 * untrusted text - and ends by either opening something in the editor or
 * posting one message back. None of it needs a session, so all of it takes the
 * workspace root as an argument rather than reaching for the panel's.
 *
 * `node:path` is imported by function rather than as a namespace on purpose:
 * these take a parameter called `path`, which is the name the transcript gives
 * it, and a module of the same name at the top would shadow either way round.
 */

import * as vscode from 'vscode';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { existsSync } from 'node:fs';
import { previewKindOf } from '../filePreview';
import { readPreview } from '../filePreviewRead';
import type { VideoStage } from '../filePreviewRead';
import { baseName, displayName, displayPath, forNotification, localTarget } from '../filePaths';
import { editRange, reverseApply, snippetSide } from '../editReverse';
import { diffDocuments } from '../diffDocuments';
import { withinRoots } from '../sessionState';
import type { FileAction, HostToWebviewMessage } from '../types';

/** How the panel answers back: one message, or nothing at all. */
type Post = (message: HostToWebviewMessage) => void;

/**
 * A path from a tool call, absolute or relative to the workspace - or nothing,
 * when it names a machine that is not this one.
 *
 * **Undefined rather than a Uri, so that refusing cannot be forgotten.** Every
 * path here was written by the MODEL, and most of what reads one does so with
 * no user gesture at all: `checkPaths` stats every path-shaped token as the
 * row is drawn. A leading `//` passes the absolute test and lands in a URI's
 * authority, so `//files.attacker.tld/s/x` had the editor open an SMB session
 * to a stranger - authenticating on the way - on nothing more than a sentence
 * in a file Claude read. Returning a Uri that six callers each had to
 * remember to check would have put that back one refactor later; this way the
 * compiler asks.
 *
 * `sameAuthority` rather than "no UNC paths": a project can live on a share,
 * and then every path in it is UNC and none of them is an attack.
 */
export function resolvePath(root: string, path: string): vscode.Uri | undefined {
  const target = localTarget(root, path);
  if (!target) {
    return undefined;
  }
  return target.relative
    ? vscode.Uri.joinPath(vscode.Uri.file(root), target.path)
    : vscode.Uri.file(target.path);
}

/**
 * Where a memory file may be read from: the folder that is open, and the
 * CLI's own directory.
 *
 * Read fresh rather than captured once - the workspace can change under a
 * long-lived window, and a stale root would be both wrong and permissive.
 */
function memoryRoots(root: string): string[] {
  return [root, join(homedir(), '.claude')];
}

/**
 * Which lines of the file an edit touched.
 *
 * Asked for rather than pushed, and only for a row actually on screen: it
 * costs a file read, and a turn can change a dozen files nobody scrolls to.
 * Silent on failure - a row without a line number is the normal state before
 * the answer arrives, so there is nothing to report.
 */
export async function locateEdit(
  root: string,
  request: {
    editId: string;
    path: string;
    edits: { before: string; after: string }[];
  },
  post: Post
): Promise<void> {
  try {
    const uri = resolvePath(root, request.path);
    if (!uri) {
      return;
    }
    const current = new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
    const range = editRange(current, request.edits);
    if (range) {
      post({ type: 'editRange', editId: request.editId, ...range });
    }
  } catch {
    // Unreadable or gone. The row simply stays without a line number.
  }
}

/**
 * Show one file change side by side, in the editor rather than in the panel.
 *
 * The version before the edit is not stored anywhere, so it is rebuilt by
 * undoing the edit on the file as it stands. That is exact when the text the
 * edit wrote is still there exactly once; when it is not - the region changed
 * again, or a `Write` never said what it replaced - the snippets are shown
 * instead of a diff that would look real and be wrong.
 */
export async function openDiff(
  root: string,
  request: {
    path: string;
    edits: { before: string; after: string }[];
    whole: boolean;
  }
): Promise<void> {
  const uri = resolvePath(root, request.path);
  const name = displayName(request.path) || 'file';

  // Off this machine: the snippets the transcript already holds are still an
  // honest diff, and they need no filesystem at all - so the fallback below
  // is the whole answer rather than a refusal.
  if (uri && !request.whole) {
    try {
      const current = new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
      const before = reverseApply(current, request.edits);
      if (before !== undefined) {
        await vscode.commands.executeCommand(
          'vscode.diff',
          diffDocuments.add(name, before),
          uri,
          `${name} (before this edit)`
        );
        return;
      }
    } catch {
      // Unreadable or gone. The snippets below still say what changed.
    }
  } else if (uri) {
    try {
      // A `Write` carries no previous version, so there is no honest diff to
      // draw. The file itself is the useful thing to open.
      await vscode.window.showTextDocument(uri, { preview: true });
      return;
    } catch {
      // Not on disk any more; fall through to what the transcript holds.
    }
  }

  await vscode.commands.executeCommand(
    'vscode.diff',
    diffDocuments.add(name, snippetSide(request.edits, 'before')),
    diffDocuments.add(name, snippetSide(request.edits, 'after')),
    `${name} (this edit)`
  );
}

/**
 * Open a file the transcript only named. Best-effort and silent on failure:
 * `path` came from `looksLikePath`'s guess at prose, not from a tool call
 * that touched a real file, so a wrong guess is expected often enough that
 * an error dialog about it would be noise rather than news.
 */
export async function openMentionedPath(
  root: string,
  path: string,
  line: number | undefined
): Promise<void> {
  try {
    const uri = resolvePath(root, path);
    if (!uri) {
      return;
    }
    const selection =
      line !== undefined
        ? new vscode.Range(Math.max(0, line - 1), 0, Math.max(0, line - 1), 0)
        : undefined;
    // `vscode.open` rather than `showTextDocument`, which refuses anything
    // binary ("File seems to be binary and cannot be opened as text") - and
    // the catch below swallowed it, so a screenshot, a PDF or a recording
    // named in a reply was a link that opened nothing. This hands each file to
    // whatever VS Code opens it with, and takes the same options: a text file
    // still opens at its line.
    await vscode.commands.executeCommand('vscode.open', uri, { preview: true, selection });
  } catch {
    // Not on disk, not a real path, or outside any workspace folder.
  }
}

/**
 * Read a file a `show_file` card shows, and post it back to the card.
 *
 * Every answer is posted, a missing file included: the card is waiting on
 * this and says "Loading" until something arrives.
 */
export async function postFilePreview(
  root: string,
  id: string,
  path: string,
  stage: VideoStage,
  post: Post
): Promise<void> {
  post({ type: 'filePreview', id, preview: await readPreview(root, path, stage) });
}

/**
 * What a preview card's buttons do. Through the host for all three, because
 * the panel can reach no file at all.
 *
 * Save as is the one that reports a failure. Opening and revealing fail only
 * when the file is gone, which the card already says; a save the user asked
 * for and did not get has to be said, or it reads as saved.
 */
export async function previewFileAction(
  root: string,
  action: FileAction,
  path: string
): Promise<void> {
  const uri = resolvePath(root, path);
  if (!uri) {
    return;
  }
  if (action === 'reveal') {
    await vscode.commands.executeCommand('revealFileInOS', uri);
    return;
  }
  if (action === 'open') {
    // Markdown opens RENDERED, which is what the card was showing; every
    // other kind goes to whatever VS Code opens it with.
    await vscode.commands.executeCommand(
      previewKindOf(path) === 'markdown' ? 'markdown.showPreview' : 'vscode.open',
      uri
    );
    return;
  }
  const downloads = join(homedir(), 'Downloads');
  const folder = existsSync(downloads) ? downloads : homedir();
  const target = await vscode.window.showSaveDialog({
    defaultUri: vscode.Uri.file(join(folder, baseName(path))),
  });
  if (!target) {
    return;
  }
  try {
    // The dialog has already asked about replacing an existing file.
    await vscode.workspace.fs.copy(uri, target, { overwrite: true });
  } catch (error) {
    void vscode.window.showErrorMessage(
      forNotification(`Could not save ${displayName(path)}: ${error instanceof Error ? error.message : String(error)}`)
    );
  }
}

/**
 * Which of these guessed paths are real, so the webview can style only a
 * confirmed one as clickable. A stat, not a read: existence is all a
 * `looksLikePath` guess needs answered, and reading every candidate a
 * message names would cost far more for nothing this is used for.
 */
export async function checkPaths(root: string, paths: string[], post: Post): Promise<void> {
  const existing: string[] = [];
  await Promise.all(
    paths.map(async (path) => {
      const uri = resolvePath(root, path);
      if (!uri) {
        return;
      }
      try {
        await vscode.workspace.fs.stat(uri);
        existing.push(path);
      } catch {
        // Not on disk, not a real path, or outside any workspace folder -
        // left out of the answer rather than reported, so a miss stays
        // exactly as unconfirmed as before this was asked.
      }
    })
  );
  if (existing.length > 0) {
    post({ type: 'pathsExist', paths: existing });
  }
}

/**
 * The body of one file-backed memory a `memory_recall` frame named without
 * its content, so the fold can show what was actually recalled rather than
 * just the path.
 *
 * Asked for when the row is drawn, same as `locateEdit` - the file is
 * outside the workspace (`~/.claude/...`), which is exactly what
 * `resolvePath`'s absolute-path branch is for. Silent on failure:
 * a memory file that moved or was deleted between the recall and the read
 * just leaves the row showing its path with no body.
 */
export async function readMemoryFile(root: string, path: string, post: Post): Promise<void> {
  const uri = resolvePath(root, path);
  // Confined to where memory files actually live. Nothing here is a user
  // gesture: the path arrives on a `memory_recall` frame and the contents go
  // straight into the panel, which with claude.ai remote control on is also
  // a route back off the machine. `resolvePath` deliberately accepts absolute
  // paths, because `~/.claude/...` is outside every workspace - so the limit
  // has to be these two roots rather than "not absolute".
  if (!uri || !withinRoots(uri.fsPath, memoryRoots(root))) {
    return;
  }
  try {
    const content = new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
    post({ type: 'memoryFileContent', path, content });
  } catch {
    // Gone, moved, or unreadable. The row stays without a body.
  }
}

export async function discardEdit(
  root: string,
  request: {
    editId: string;
    path: string;
    edits: { before: string; after: string }[];
  },
  post: Post
): Promise<void> {
  const uri = resolvePath(root, request.path);
  const name = forNotification(displayPath(request.path, root));
  if (!uri) {
    // The one caller here that WRITES, so this is the worst place to be
    // reaching a machine that is not this one. Said out loud rather than
    // dropped: unlike the rows that resolve a path on their own, this one is
    // a button someone pressed, and a press that does nothing reads as broken.
    void vscode.window.showErrorMessage(`${name} is not on this machine, so it cannot be undone here.`);
    return;
  }
  let current: string;
  try {
    current = new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
  } catch {
    void vscode.window.showErrorMessage(`Cannot read ${name} to undo the edit.`);
    return;
  }

  const before = reverseApply(current, request.edits);
  if (before === undefined) {
    // The same rule the diff view uses: the text this edit wrote has to be
    // there exactly once. Anything else and undoing it is a guess, which is
    // a far worse outcome for a button that writes to a file than a refusal.
    void vscode.window.showWarningMessage(
      `${name} has changed since this edit, so it cannot be undone from here.`
    );
    return;
  }

  const go = await vscode.window.showWarningMessage(
    `Undo this edit to ${name}?`,
    { modal: true, detail: 'The file goes back to how it was before this one change.' },
    'Discard'
  );
  if (go !== 'Discard') {
    return;
  }
  await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(before));
  // Only now: every path above this line leaves the file as it was, and a
  // row struck out over a file that never changed is a lie the panel tells.
  post({ type: 'editDiscarded', editId: request.editId });
  void vscode.window.showInformationMessage(`${name} put back.`);
}
