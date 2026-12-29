import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import {
  compareVersions,
  inOfficialInstall,
  officialInstalls,
  OFFICIAL_PREFIX,
} from '../src/claudeInstall';

describe('ordering two versions of the official extension', () => {
  it('reads them as numbers, not as text', () => {
    // The defect this file exists for. Both places that walked the extensions
    // directory sorted lexicographically and called it newest-first, and as
    // strings '1.10.0' sorts BEFORE '1.9.0' - one character in, 1 is less
    // than 9. So with both installed, the older one won and the comment above
    // the sort said the opposite.
    expect(compareVersions('1.10.0', '1.9.0')).toBeGreaterThan(0);
    expect(compareVersions('2.0.0', '1.99.99')).toBeGreaterThan(0);
    expect(compareVersions('1.2.3', '1.2.3')).toBe(0);
  });

  it('treats a missing segment as zero rather than as unknown', () => {
    expect(compareVersions('2.1', '2.1.0')).toBe(0);
    expect(compareVersions('2.1.1', '2.1')).toBeGreaterThan(0);
  });

  it('does not throw on a segment that is not a number', () => {
    // A pre-release suffix loses to the plain version, which is the right way
    // round and, more to the point, is not a crash on startup.
    expect(compareVersions('2.1.0-beta', '2.1.0')).toBeLessThanOrEqual(0);
    expect(() => compareVersions('', '1.0.0')).not.toThrow();
  });
});

describe('finding the official install', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'companion-installs-'));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  function plant(version: string, file?: string[]): void {
    const dir = path.join(root, `${OFFICIAL_PREFIX}${version}`);
    mkdirSync(dir, { recursive: true });
    if (file) {
      mkdirSync(path.join(dir, ...file.slice(0, -1)), { recursive: true });
      writeFileSync(path.join(dir, ...file), '');
    }
  }

  it('puts the newest first, with the version read as a version', () => {
    plant('1.9.0');
    plant('1.10.0');
    plant('2.1.241');
    expect(officialInstalls(root).map((p) => path.basename(p))).toEqual([
      `${OFFICIAL_PREFIX}2.1.241`,
      `${OFFICIAL_PREFIX}1.10.0`,
      `${OFFICIAL_PREFIX}1.9.0`,
    ]);
  });

  it('ignores anything that is not an official install', () => {
    plant('1.0.0');
    mkdirSync(path.join(root, 'some.other-extension-9.9.9'), { recursive: true });
    expect(officialInstalls(root)).toHaveLength(1);
  });

  it('walks past a newer install that does not have the file', () => {
    // Not a hypothetical: an install can be present with a file missing - a
    // partial update, or a platform that build shipped no binary for. Taking
    // the newest and stopping would find nothing and report none installed.
    plant('2.0.0');
    plant('1.0.0', ['resources', 'native-binary', 'claude']);
    const found = inOfficialInstall(['resources', 'native-binary', 'claude'], root);
    expect(found).toContain(`${OFFICIAL_PREFIX}1.0.0`);
  });

  it('prefers the newest that does have it', () => {
    plant('1.0.0', ['resources', 'native-binary', 'claude']);
    plant('1.10.0', ['resources', 'native-binary', 'claude']);
    expect(inOfficialInstall(['resources', 'native-binary', 'claude'], root)).toContain(
      `${OFFICIAL_PREFIX}1.10.0`
    );
  });

  it('answers nothing when there is no extensions directory at all', () => {
    // A supported way to run: a native claude on PATH needs no official
    // extension, so this is not an error condition.
    expect(officialInstalls(path.join(root, 'not-here'))).toEqual([]);
    expect(inOfficialInstall(['anything'], path.join(root, 'not-here'))).toBeUndefined();
  });
});
