/**
 * Saving what the user has typed and not saved, before Claude reads the file.
 *
 * Claude reads the disk and VS Code holds an unsaved edit in memory. So Claude
 * saw the old text, and its own edit then collided with the user's: VS Code
 * refuses to save over a file that changed underneath it.
 *
 * Asked from a `PreToolUse` hook, which the CLI waits for. Measured with
 * `scripts/probe-save-before-read.mjs`: Read returns what was just saved, an
 * Edit lands on top of it, and a Write is refused until Claude has read the
 * file again, so nothing typed is lost to either. A subagent's calls and a
 * Code Mode script's go through the same hook.
 *
 * Two readers are not covered. A shell command (`grep`, a test run) names no
 * file here, and saving everything on every command would save half-typed code
 * all day. And an `@path` typed out by hand is read by the CLI before any hook
 * runs; one picked from the list goes as a path that Claude reads itself.
 *
 * Nothing here imports `vscode`, so the decisions are checkable.
 */

import { realpathSync } from 'node:fs';
import { logError } from './log';
import { withinRoots } from './sessionState';

/** A file open in VS Code with changes not saved yet. */
export type OpenFile = {
  /** As `Uri.fsPath` spells it. */
  path: string;
  /** Goes up with every change, which is what makes a refused save worth retrying. */
  version: number;
  /** False when VS Code did not save it, and has told the user why. */
  save(): PromiseLike<boolean>;
};

/**
 * How long Claude waits for a save. One is milliseconds, but format on save
 * takes as long as the formatter does; past this it reads what is on disk.
 */
export const SAVE_LIMIT_MS = 5000;

/**
 * An open file's path as VS Code has it and with every link followed. VS Code
 * keeps the spelling a folder was opened with, and a process started in a
 * linked folder can report the real one, so Claude may name either.
 *
 * Only ever asked of the user's own open files, never of the path Claude named:
 * the hook runs before anybody has allowed that one, and on Windows following
 * `\\server\share` signs in to the server.
 */
function spellings(openFile: string): string[] {
  try {
    return [openFile, realpathSync.native(openFile)];
  } catch {
    // Deleted under the editor.
    return [openFile];
  }
}

/**
 * The function the hook calls with the file, or the folder, Claude is about to
 * read, and the folders its session works in. Both getters are asked at that
 * moment: files are typed in and the setting is flipped while a session runs.
 *
 * Only inside those folders. The hook runs before the card is drawn for a read
 * anywhere else, and saving first would do something the user may then refuse.
 */
export function createFileSaver(
  unsaved: () => readonly OpenFile[],
  enabled: () => boolean
): (target: string, folders: readonly string[]) => Promise<void> {
  /** The version of each file VS Code would not save, by path. */
  const refused = new Map<string, number>();

  const save = async (file: OpenFile): Promise<void> => {
    try {
      if (await file.save()) {
        refused.delete(file.path);
        return;
      }
    } catch (error) {
      logError(`could not save ${file.path} before Claude read it`, error);
    }
    refused.set(file.path, file.version);
  };

  return async (target, folders) => {
    if (!enabled()) {
      return;
    }
    const candidates = unsaved().filter(
      (file) => withinRoots(file.path, [...folders]) && refused.get(file.path) !== file.version
    );
    if (candidates.length === 0) {
      return;
    }
    const due = candidates.filter((file) => spellings(file.path).some((name) => withinRoots(name, [target])));
    if (due.length === 0) {
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, SAVE_LIMIT_MS);
    });
    await Promise.race([Promise.all(due.map(save)), limit]);
    clearTimeout(timer);
  };
}
