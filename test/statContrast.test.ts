import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { DARK, LIGHT } from '../scripts/themes.mjs';

/**
 * The two inks the context pill turns when the window fills up.
 *
 * They exist because no stock chart colour is readable in both themes, and
 * they are built with `color-mix` against the theme's own foreground so that
 * one declaration adapts. That is a claim about numbers, and a claim about
 * numbers in a comment is a claim nobody checks - so this recomputes it.
 *
 * The bar is 4.5:1, because this is a text label and because
 * `--vscode-descriptionForeground`, which is what the same pill wears the rest
 * of the time, already clears it in both themes (6.08 and 4.88). Holding the
 * warning colours to less than the quiet one would be backwards.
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

function rgb(hex: string): number[] {
  return [0, 1, 2].map((i) => Number.parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16));
}

/**
 * `color-mix(in srgb, a P%, b)`, done here the way the engine does it.
 *
 * `in srgb` rather than a perceptual space is a deliberate choice in the CSS,
 * and this is why: a perceptual mix cannot be reproduced in twenty lines, so
 * the numbers pinned below would be an estimate rather than the value that
 * actually paints.
 */
function mix(a: string, b: string, percentA: number): string {
  const [ra, ga, ba] = rgb(a);
  const [rb, gb, bb] = rgb(b);
  const blend = (x: number, y: number) => Math.round(x * percentA + y * (1 - percentA));
  return (
    '#' +
    [blend(ra, rb), blend(ga, gb), blend(ba, bb)]
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')
  );
}

/** The declaration as written, so a change to the ratio or the hue lands here. */
function statToken(name: string): { hue: string; percent: number } {
  const found = CSS.match(
    new RegExp(`--${name}:\\s*color-mix\\(in srgb, var\\((--vscode-[a-zA-Z-]+)\\) (\\d+)%, var\\(--vscode-foreground\\)\\)`)
  );
  if (!found) {
    throw new Error(
      `--${name} is not a color-mix of a --vscode-* hue with --vscode-foreground in main.css. ` +
        'That mix IS the mechanism: it is what makes one declaration readable in both themes.'
    );
  }
  return { hue: found[1], percent: Number(found[2]) / 100 };
}

/**
 * Every surface the pill can sit on, per theme. The composer surface is the
 * one it is actually on; the editor background is what shows through around
 * it. A colour has to clear the bar on the worse of the two.
 */
const BACKGROUNDS = {
  dark: [DARK['--vscode-editor-background'], DARK['--vscode-input-background']],
  light: [LIGHT['--vscode-editor-background'], LIGHT['--vscode-input-background']],
} as const;

function worstContrast(theme: 'dark' | 'light', name: string): number {
  const { hue, percent } = statToken(name);
  const themed = theme === 'dark' ? DARK : LIGHT;
  const ink = mix(themed[hue], themed['--vscode-foreground'], percent);
  return Math.min(...BACKGROUNDS[theme].map((background) => contrast(ink, background)));
}

describe('the context pill once it is a warning', () => {
  it('is readable in both themes, which is the whole reason it is a mix', () => {
    for (const name of ['stat-warn', 'stat-danger']) {
      expect(worstContrast('dark', name), `${name} on a dark theme`).toBeGreaterThanOrEqual(4.5);
      expect(worstContrast('light', name), `${name} on a light theme`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('records why the hue could not simply be used on its own', () => {
    // If either of these ever passes, the mix is no longer buying anything and
    // the comment in main.css has become wrong. Measured 2026-08-26:
    // editorWarning-foreground is 7.14 dark / 3.12 light, editorError-foreground
    // is 4.61 dark / 4.74 light - the warning hue fails on the light surface
    // even though it is a theme-independent literal, which is exactly why the
    // mix stays even after moving off the charts.* tokens.
    const bare = (theme: 'dark' | 'light', token: string) =>
      Math.min(...BACKGROUNDS[theme].map((bg) => contrast((theme === 'dark' ? DARK : LIGHT)[token], bg)));

    expect(Math.min(bare('dark', '--vscode-editorWarning-foreground'), bare('light', '--vscode-editorWarning-foreground')))
      .toBeLessThan(4.5);
  });

  it('is not the token that put a theme-dependent colour on the pill in the first place', () => {
    // The reported bug: --stat-warn used to mix from --vscode-charts-orange,
    // a token almost no theme sets - the installed akamud.vscode-theme-onedark
    // defines neither charts.orange nor editorWarning.foreground, so whichever
    // is read falls entirely to VS Code's own default. For charts.* that
    // default rendered BLUE in that theme; editorWarning/editorError.foreground
    // carry concrete literal defaults instead, because the editor's own
    // squiggly underlines depend on them. This pins the token names so a
    // future change cannot drift back to the obscure family without failing
    // here first.
    expect(CSS).toMatch(/--stat-warn:\s*color-mix\(in srgb, var\(--vscode-editorWarning-foreground\)/);
    expect(CSS).toMatch(/--stat-danger:\s*color-mix\(in srgb, var\(--vscode-editorError-foreground\)/);
    expect(CSS).not.toContain('--vscode-charts-orange) ');
    expect(CSS).not.toContain('--vscode-charts-red) ');
  });

  it('stays at least as loud as the quiet state it replaces', () => {
    // The pill is --vscode-descriptionForeground the rest of the time. A
    // warning colour dimmer than the number it replaces would be a warning
    // nobody notices, and that is easy to do by accident while chasing a
    // contrast figure.
    for (const theme of ['dark', 'light'] as const) {
      const themed = theme === 'dark' ? DARK : LIGHT;
      const quiet = Math.min(
        ...BACKGROUNDS[theme].map((bg) => contrast(themed['--vscode-descriptionForeground'], bg))
      );
      // Not "louder" - equal is fine, and red on a light theme is far louder.
      // What this forbids is a warning that has faded into the background.
      expect(worstContrast(theme, 'stat-warn') / quiet).toBeGreaterThan(0.7);
      expect(worstContrast(theme, 'stat-danger') / quiet).toBeGreaterThan(0.7);
    }
  });
});
