import { describe, it, expect, vi } from 'vitest';

vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  createSdkMcpServer: (options: unknown) => ({ type: 'sdk', ...(options as object) }),
  tool: (name: string) => ({ name }),
}));

import { usableExcludes } from '../src/sessionManager/sessionOptions';

/**
 * Excluding an instruction file must never take away the one belonging to the
 * folder that is open.
 *
 * The setting is for dropping a CLAUDE.md from ABOVE the project - a monorepo
 * root whose rules do not govern the folder you opened. The trap is that it is
 * window-scoped while a user naturally saves it under User settings, so it
 * follows them into the very folder the excluded file governs. Reported by the
 * owner the day it shipped, before it had a chance to bite: he excluded
 * `C:/m00nsolutions/CLAUDE.md` while working a folder below it, then realised
 * the same setting would strip that project of its own instructions the moment
 * he opened it.
 *
 * The failure would have been silent. Nothing on screen says an instruction
 * file is missing; the session simply stops following rules it was written to
 * follow.
 */
const ROOT = 'C:\\m00nsolutions';
const NESTED = 'C:\\m00nsolutions\\claude-code-companion';
/** A backslash separates folders on Windows only; elsewhere it is a letter in a file's name. */
const onWindows = it.runIf(process.platform === 'win32');

describe('usableExcludes', () => {
  it('keeps an exclusion aimed at a parent folder', () => {
    // The case the setting exists for, and the owner's own configuration.
    expect(usableExcludes(NESTED, ['C:/m00nsolutions/CLAUDE.md'])).toEqual([
      'C:/m00nsolutions/CLAUDE.md',
    ]);
  });

  it('drops the same exclusion once that folder is the one open', () => {
    expect(usableExcludes('/work', ['/work/CLAUDE.md'])).toEqual([]);
  });

  onWindows('drops it on a Windows path too', () => {
    expect(usableExcludes(ROOT, ['C:/m00nsolutions/CLAUDE.md'])).toEqual([]);
  });

  onWindows('matches whatever way the path is spelled', () => {
    // Windows is case-insensitive and takes either separator, so a guard that
    // only caught one spelling would be a guard in name only.
    for (const spelling of [
      'C:/m00nsolutions/CLAUDE.md',
      'c:/m00nsolutions/claude.md',
      'C:\\m00nsolutions\\CLAUDE.md',
      'C:/m00nsolutions//CLAUDE.md'.replace('//', '/'),
    ]) {
      expect(usableExcludes(ROOT, [spelling])).toEqual([]);
    }
  });

  it('drops a glob that would sweep up the open folder too', () => {
    // The most dangerous entry anyone is likely to write: it reads as "ignore
    // CLAUDE.md everywhere" and would leave every project without its own.
    expect(usableExcludes(ROOT, ['**/CLAUDE.md'])).toEqual([]);
    expect(usableExcludes(NESTED, ['**/CLAUDE.md'])).toEqual([]);
  });

  it('keeps a glob that cannot reach the open folder', () => {
    const patterns = ['C:/other/**/CLAUDE.md'];
    expect(usableExcludes(ROOT, patterns)).toEqual(patterns);
  });

  it('leaves a nested CLAUDE.md alone, which is a real thing to want gone', () => {
    // Only the open folder's OWN file is protected. One deeper in the tree is
    // fair game, and stripping it is a deliberate choice rather than a mistake.
    const patterns = ['C:/m00nsolutions/claude-code-companion/CLAUDE.md'];
    expect(usableExcludes(ROOT, patterns)).toEqual(patterns);
  });

  it('does not treat a single star as crossing folders', () => {
    // `*` stops at a separator, so this names a file beside the root rather
    // than the root's own, and must survive.
    const patterns = ['C:/m00nsolutions/*/CLAUDE.md'];
    expect(usableExcludes(ROOT, patterns)).toEqual(patterns);
  });

  it('passes an empty list straight through', () => {
    expect(usableExcludes(ROOT, [])).toEqual([]);
  });

  it('keeps the entries it does not recognise rather than guessing', () => {
    // An unrelated path is the CLI's business, not ours: this guard answers
    // one question, and anything that is not the open folder's own file is
    // none of it.
    const patterns = ['/home/someone/.claude/CLAUDE.md', 'D:/work/CLAUDE.md'];
    expect(usableExcludes(ROOT, patterns)).toEqual(patterns);
  });
});

/**
 * The drive letter is part of the match, and only on the CLI's side.
 *
 * `vscode.Uri.fsPath` hands the panel a LOWER-case drive, the setting is typed
 * with an upper-case one, and the CLI matches `claudeMdExcludes` with
 * picomatch, which is case-sensitive. Measured 2026-08-28 by
 * `scripts/probe-exclude-case.mjs`: a `c:` cwd with a `C:/` pattern excluded
 * nothing at all - 32753 tokens, the same as no exclusion - while either
 * spelling matched to its own case took it to 5931.
 *
 * The guard above cannot see this, deliberately: it compares
 * case-insensitively because Windows treats the two spellings as one file.
 * Which is exactly how the panel came to report the exclusion as APPLIED, in
 * the context pill's tooltip, while the file kept loading.
 */
describe('usableExcludes drive-letter case', () => {
  const LOWER_NESTED = 'c:/m00nsolutions/claude-code-companion';

  it('spells the drive the way the cwd does, so the CLI can match it', () => {
    expect(usableExcludes(LOWER_NESTED, ['C:/m00nsolutions/CLAUDE.md'])).toEqual([
      'c:/m00nsolutions/CLAUDE.md',
    ]);
  });

  it('raises it back when the cwd has an upper-case drive', () => {
    expect(usableExcludes(NESTED, ['c:/m00nsolutions/CLAUDE.md'])).toEqual([
      'C:/m00nsolutions/CLAUDE.md',
    ]);
  });

  it('still drops the open folder’s own file whichever way either is spelled', () => {
    expect(usableExcludes('c:/m00nsolutions', ['C:/m00nsolutions/CLAUDE.md'])).toEqual([]);
  });

  it('leaves a different drive alone', () => {
    // Rewriting D: to match a C: cwd would name a file that does not exist.
    expect(usableExcludes(LOWER_NESTED, ['D:/work/CLAUDE.md'])).toEqual(['D:/work/CLAUDE.md']);
  });

  it('leaves a pattern with no drive letter alone', () => {
    expect(usableExcludes(LOWER_NESTED, ['**/vendor/CLAUDE.md'])).toEqual(['**/vendor/CLAUDE.md']);
  });
});
