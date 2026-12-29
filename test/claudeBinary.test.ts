import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import {
  forgetResolvedExecutable,
  installCandidates,
  resolveClaudeExecutable,
} from '../src/claudeBinary';

const EXECUTABLE = process.platform === 'win32' ? 'claude.exe' : 'claude';

describe('resolveClaudeExecutable', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'companion-binary-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  function plantSdkCopy(root: string): string {
    const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
    const dest = path.join(
      root,
      'node_modules',
      '@anthropic-ai',
      `claude-agent-sdk-${process.platform}-${arch}`
    );
    mkdirSync(dest, { recursive: true });
    const file = path.join(dest, EXECUTABLE);
    writeFileSync(file, '');
    return file;
  }

  it('prefers an explicitly configured path', () => {
    const configured = path.join(dir, `my-${EXECUTABLE}`);
    writeFileSync(configured, '');
    plantSdkCopy(dir);

    expect(resolveClaudeExecutable(dir, configured)).toBe(configured);
  });

  it('ignores a configured path that does not exist', () => {
    const planted = plantSdkCopy(dir);
    expect(resolveClaudeExecutable(dir, path.join(dir, 'nope'))).toBe(planted);
  });

  it('ignores a configured path that is there and cannot be started', () => {
    const planted = plantSdkCopy(dir);
    // The folder it is in, which is what "Set its path" gets sooner or later.
    expect(resolveClaudeExecutable(dir, dir)).toBe(planted);
    // What `where claude` prints for a copy npm installed on Windows.
    const shim = path.join(dir, 'claude.cmd');
    writeFileSync(shim, '');
    expect(resolveClaudeExecutable(dir, shim)).toBe(process.platform === 'win32' ? planted : shim);
  });

  it('ignores a configured path that is only whitespace', () => {
    const planted = plantSdkCopy(dir);
    expect(resolveClaudeExecutable(dir, '   ')).toBe(planted);
  });

  it("finds the copy installed beside the extension - the development case", () => {
    const planted = plantSdkCopy(dir);
    expect(resolveClaudeExecutable(dir)).toBe(planted);
  });

  // Cursor, Windsurf, VSCodium, Insiders and a remote window keep extensions
  // in a folder of their own, not in ~/.vscode/extensions.
  it('borrows from the official extension installed beside this one', () => {
    forgetResolvedExecutable();
    const official = path.join(dir, 'anthropic.claude-code-2.1.0', 'resources', 'native-binary');
    mkdirSync(official, { recursive: true });
    writeFileSync(path.join(official, EXECUTABLE), '');
    const ours = path.join(dir, 'm00nreport.claude-code-companion-vscode-1.0.0');
    mkdirSync(ours);
    expect(resolveClaudeExecutable(ours)).toBe(path.join(official, EXECUTABLE));
    // A checkout's neighbours are whatever was cloned there.
    const checkout = path.join(dir, 'chatty');
    mkdirSync(checkout);
    expect(resolveClaudeExecutable(checkout)).not.toBe(path.join(official, EXECUTABLE));
  });

  it('does not look in a relative entry of PATH, which means the open folder', () => {
    expect(installCandidates(['.', 'bin'].join(path.delimiter), '/home/user').filter((at) => !path.isAbsolute(at))).toEqual([]);
  });

  it('returns undefined rather than a guess when nothing is installed', () => {
    // A packaged build with no official extension present: the SDK is then left
    // to resolve its own copy and report the failure itself.
    const result = resolveClaudeExecutable(path.join(dir, 'empty'));
    expect(result === undefined || result.endsWith(EXECUTABLE)).toBe(true);
  });
});

/**
 * A machine that is not this one. A Mac or a Linux box with Claude Code
 * installed natively has no official VS Code extension to borrow the binary
 * from, and a packaged build has no node_modules either - so PATH and the
 * places the native installer uses are the only two answers left.
 */
