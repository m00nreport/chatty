import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';

/**
 * What the manifest promises and what `activate` actually registers.
 *
 * Nothing holds these two halves together at build time, and both directions
 * fail silently. A contributed command with no handler is a palette entry that
 * does nothing when picked - VS Code shows it, runs it, and reports
 * "command not found" only at that moment. A handler with no contribution is
 * the mirror: code nobody can reach, because a command is only offered to a
 * user through the manifest.
 *
 * Read as text rather than exercised: `activate` needs the extension host, and
 * this is a comparison of two derived sets, so a `vscode` stub would add a
 * second thing to keep true without checking anything more.
 */
const root = path.join(__dirname, '..');

interface Entry {
  command?: string;
}

interface Contributes {
  commands: Entry[];
  keybindings?: Entry[];
  menus?: Record<string, Entry[]>;
}

const contributes: Contributes = JSON.parse(
  readFileSync(path.join(root, 'package.json'), 'utf8')
).contributes;

const EXTENSION = readFileSync(path.join(root, 'src', 'extension.ts'), 'utf8');

const contributed = contributes.commands.map((entry) => entry.command as string);

/**
 * The id argument of every `registerCommand` call, however the call is wrapped.
 * Half of them put the id on its own line, so this cannot be line-based.
 */
const registered = [...EXTENSION.matchAll(/registerCommand\(\s*['"]([^'"]+)['"]/g)].map(
  (match) => match[1]
);

describe('the commands this extension offers', () => {
  it('is found at all - a rename must fail here, not go quiet', () => {
    // Two empty sets are equal, so a regex that stopped matching would turn
    // this whole file green while checking nothing.
    expect(contributed.length).toBeGreaterThanOrEqual(6);
    expect(registered.length).toBeGreaterThanOrEqual(6);
  });

  it('has a handler for every one the manifest declares', () => {
    const unhandled = contributed.filter((id) => !registered.includes(id)).sort();
    expect(unhandled, `contributed with no registerCommand: ${unhandled.join(', ')}`).toEqual([]);
  });

  it('declares every handler it registers, or nobody can reach it', () => {
    const unreachable = registered.filter((id) => !contributed.includes(id)).sort();
    expect(
      unreachable,
      `registered but not in contributes.commands: ${unreachable.join(', ')}`
    ).toEqual([]);
  });

  it('declares each of them exactly once', () => {
    // A duplicate id in either half is one of the two entries being dead, and
    // the set comparison above cannot see it.
    expect(new Set(contributed).size).toBe(contributed.length);
    expect(new Set(registered).size).toBe(registered.length);
  });
});

/**
 * Menus and keybindings name a command by id and are not checked by anything.
 * VS Code drops an entry pointing at a command that does not exist - no error,
 * no log line, just a button that is not there.
 */
describe('what the menus and keybindings point at', () => {
  const menuEntries = Object.entries(contributes.menus ?? {}).flatMap(([menu, entries]) =>
    entries.map((entry) => ({ where: `menus.${menu}`, id: entry.command }))
  );
  const keyEntries = (contributes.keybindings ?? []).map((entry) => ({
    where: 'keybindings',
    id: entry.command,
  }));
  // A submenu entry carries no `command`, and is not what this is about.
  const referenced = [...menuEntries, ...keyEntries].filter(
    (entry): entry is { where: string; id: string } => typeof entry.id === 'string'
  );

  it('is found at all', () => {
    expect(referenced.length).toBeGreaterThanOrEqual(1);
  });

  it('exists in contributes.commands', () => {
    const dangling = referenced
      .filter((entry) => !contributed.includes(entry.id))
      .map((entry) => `${entry.where} -> ${entry.id}`)
      .sort();
    expect(dangling, `silently dropped by VS Code: ${dangling.join(', ')}`).toEqual([]);
  });
});

describe('the id prefix the commands share', () => {
  it('is one prefix and not several', () => {
    // Measured off the ids rather than written down here, so that renaming the
    // extension is one edit and not two. What is being checked is uniformity:
    // a command that drifts to its own namespace still works, and then reads
    // as somebody else's in the palette.
    for (const id of contributed) {
      expect(id, `${id} has no dotted prefix`).toContain('.');
    }
    const prefixes = new Set(contributed.map((id) => id.slice(0, id.indexOf('.'))));
    expect([...prefixes]).toHaveLength(1);
    expect([...prefixes][0]).not.toBe('');
  });

  it('is worn by every id, including the ones only a menu invokes', () => {
    const prefix = `${contributed[0].slice(0, contributed[0].indexOf('.'))}.`;
    const strays = contributed.filter((id) => !id.startsWith(prefix)).sort();
    expect(strays, `outside ${prefix}: ${strays.join(', ')}`).toEqual([]);
  });
});
