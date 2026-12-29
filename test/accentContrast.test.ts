import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { rulesOf } from './cssRules';

/**
 * The panel's colours, and which of them may carry text.
 *
 * `--brand` is the icon's salmon. `--accent` is the brand mixed into the
 * theme's foreground - a border, a caret, a rule, which owes 3:1 - and it is
 * not a fill. A filled button is the brand itself with dark ink on it
 * (`--on-accent`), since white on the brand is 2.05:1, and a label owes
 * 4.5:1. The tokens are close enough that reaching for the wrong one is
 * invisible until someone measures it, which is what this does.
 */
const CSS = readFileSync(
  path.join(__dirname, '..', 'webview-ui', 'src', 'main.css'),
  'utf8'
);

function channel(value: number): number {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16);
  return (
    0.2126 * channel((n >> 16) & 255) +
    0.7152 * channel((n >> 8) & 255) +
    0.0722 * channel(n & 255)
  );
}

function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** A token's hex, following a `var(--other)` to the literal it names. */
function token(name: string): string {
  const found = CSS.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6}|var\\(--([a-z-]+)\\))`));
  if (!found) {
    throw new Error(`--${name} is not defined in main.css`);
  }
  return found[2] ? token(found[2]) : found[1].toLowerCase();
}

const WHITE = '#ffffff';

describe('the accent tokens', () => {
  it('keeps the brand colour as the brand colour', () => {
    expect(token('brand')).toBe('#ff9a8b');
  });

  // Two declarations of one colour drift apart unless something holds them.
  it('is the colour the icon is drawn in', () => {
    const icon = readFileSync(path.join(__dirname, '..', 'scripts', 'make-icon.mjs'), 'utf8');
    expect(/const COLOUR_HEX = '(#[0-9a-fA-F]{6})'/.exec(icon)?.[1].toLowerCase()).toBe(token('brand'));
  });

  // Anthropic's brand colour. This is not Anthropic's product and must not look
  // like it.
  it("is not Anthropic's clay anywhere in the stylesheet", () => {
    const rules = CSS.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(rules.toLowerCase()).not.toContain('#d97757');
  });

  it('carries a label readably on every filled button', () => {
    for (const name of ['accent-fill', 'accent-fill-hover']) {
      expect(contrast(token(name), token('on-accent'))).toBeGreaterThanOrEqual(4.5);
    }
  });

  // Light salmon buttons with dark ink, asked for by the owner on 2026-10-13
  // so the buttons match the rest of the panel rather than going brick red.
  it('fills with the brand itself, so the buttons match the panel', () => {
    expect(CSS).toContain('--accent-fill: var(--brand);');
  });

  it('records why the label is dark rather than white', () => {
    // White on the brand would be 2.05:1. If this ever fails, the brand got
    // dark enough for white again and the dark ink is worth revisiting.
    expect(contrast(token('brand'), WHITE)).toBeLessThan(3);
  });

  // A light fill on a light theme has no edge of its own: the brand is 2.05:1
  // on white. The accent - darkened on a light theme - draws it.
  // Every rule, swept rather than listed: the first version named two and
  // the other fills went without an edge.
  it('outlines everything it fills, which has no edge on a light theme', () => {
    const bare = rulesOf(CSS)
      .filter(({ body }) => /background:\s*var\(--accent-fill\)/.test(body) && !/var\(--accent\)/.test(body))
      .flatMap(({ selectors }) => selectors);
    expect(bare).toEqual([]);
  });

  it('never draws an edge in the fill, which is a 2.05:1 line on white', () => {
    expect(CSS).not.toMatch(/border-color:\s*var\(--accent-fill\)/);
  });

  it('keeps the fill recognisably the brand colour', () => {
    // Darkening for contrast walks a colour toward grey unless the saturation
    // goes back up. These stay within a small distance of the brand hue.
    const hue = (hex: string) => {
      const n = Number.parseInt(hex.slice(1), 16);
      const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255);
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      if (max === min) {
        return 0;
      }
      const d = max - min;
      const raw =
        max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
      return raw * 60;
    };
    for (const name of ['accent-fill', 'accent-fill-hover']) {
      expect(Math.abs(hue(token(name)) - hue(token('brand')))).toBeLessThan(8);
    }
  });

  /**
   * The two tokens are one hue apart, so the wrong one looks right.
   *
   * Named exceptions rather than none, because the rule above says what the
   * brand colour IS for - a border, a caret, a rule - and a shape with no text
   * on it owes 3:1, which `--accent` clears. What must never take it is a fill
   * with a LABEL over it. Each entry here is a shape that cannot hold one, so
   * adding to this list is a claim somebody has to make on purpose.
   */
  const GRAPHIC_FILLS = new Set([
    // The 7px dot on a message from another session. No text, no state - it is
    // the only colour on that card. Two classes because the base `.dot` would
    // otherwise win on source order.
    '.dot.peer-dot',
    // What is on in the Settings menu: a switch's track and the lit rungs of
    // the effort track. Neither has room for a word.
    '.pick-switch.is-on',
    '.pick-rung.is-lit',
  ]);

  it('never fills a button with the brand colour directly', () => {
    const filled: string[] = [];
    // Comments first: every rule in this file wears one, and left in they
    // become part of what looks like the selector.
    const rules = CSS.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const rule of rules.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
      if (/background:\s*var\(--accent\)\s*;/.test(rule[2])) {
        // Every selector in the group, not the last one: a violation written
        // as `.send-button,\n.peer-dot { ... }` must not pass on the strength
        // of the second name.
        const selectors = rule[1]
          .split(/[\n,]/)
          .map((part) => part.trim())
          .filter(Boolean);
        filled.push(...selectors.filter((selector) => !GRAPHIC_FILLS.has(selector)));
      }
    }
    expect(filled).toEqual([]);
  });
});
