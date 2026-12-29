import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import * as path from 'node:path';
import { KEY, arrowStep } from '../webview-ui/src/keys';

/**
 * `KEY` exists so that a mistyped key is a compile error rather than a branch
 * that never fires, and tsc does that job on its own. What tsc cannot check is
 * the two things below.
 *
 * The first is the VALUES. They are the DOM's spellings, and the compiler is
 * happy with any string at all in that position - so `space: 'Space'` would
 * pass every type check in the panel while turning the space bar off. Pinning
 * them here is pinning the one part of the file the type system does not hold.
 *
 * The second is that the file is actually being USED. The whole benefit is
 * lost quietly, one handler at a time, by writing the literal again - so the
 * components are scanned for a raw comparison rather than trusted to keep the
 * habit.
 */
describe('KEY', () => {
  it('carries the DOM spellings, which are what the browser compares against', () => {
    expect(KEY).toEqual({
      enter: 'Enter',
      escape: 'Escape',
      tab: 'Tab',
      space: ' ',
      up: 'ArrowUp',
      down: 'ArrowDown',
      left: 'ArrowLeft',
      right: 'ArrowRight',
      home: 'Home',
      end: 'End',
    });
  });

  it('names each key once - two names for one spelling is two habits', () => {
    const values = Object.values(KEY);
    expect(new Set(values).size).toBe(values.length);
  });
});

describe('arrowStep', () => {
  it('sends ArrowDown forward and ArrowUp back', () => {
    expect(arrowStep(KEY.down)).toBe(1);
    expect(arrowStep(KEY.up)).toBe(-1);
  });

  it('treats anything that is not ArrowDown as back, as all four callers did', () => {
    // Not a claim that Escape should move a highlight - every caller has
    // already narrowed to the two arrows. It pins the asymmetry: the four
    // ternaries this replaced all tested for down and let everything else
    // fall through to -1, so inverting the test would be a silent change.
    expect(arrowStep(KEY.escape)).toBe(-1);
    expect(arrowStep('')).toBe(-1);
  });
});

const COMPONENTS = path.join(__dirname, '..', 'webview-ui', 'src');

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      return walk(full);
    }
    return /\.tsx?$/.test(entry) ? [full] : [];
  });
}

describe('the panel', () => {
  it('compares no key against a bare literal', () => {
    const offenders = walk(COMPONENTS)
      .filter((file) => path.basename(file) !== 'keys.ts')
      .flatMap((file) => {
        const source = readFileSync(file, 'utf8')
          // Comments quote the old shape on purpose, here and in keys.ts.
          .replace(/\/\*[\s\S]*?\*\//g, '')
          .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
        return /\.key\s*(===|!==)\s*['"]/.test(source)
          ? [path.relative(COMPONENTS, file).split(path.sep).join('/')]
          : [];
      });
    expect(offenders).toEqual([]);
  });
});
