import { describe, it, expect } from 'vitest';
import {
  activeFileFrom,
  activeFileLine,
  fileReference,
  sameActiveFile,
} from '../src/activeSelection';

const editor = (
  fsPath: string,
  selection?: { startLine: number; endLine: number },
  scheme = 'file'
) => ({
  scheme,
  fsPath,
  selection: {
    startLine: selection?.startLine ?? 0,
    endLine: selection?.endLine ?? 0,
    isEmpty: selection === undefined,
  },
});

describe('activeFileFrom', () => {
  it('is the open file, relative to the workspace', () => {
    expect(activeFileFrom(editor('c:/m00nsolutions/src/a.ts'), 'c:/m00nsolutions')).toEqual({
      path: 'src/a.ts',
    });
  });

  it('counts lines from one, the way every reference in the chat does', () => {
    // VS Code counts from zero, so an off-by-one here points the model at the
    // wrong line and nothing about the answer looks wrong.
    expect(
      activeFileFrom(editor('c:/w/a.ts', { startLine: 41, endLine: 50 }), 'c:/w')
    ).toEqual({ path: 'a.ts', startLine: 42, endLine: 51 });
  });

  it('carries no lines when nothing is selected', () => {
    expect(activeFileFrom(editor('c:/w/a.ts'), 'c:/w')).toEqual({ path: 'a.ts' });
  });

  it('ignores everything that is not a file on disk', () => {
    // All of these arrive as text editors and none is a path Claude can read.
    for (const scheme of ['output', 'untitled', 'git', 'vscode-settings', 'vscode-userdata']) {
      expect(activeFileFrom(editor('c:/w/a.ts', undefined, scheme), 'c:/w')).toBeUndefined();
    }
  });

  it('is undefined when no editor is open at all', () => {
    expect(activeFileFrom(undefined, 'c:/w')).toBeUndefined();
  });

  it('stays absolute for a file outside the workspace', () => {
    expect(activeFileFrom(editor('d:/elsewhere/a.ts'), 'c:/w')).toEqual({
      path: 'd:/elsewhere/a.ts',
    });
  });
});

describe('fileReference', () => {
  it('is the bare path when nothing is selected', () => {
    expect(fileReference({ path: 'src/a.ts' })).toBe('src/a.ts');
  });

  it('is one line when the selection is inside one', () => {
    expect(fileReference({ path: 'src/a.ts', startLine: 42, endLine: 42 })).toBe('src/a.ts:42');
  });

  it('is a range when it spans several', () => {
    expect(fileReference({ path: 'src/a.ts', startLine: 42, endLine: 51 })).toBe('src/a.ts:42-51');
  });

  it('survives a start with no end', () => {
    expect(fileReference({ path: 'src/a.ts', startLine: 42 })).toBe('src/a.ts:42');
  });
});

describe('activeFileLine', () => {
  it('says the file is merely open when nothing is selected', () => {
    // The label is the whole point: a path the user never mentioned is
    // otherwise indistinguishable from one they attached on purpose.
    expect(activeFileLine({ path: 'src/a.ts' })).toBe('src/a.ts (open in the editor)');
  });

  it('says the lines were selected when they were', () => {
    expect(activeFileLine({ path: 'src/a.ts', startLine: 42, endLine: 51 })).toBe(
      'src/a.ts:42-51 (selected in the editor)'
    );
  });
});

describe('sameActiveFile', () => {
  it('is the same while the cursor moves inside one selection', () => {
    const a = { path: 'src/a.ts', startLine: 42, endLine: 51 };
    expect(sameActiveFile(a, { ...a })).toBe(true);
  });

  it('is different once the selection grows', () => {
    expect(
      sameActiveFile(
        { path: 'src/a.ts', startLine: 42, endLine: 51 },
        { path: 'src/a.ts', startLine: 42, endLine: 52 }
      )
    ).toBe(false);
  });

  it('is different once the file changes', () => {
    expect(sameActiveFile({ path: 'src/a.ts' }, { path: 'src/b.ts' })).toBe(false);
  });

  it('handles either side being nothing', () => {
    expect(sameActiveFile(undefined, undefined)).toBe(true);
    expect(sameActiveFile({ path: 'a.ts' }, undefined)).toBe(false);
    expect(sameActiveFile(undefined, { path: 'a.ts' })).toBe(false);
  });
});
