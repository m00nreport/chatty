import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import * as path from 'node:path';

/**
 * The other half of `themeTokens.test.ts`.
 *
 * That one checks the names VS Code injects. These are the names we invent
 * ourselves - `--surface`, `--radius`, `--mono` - and nobody injects those, so
 * a name read and never defined resolves to nothing at all. The panel then
 * paints whatever the property's initial value is and looks merely a bit off,
 * which is why it can ship: `--overlay-hover` and `--overlay-press` were read
 * at seven sites and defined at none, and the only reason it was survivable is
 * that each site carried a literal fallback. Four different fallbacks, so
 * "hover" was four shades depending on which control you were on.
 */
const root = path.join(__dirname, '..');

/**
 * A token named in prose is not a token read. Both halves of this file scan
 * for `var(--x)` and for `--x:`, and a comment demonstrating either would be
 * indistinguishable from the real thing.
 */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '');
}

const CSS = stripComments(
  readFileSync(path.join(root, 'webview-ui', 'src', 'main.css'), 'utf8')
);

/**
 * The CSS is not the only place a token is read - a component that picks a
 * colour at runtime writes the `var(--token)` string in TSX. Same helper as
 * `themeTokens.test.ts`, same reason.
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
  .map((file) => stripComments(readFileSync(file, 'utf8')))
  .join('\n');

/** `--vscode-*` is VS Code's to define and `themeTokens.test.ts` covers it. */
const ours = (name: string) => !name.startsWith('--vscode-');

const read = new Set(
  [...`${CSS}\n${COMPONENTS}`.matchAll(/var\(\s*(--[a-zA-Z][\w-]*)/g)]
    .map((m) => m[1])
    .filter(ours)
);

/** A definition is a declaration at the head of its line, in any rule. */
const defined = new Set(
  [...CSS.matchAll(/^\s*(--[a-zA-Z][\w-]*)\s*:/gm)].map((m) => m[1]).filter(ours)
);

describe('the tokens the panel defines for itself', () => {
  it('defines every one it reads', () => {
    const missing = [...read].filter((name) => !defined.has(name)).sort();
    expect(missing).toEqual([]);
  });

  it('never re-supplies one as a fallback', () => {
    // `var(--vscode-x, ...)` needs its fallback: VS Code may not inject that
    // name. `var(--ours, ...)` cannot need one - we control the definition -
    // so the fallback is either dead weight or a second, disagreeing value
    // that only shows when the definition is missing. Which is the shape the
    // overlay bug had: the fallbacks were the reason it stayed invisible.
    const hedged = [...CSS.matchAll(/var\(\s*(--[a-zA-Z][\w-]*)\s*,/g)]
      .map((m) => m[1])
      .filter(ours);
    expect([...new Set(hedged)].sort()).toEqual([]);
  });
});
