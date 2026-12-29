import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import * as path from 'node:path';
import ts from 'typescript';

/**
 * No text this extension ships carries the owner's language, or names one.
 *
 * 0.6.0 titled English conversations in Russian for users who had never
 * written a word of it: the title prompt said "A Russian message gets a
 * Russian title", written to fix the owner's own report, and the model behind
 * it changed. See docs/POSTMORTEMS.md, 2026-10-14. The owner is one user and
 * writes in Russian; a word of his language, or a language named as an
 * example, in a string every install sends is a bias every user carries.
 *
 * Swept rather than listed, and string literals rather than lines - the
 * TypeScript parser tells a literal from a comment, which a line regex cannot,
 * and comments may say anything. A literal that truly has to carry one is
 * declared below with the reason, the way `survivesReload.ts` declares state.
 */
const REPO = path.join(__dirname, '..');
const ROOTS = ['src', path.join('webview-ui', 'src')].map((root) => path.join(REPO, root));

const CYRILLIC = /[Ѐ-ӿ]/;

/**
 * A tripwire, not a proof: the languages most likely to be written into a
 * prompt as an example. Cyrillic is the check that matters for the owner's
 * own language; this catches the same mistake made in English words.
 */
const LANGUAGE_NAME =
  /\b(?:English|Russian|Ukrainian|German|Spanish|French|Italian|Portuguese|Polish|Chinese|Japanese|Korean)\b/i;

/** `file` relative to the repo, `text` the literal exactly, and why it may stay. */
const ALLOWED: { file: string; text: string; why: string }[] = [];

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? sources(full) : /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

/**
 * Every string, template, regex and JSX text literal in `source` that carries
 * either mark. A regex counts: a word matched in an answer is still a word of
 * that language in the bundle.
 */
function flaggedLiterals(fileName: string, source: string): string[] {
  const file = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    false,
    fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  );
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (
      (ts.isStringLiteral(node) ||
        ts.isTemplateLiteralToken(node) ||
        ts.isRegularExpressionLiteral(node) ||
        ts.isJsxText(node)) &&
      (CYRILLIC.test(node.text) || LANGUAGE_NAME.test(node.text))
    ) {
      found.push(node.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

describe('text every install ships', () => {
  it("carries no Cyrillic and names no language, outside the declared exceptions", () => {
    const undeclared = ROOTS.flatMap(sources).flatMap((full) => {
      const file = path.relative(REPO, full).split(path.sep).join('/');
      return flaggedLiterals(full, readFileSync(full, 'utf8'))
        .filter((text) => !ALLOWED.some((allowed) => allowed.file === file && allowed.text === text))
        .map((text) => `${file}: ${JSON.stringify(text)}`);
    });
    expect(undeclared).toEqual([]);
  });

  it('would have caught the 0.6.0 title rule', () => {
    const rule =
      "const LANGUAGE_RULE = 'ALWAYS write the title in the language of the message. A Russian message gets a Russian title, an English message an English one.';";
    expect(flaggedLiterals('rule.ts', rule)).toHaveLength(1);
  });

  it('leaves comments alone, which may name anything', () => {
    expect(flaggedLiterals('note.ts', '// a Russian title\n/* по-русски */\nconst x = 1;')).toEqual([]);
  });

  it('declares no exception that no longer exists', () => {
    const stale = ALLOWED.filter(
      ({ file, text }) => !flaggedLiterals(file, readFileSync(path.join(REPO, file), 'utf8')).includes(text)
    );
    expect(stale).toEqual([]);
  });
});
