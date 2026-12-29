import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';

/**
 * Two things about the Settings menu that are only visible by measuring.
 *
 * The first is Ultracode's colour. It is the one option in these menus with an
 * ink of its own, and it is highlighted in that colour rather than the menu's
 * grey. The size of that film is the whole question - too strong and the
 * label it exists to show goes under 4.5:1 against it. So the percentage is
 * pinned here.
 *
 * The second is that a section heading looks like a section heading. There is
 * one recipe in this panel - uppercase, `--text-xs`, 0.04em of tracking - and the
 * menu's own title was the single place not using it, which is how "Settings"
 * came to sit in sentence case directly above "SWITCHES".
 */
const root = path.join(__dirname, '..');
const CSS = readFileSync(path.join(root, 'webview-ui', 'src', 'main.css'), 'utf8');
const THEMES = readFileSync(path.join(root, 'scripts', 'themes.mjs'), 'utf8');

function channel(value: number): number {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function luminance([r, g, b]: number[]): number {
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(a: number[], b: number[]): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

function rgb(hex: string): number[] {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** What `color-mix(in srgb, a p%, b)` lands on, as sRGB is what the mix is in. */
function mix(a: number[], b: number[], weight: number): number[] {
  return a.map((channelValue, index) => channelValue * weight + b[index] * (1 - weight));
}

/** A `--vscode-*` value as the verify harness declares it, per theme. */
function token(theme: 'DARK' | 'LIGHT', name: string): number[] {
  const body = THEMES.slice(THEMES.indexOf(`export const ${theme} =`));
  const found = body.slice(0, body.indexOf('\n};')).match(
    new RegExp(`'${name}':\\s*'(#[0-9a-fA-F]{6})'`)
  );
  if (!found) {
    throw new Error(`${name} is not declared for ${theme}`);
  }
  return rgb(found[1]);
}

/** The rule that lights up an Ultracode row, whichever way it was reached. */
const HIGHLIGHT = CSS.slice(CSS.indexOf('.pick-option.active.pick-tone-ultracode {'));
const RULE = HIGHLIGHT.slice(0, HIGHLIGHT.indexOf('\n}'));

describe('the Ultracode row when it is pointed at', () => {
  it('is highlighted in its own colour, not the menu selection fill', () => {
    // The regression this file exists for: the blue fill is what forced the
    // label back to white, so the fill is what had to go.
    expect(RULE).not.toContain('menu-selectionBackground');
    expect(RULE).toContain('--vscode-charts-purple');
  });

  it('keeps the label readable on the film it paints, in both themes', () => {
    const percent = RULE.match(
      /background:\s*color-mix\(in srgb, var\(--vscode-charts-purple\) (\d+)%/
    );
    expect(percent, 'the film is no longer a color-mix of the purple').not.toBeNull();
    const weight = Number(percent?.[1]) / 100;
    for (const theme of ['DARK', 'LIGHT'] as const) {
      const purple = token(theme, '--vscode-charts-purple');
      const film = mix(purple, token(theme, '--vscode-menu-background'), weight);
      expect(contrast(purple, film), `${theme} label on its own highlight`).toBeGreaterThanOrEqual(
        4.5
      );
    }
  });

  it('says the value on the right in the same colour as the label', () => {
    // A highlighted row once re-inked its detail to follow the white of the
    // blue selection fill. The fill is grey now and nothing re-inks, so the
    // tone's own rule colours the detail on every row - which holds only while
    // no heavier `.pick-option.active .pick-detail` rule comes back.
    expect(CSS).not.toContain('.pick-option.active .pick-detail');
  });
});

describe('the Settings trigger while Ultracode is on', () => {
  const TRIGGER = CSS.slice(CSS.indexOf('.pick-trigger.pick-tone-ultracode {'));
  const RULE_BODY = TRIGGER.slice(0, TRIGGER.indexOf('\n}'));
  /** What the rule paints: the purple, 80%, with the theme's own text. */
  const ink = (theme: 'DARK' | 'LIGHT') =>
    mix(token(theme, '--vscode-charts-purple'), token(theme, '--vscode-foreground'), 0.8);

  it('is the Ultracode purple, mixed toward the text', () => {
    expect(RULE_BODY).toContain(
      'color: color-mix(in srgb, var(--vscode-charts-purple) 80%, var(--vscode-foreground));'
    );
  });

  it('reads as a label on the composer in both themes, where the bare purple does not on dark', () => {
    // The trigger sits on `--surface`, which is the input background - not on
    // the menu the other purple rules are measured against.
    const surface = (theme: 'DARK' | 'LIGHT') => token(theme, '--vscode-input-background');
    expect(contrast(token('DARK', '--vscode-charts-purple'), surface('DARK'))).toBeLessThan(4.5);
    expect(contrast(ink('DARK'), surface('DARK')), 'dark').toBeGreaterThanOrEqual(4.5);
    expect(contrast(ink('LIGHT'), surface('LIGHT')), 'light').toBeGreaterThanOrEqual(4.5);
  });
});

/**
 * Plan mode's colour, and the trade in it, written down rather than left to be
 * rediscovered.
 *
 * It is the panel's own accent - the brand salmon mixed with the theme's
 * foreground, so it lightens on dark and darkens on light from one
 * declaration. A literal would be the same hex in both themes, and the salmon
 * on a white menu is 2.05:1 - not even a graphic. The mix is how the warning inks already solve
 * the same problem (see main.css), and it lands above AA on dark and on the
 * graphics tier on light.
 *
 * Pinned here so the numbers are a decision on record instead of an accident,
 * and so a drift DOWNWARD is caught.
 */
describe("Plan mode's ink", () => {
  /** A literal `--x: #rrggbb` declared in main.css, which does not vary by theme. */
  function literal(name: string): number[] {
    const found = CSS.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`));
    if (!found) {
      throw new Error(`${name} is not declared in main.css`);
    }
    return rgb(found[1]);
  }

  const BRAND = literal('--brand');
  /** `--accent` as each theme draws it: 60% brand, 40% the theme's own text. */
  const accent = (theme: 'DARK' | 'LIGHT') => mix(BRAND, token(theme, '--vscode-foreground'), 0.6);

  it('is the brand mixed with the theme, the way the warning inks are', () => {
    expect(CSS).toContain('--accent: color-mix(in srgb, var(--brand) 60%, var(--vscode-foreground));');
  });

  it('is the brand colour, the same one the pill it replaced used', () => {
    expect(CSS).toContain('.pick-trigger.pick-tone-plan');
    const trigger = CSS.slice(CSS.indexOf('.pick-trigger.pick-tone-plan {'));
    expect(trigger.slice(0, trigger.indexOf('\n}'))).toContain('color: var(--accent)');
  });

  it('clears AA on dark and is the brand ink on light, both measured', () => {
    // Dark is a readable label. Light is the graphics tier, which is the
    // figure main.css already records where `--accent` is declared - this is
    // the pill's own long-standing trade, moved rather than introduced.
    const dark = contrast(accent('DARK'), token('DARK', '--vscode-menu-background'));
    const light = contrast(accent('LIGHT'), token('LIGHT', '--vscode-menu-background'));
    expect(dark, 'dark menu').toBeGreaterThanOrEqual(4.5);
    expect(dark, 'dark menu, so a drift is noticed').toBeLessThan(10);
    expect(light, 'light menu clears the 3:1 graphics bar').toBeGreaterThanOrEqual(3);
    expect(light, 'light menu is known to be under AA').toBeLessThan(4.5);
  });

  it('is highlighted in its own colour, for the same reason Ultracode is', () => {
    const highlight = CSS.slice(CSS.indexOf('.pick-option.active.pick-tone-plan {'));
    const rule = highlight.slice(0, highlight.indexOf('\n}'));
    expect(rule).not.toContain('menu-selectionBackground');
    expect(rule).toContain('--accent');
  });
});

describe('a list opening in place of the menu', () => {
  it('draws no scrollbar while the box grows to fit it', () => {
    // Reported 2026-11-28: opening any list taller than the menu flashed a
    // scrollbar for the length of the height animation (measured 0-166ms, 15px
    // wide), because the rows are full height before the box is. The class
    // is set for the animation only, so a list that really is too tall still
    // scrolls once it has settled.
    const pick = readFileSync(
      path.join(root, 'webview-ui', 'src', 'components', 'Pick', 'index.tsx'),
      'utf8'
    );
    expect(pick).toContain("popup.classList.add('is-resizing')");
    expect(pick).toContain("popup.classList.remove('is-resizing')");
    const at = CSS.indexOf('.pick-popup.is-resizing .pick-body {');
    expect(at, 'the rule that holds the scroll off is gone').toBeGreaterThan(-1);
    expect(CSS.slice(at, CSS.indexOf('\n}', at))).toContain('overflow-y: hidden');
  });
});

describe('the menu opening', () => {
  it('rises and fades without scaling, so its icons do not jump when it stops', () => {
    const at = CSS.indexOf('@keyframes pick-open {');
    expect(at, 'the open animation is gone').toBeGreaterThan(-1);
    const keyframes = CSS.slice(at, CSS.indexOf('\n}', at));
    expect(keyframes).toContain('translateY(');
    expect(keyframes).not.toContain('scale(');
  });
});

describe('a section heading in the panel', () => {
  /** The declarations of one rule, by its selector. */
  function rule(selector: string): string {
    const at = CSS.indexOf(`${selector} {`);
    expect(at, `${selector} is gone`).toBeGreaterThan(-1);
    return CSS.slice(at, CSS.indexOf('\n}', at));
  }

  it('is written the same way wherever it appears', () => {
    // `.pick-popup-title` is the menu's own name and every submenu's; the
    // others are the group headings inside it, the session list and a
    // question's topic. One recipe, four places.
    for (const selector of ['.pick-popup-title', '.pick-group', '.history-title']) {
      const body = rule(selector);
      expect(body, `${selector} is not uppercase`).toContain('text-transform: uppercase');
      expect(body, `${selector} has no tracking`).toContain('letter-spacing: 0.04em');
      expect(body, `${selector} is the wrong size`).toContain('font-size: var(--text-xs)');
    }
  });

  it('stays quiet, because it labels the rows rather than competing with them', () => {
    for (const selector of ['.pick-popup-title', '.pick-group', '.history-title']) {
      expect(rule(selector)).toContain('color: var(--vscode-descriptionForeground)');
    }
  });
});