describe('a native install', () => {
  it('is looked for on PATH', () => {
    const candidates = installCandidates(
      ['/usr/bin', '/opt/tools/bin'].join(path.delimiter),
      '/home/friend'
    );
    const first = candidates.indexOf(path.join('/usr/bin', EXECUTABLE));
    expect(first).toBe(0);
    expect(candidates.indexOf(path.join('/opt/tools/bin', EXECUTABLE))).toBeGreaterThan(first);
  });

  it.runIf(process.platform === 'win32')('and in the package npm puts beside its scripts on PATH', () => {
    const npm = 'C:\\Users\\friend\\AppData\\Roaming\\npm';
    expect(installCandidates(npm, '/home/friend')).toContain(
      path.join(npm, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', EXECUTABLE)
    );
  });

  it('and where the installer puts it when PATH does not carry it', () => {
    // A GUI editor is not launched from a login shell, so its PATH routinely
    // lacks the directory the installer wrote to.
    const candidates = installCandidates('', '/home/friend');
    expect(candidates).toContain(path.join('/home/friend', '.local', 'bin', EXECUTABLE));
    expect(candidates.length).toBeGreaterThan(0);
  });

  it.runIf(process.platform === 'win32')('and where WinGet puts it, which reaches PATH only after a restart', () => {
    const packages = path.join('/home/friend', 'AppData', 'Local', 'Microsoft', 'WinGet', 'Packages');
    expect(installCandidates('', '/home/friend')).toContain(
      path.join(packages, 'Anthropic.ClaudeCode_Microsoft.Winget.Source_8wekyb3d8bbwe', EXECUTABLE)
    );
  });

  it('holds an empty or ragged PATH without inventing entries', () => {
    for (const value of ['', undefined, path.delimiter.repeat(3), `  ${path.delimiter} `]) {
      const candidates = installCandidates(value, '/home/friend');
      expect(candidates.every((candidate) => candidate.endsWith(EXECUTABLE))).toBe(true);
      expect(candidates.some((candidate) => candidate === EXECUTABLE)).toBe(false);
    }
  });
});

/**
 * The cache, and the one thing that makes caching a filesystem answer safe.
 *
 * The official extension AUTO-UPDATES, so the directory this resolves into
 * stops existing without anything telling the panel - which is exactly the
 * shape of bug a remembered path produces and a re-checked one cannot. See the
 * note on `resolved` in `claudeBinary.ts` for the measurements that decided
 * the cache is worth having at all.
 */
describe('the resolved executable is remembered but re-checked', () => {
  let dir: string;

  beforeEach(() => {
    forgetResolvedExecutable();
    dir = mkdtempSync(path.join(tmpdir(), 'companion-binary-cache-'));
  });

  afterEach(() => {
    forgetResolvedExecutable();
    rmSync(dir, { recursive: true, force: true });
  });

  function plant(root: string): string {
    const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
    const home = path.join(root, 'node_modules', '@anthropic-ai', `claude-agent-sdk-${process.platform}-${arch}`);
    mkdirSync(home, { recursive: true });
    const binary = path.join(home, EXECUTABLE);
    writeFileSync(binary, '');
    return binary;
  }

  it('answers the same path twice', () => {
    const planted = plant(dir);
    expect(resolveClaudeExecutable(dir)).toBe(planted);
    expect(resolveClaudeExecutable(dir)).toBe(planted);
  });

  it('does not hand back a binary that has since been removed', () => {
    const planted = plant(dir);
    expect(resolveClaudeExecutable(dir)).toBe(planted);
    // What an auto-update of the official extension does to the path we cached.
    rmSync(planted);
    expect(resolveClaudeExecutable(dir)).not.toBe(planted);
  });

  it('re-resolves when the configured path changes', () => {
    const planted = plant(dir);
    expect(resolveClaudeExecutable(dir)).toBe(planted);
    const configured = path.join(dir, `my-${EXECUTABLE}`);
    writeFileSync(configured, '');
    expect(resolveClaudeExecutable(dir, configured)).toBe(configured);
    expect(resolveClaudeExecutable(dir)).toBe(planted);
  });

  it('keeps a still-valid answer even when a higher-priority copy appears', () => {
    // The trade the cache makes, stated as a test rather than left to be
    // discovered. `resolveClaudeExecutable` prefers the SDK copy over the
    // official extension's, but once an answer is cached the ORDER is no
    // longer consulted - only whether the cached path still exists. So a copy
    // that appears later at a higher-priority location is not picked up until
    // the cached one goes away or the configured path changes.
    //
    // Reachable in exactly one situation and it is a development one: an
    // `npm install` that lands `node_modules` while the window is open. A
    // packaged build ships no `node_modules` at all, so nothing can appear
    // above the official extension there, and a reload fixes the dev case.
    // Worth the 50-candidate walk it saves on every call.
    const empty = path.join(dir, 'empty');
    mkdirSync(empty, { recursive: true });
    const first = resolveClaudeExecutable(empty);
    const planted = plant(empty);
    if (first === undefined) {
      // No install on this machine to fall through to, so the first call was a
      // miss - and a miss is never cached.
      expect(resolveClaudeExecutable(empty)).toBe(planted);
      return;
    }
    expect(resolveClaudeExecutable(empty)).toBe(first);
    forgetResolvedExecutable();
    expect(resolveClaudeExecutable(empty)).toBe(planted);
  });
});
