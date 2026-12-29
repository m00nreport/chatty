import * as vscode from 'vscode';
import type { OpenFile } from '../saveBeforeRead';

/**
 * Every file open in this window with changes not saved yet, notebooks
 * included. Only what has a file behind it: saving an untitled document would
 * ask the user where to put it, and a notebook's cells are saved with the
 * notebook.
 */
export function unsavedFiles(): OpenFile[] {
  return [...vscode.workspace.textDocuments, ...vscode.workspace.notebookDocuments]
    .filter((document) => document.isDirty && document.uri.scheme === 'file')
    .map((document) => ({
      path: document.uri.fsPath,
      version: document.version,
      save: () => document.save(),
    }));
}
