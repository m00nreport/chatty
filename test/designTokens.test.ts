import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { rulesOf } from './cssRules';

/**
 * The scales in `main.css` hold only while everything is on them.
 *
 * Both had come apart the same way: each rule was written with the number that
 * looked right that day, and by 2026-12-29 there were eleven sizes of small
 * text, some a third of a pixel apart, and eight lengths of motion. A sweep
 * and not a list, so a new rule is held to it without anybody adding it here.
 */
const CSS = readFileSync(path.join(__dirname, '..', 'webview-ui', 'src', 'main.css'), 'utf8');
const RULES = rulesOf(CSS);

/** `name: value` pairs of one property, each with the rule it is in. */
function values(property: string): { where: string; value: string }[] {
  return RULES.flatMap(({ selectors, body }) =>
    [...body.matchAll(new RegExp(`(?:^|[\\s;])${property}:\\s*([^;]+)`, 'g'))].map((match) => ({
      where: selectors.join(', '),
      value: match[1]!.replace(/\s+/g, ' ').trim(),
    }))
  );
}

describe('the size of text', () => {
  /** Characters drawn as a picture, sized to the button they stand in, and the
   *  one name with a size of its own. */
  const GLYPHS = new Set(['.web-mark', '.chip-remove', '.plan-dismiss', '.banner-close', '.empty-name']);
  const SCALE = /^(inherit|1em|var\(--(text-(sm|xs|2xs)|vscode-font-size)\))$/;

  it('is one of the three steps, or the text it stands in', () => {
    const off = values('font-size').filter(
      ({ where, value }) => !SCALE.test(value) && !GLYPHS.has(where) && !where.startsWith('.md h1')
    );
    expect(off).toEqual([]);
  });
});

describe('the length of a movement', () => {
  it('is one of the three for every transition', () => {
    const off = values('transition').filter(({ value }) => /\d(ms|s)\b/.test(value.replace(/\b0s\b/g, '')));
    expect(off).toEqual([]);
  });

  it('is one of the three for every animation that plays once', () => {
    // A loop has a tempo of its own, and the plan's glow is a light that is
    // meant to be seen going out.
    const off = values('animation').filter(
      ({ value }) => !value.includes('infinite') && !value.startsWith('plan-glow') && /\d(ms|s)\b/.test(value)
    );
    expect(off).toEqual([]);
  });
});
