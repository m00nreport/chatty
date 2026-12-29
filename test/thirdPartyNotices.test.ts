import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';

/**
 * The licences of everything bundled into the extension travel with it, in
 * `THIRD-PARTY-NOTICES.txt`. `npm run notices` writes the file by asking the
 * bundlers; this only notices that it was not run after a dependency moved.
 */
const root = path.join(__dirname, '..');
const read = (name: string) => readFileSync(path.join(root, name), 'utf8');
const LISTED = new Map(
  [...read('THIRD-PARTY-NOTICES.txt').matchAll(/^((?:@[\w.-]+\/)?[\w.-]+) (\d+\.\d+\.\S+) \(.+\)$/gm)].map((match) => [match[1]!, match[2]!])
);
const LOCKED = new Set(
  Object.entries((JSON.parse(read('package-lock.json')) as { packages: Record<string, { version?: string }> }).packages).map(
    ([folder, { version }]) => `${folder.split('node_modules/').pop()} ${version}`
  )
);

describe('the third-party notices', () => {
  it('name every package the extension depends on to run', () => {
    const { dependencies } = JSON.parse(read('package.json')) as { dependencies: Record<string, string> };
    expect(Object.keys(dependencies).filter((name) => !LISTED.has(name)), 'run `npm run notices`').toEqual([]);
  });

  it('name the versions that are installed', () => {
    expect(LISTED.size).toBeGreaterThan(20);
    const stale = [...LISTED].map(([name, version]) => `${name} ${version}`).filter((entry) => !LOCKED.has(entry));
    expect(stale, 'run `npm run notices`').toEqual([]);
  });

  // Beside the notices because it reads the same file: a pull request that
  // points one package at another server runs that server's code on install,
  // and a lock file's diff is the one nobody reads.
  it('come from the npm registry and nowhere else', () => {
    const { packages } = JSON.parse(read('package-lock.json')) as { packages: Record<string, { resolved?: string; integrity?: string }> };
    const fetched = Object.entries(packages).filter(([, { resolved }]) => resolved !== undefined);
    expect(fetched.length).toBeGreaterThan(100);
    expect(fetched.filter(([, { resolved, integrity }]) => !resolved!.startsWith('https://registry.npmjs.org/') || !integrity)).toEqual([]);
  });

  it('are in the package', () => {
    expect(read('.vscodeignore')).toMatch(/^!THIRD-PARTY-NOTICES\.txt$/m);
  });
});
