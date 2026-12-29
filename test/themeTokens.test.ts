import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import * as path from 'node:path';

/**
 * The verify harness stands in for VS Code by declaring the `--vscode-*`
 * variables it injects. A name the CSS reads and the harness does not declare
 * falls back silently, so the screenshot is of a panel nobody will ever see -
 * and it looks fine, which is why this is a test and not a note.
 *
 * `scripts/themes.mjs` says as much in its own header; this is the check that
 * keeps the claim true.
 */
const root = path.join(__dirname, '..');
const CSS = readFileSync(path.join(root, 'webview-ui', 'src', 'main.css'), 'utf8');
const THEMES = readFileSync(path.join(root, 'scripts', 'themes.mjs'), 'utf8');

/**
 * The CSS is not the only place a token is read.
 *
 * A component that picks a colour at runtime - the per-domain ink on a web
 * search's sources, say - writes the `var(--token)` string in TSX, where this
 * guard could not see it. Same failure either way: an undeclared name falls
 * back silently and the screenshot is of a panel nobody will ever see.
 */
function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return sourceFiles(full);
    }
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

const COMPONENTS = sourceFiles(path.join(root, 'webview-ui', 'src'))
  .map((file) => readFileSync(file, 'utf8'))
  .join('\n');

const read = new Set(
  [...`${CSS}\n${COMPONENTS}`.matchAll(/--vscode-[a-zA-Z-]+/g)].map((m) => m[0])
);
const declared = new Set([...THEMES.matchAll(/'(--vscode-[a-zA-Z-]+)'/g)].map((m) => m[1]));

/** Whichever theme object a name lands in, it has to land in both. */
function namesIn(theme: 'DARK' | 'LIGHT'): Set<string> {
  const body = THEMES.slice(THEMES.indexOf(`export const ${theme} =`));
  const end = body.indexOf('\n};');
  return new Set(
    [...body.slice(0, end).matchAll(/'(--vscode-[a-zA-Z-]+)'/g)].map((m) => m[1])
  );
}

describe('the themes the panel is screenshotted in', () => {
  it('declares every variable the CSS reads', () => {
    const missing = [...read].filter((name) => !declared.has(name)).sort();
    expect(missing).toEqual([]);
  });

  it('declares them in both themes, not just the one anyone runs', () => {
    const dark = namesIn('DARK');
    const light = namesIn('LIGHT');
    const shared = [...THEMES.matchAll(/'(--vscode-[a-zA-Z-]+)'/g)]
      .map((m) => m[1])
      .filter((name) => THEMES.indexOf(`'${name}'`) < THEMES.indexOf('export const DARK'));
    for (const name of read) {
      if (shared.includes(name)) {
        continue;
      }
      expect(dark.has(name), `${name} in DARK`).toBe(true);
      expect(light.has(name), `${name} in LIGHT`).toBe(true);
    }
  });
});
