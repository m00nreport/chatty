import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { createElement, Fragment } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Mascot } from '../webview-ui/src/components/Mascot';
import { LiveAgents } from '../webview-ui/src/components/LiveAgents';
import { FACE_EYES, MASCOT_BODY, MASCOT_EYES } from '../webview-ui/src/mascotShape';
import { reducedMotion, rulesOf } from './cssRules';

const root = path.join(__dirname, '..');
const CSS = readFileSync(path.join(root, 'webview-ui', 'src', 'main.css'), 'utf8');

/** Parsed once: every test below reads the same stylesheet. */
const RULES = rulesOf(CSS);
const { blocks: REDUCED_BLOCKS, normal: NORMAL } = reducedMotion(CSS);
const NORMAL_RULES = rulesOf(NORMAL);

/** The three parts that move. Each is animated by one rule of one class. */
const PARTS = ['.mascot-eyes', '.mascot-eye', '.mascot-bob'];

describe('the mascot', () => {
  it('is the extension icon, run for run, when it wears the caret eyes', () => {
    // `scripts/make-icon.mjs` owns the grid and writes `media/icon.svg` from
    // it. The mascot is a second copy of that drawing, and a second copy is
    // one that drifts - so an edit to the grid fails here until it is made in
    // both.
    const svg = readFileSync(path.join(root, 'media', 'icon.svg'), 'utf8');
    const drawn = /\sd="([^"]+)"/.exec(svg)?.[1];
    expect(drawn).toBe(MASCOT_BODY + MASCOT_EYES.caret.join(''));
  });

  it('cuts its eyes with a mask of its own, even with a second one on screen', () => {
    // Subagents put two on screen at once - the live strip and the subagent
    // strip. A shared id would leave one reading the other's mask, and blind
    // when that one unmounts. `useId` returns `:r1:`; the colons are stripped
    // so the id survives inside `url(#...)`.
    const html = renderToStaticMarkup(
      createElement(
        Fragment,
        null,
        createElement(Mascot, { face: 'tool' }),
        createElement(Mascot, { face: 'subagent' })
      )
    );
    const ids = [...html.matchAll(/<mask id="([^"]+)"/g)].map((m) => m[1]);
    const used = [...html.matchAll(/mask="url\(#([^)]+)\)"/g)].map((m) => m[1]);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
    expect(used).toEqual(ids);
    for (const id of ids) {
      expect(id).not.toContain(':');
    }
    expect(html).toContain('mascot is-tool');
    expect(html).toContain('mascot is-subagent');
  });

  it('is on screen once: the subagent strip keeps the plain spinner', () => {
    // The owner's call, 2026-09-22: with subagents running, both strips wore
    // the same animated face side by side. The mascot is the main session's
    // mark; the strip listing the subagents is a row of work inside it, and
    // keeps the orange spinner the strip is drawn in.
    const html = renderToStaticMarkup(
      createElement(LiveAgents, { live: { agents: [], workflows: [], count: 2, active: true }, shells: [] })
    );
    expect(html).toContain('class="spinner"');
    expect(html).not.toContain('mascot');
  });

  it('moves for every face, because a still face reads as a hung turn', () => {
    // A face is a set of custom properties naming its motion; the parts read
    // them. The next test says why it is not written the obvious way.
    const still = Object.keys(FACE_EYES).filter(
      (face) =>
        !RULES.some(
          ({ selectors, body }) =>
            selectors.includes(`.mascot.is-${face}`) && /--mascot-(eyes|eye|bob):\s*mascot-/.test(body)
        )
    );
    expect(still).toEqual([]);
  });

  it('animates each part from one rule of one class, so anything can outrank it', () => {
    // The first version set `animation` in each face rule -
    // `.mascot.is-thinking .mascot-eyes`, three classes - and a media query
    // adds no specificity, so the reduced-motion rule and the hidden-strip
    // pause both lost to every face. Measured 2026-09-22 with reduced motion
    // emulated: the spinners stopped, the mascot kept moving.
    const setters = NORMAL_RULES
      .filter(({ body }) => /(^|[\s;])animation(-name)?\s*:/.test(body))
      .flatMap(({ selectors }) => selectors)
      .filter((selector) => selector.includes('mascot'));
    expect(setters.sort()).toEqual([...PARTS].sort());
  });

  it('stands still for a reader who asked for no motion', () => {
    const stilling = REDUCED_BLOCKS.filter(({ inner }) =>
      PARTS.every((part) =>
        rulesOf(inner).some(
          ({ selectors, body }) => selectors.includes(part) && /animation:\s*none/.test(body)
        )
      )
    );
    expect(stilling).not.toEqual([]);
    // The same specificity as the rules that grant the motion, so it wins by
    // coming after them - and only by that.
    expect(stilling[0].at).toBeGreaterThan(CSS.indexOf('animation: var(--mascot-'));
  });

  it('stops while its strip is hidden, so an idle panel is not repainting', () => {
    // Both strips stay mounted while collapsed, and a transform on an SVG part
    // inside a mask runs on the main thread, where the spinner's rotated box
    // ran on the compositor: measured 2026-09-22 on the opening screen, 288
    // style recalcs every two seconds with no mascot visible, 4 paused.
    const paused = NORMAL_RULES
      .filter(({ body }) => /animation-play-state:\s*paused/.test(body))
      .flatMap(({ selectors }) => selectors);
    expect(paused).toContain(':is(.live, .live-agents, .plan):not(.is-visible) *');
  });
});

describe('a running row', () => {
  it('spins, and only a queued message pulses', () => {
    // One rule for the whole panel: turning means working, pulsing means
    // waiting. `.turn-queued` states the second half in its own comment; the
    // running dot used to pulse and contradicted it.
    expect(CSS).toMatch(/\.dot\.running \{[^}]*animation: spin /);
    expect(CSS).toMatch(/\.turn-queued-label::before \{[^}]*animation: queued-pulse/);
    expect(CSS).not.toMatch(/@keyframes pulse\b/);
  });

  it('is the size of a finished one, so nothing moves when it finishes', () => {
    // The owner's rule, 2026-09-22: blue turns into green when the work is
    // done, and nothing may move or change size when it does. So ONE rule
    // sizes a dot, and no status rule touches the box. A border does not count:
    // `* { box-sizing: border-box }` keeps the ring's inside its 8px.
    const dotRules = RULES.filter(({ selectors }) =>
      selectors.some((selector) => /^\.dot(\.[\w-]+)*$/.test(selector))
    );
    const base = dotRules.find(({ selectors }) => selectors.includes('.dot'));
    expect(base?.body).toMatch(/width: 8px/);
    expect(base?.body).toMatch(/height: 8px/);
    const resizing = dotRules
      .filter((rule) => rule !== base)
      .filter(({ body }) => /(^|[\s;])(width|height|margin[\w-]*|padding[\w-]*|box-sizing)\s*:/.test(body))
      .map(({ selectors }) => selectors.join(', '));
    expect(resizing).toEqual([]);
    // And the sweep saw the rules it is about, rather than passing on none.
    expect(dotRules.map(({ selectors }) => selectors.join(', '))).toEqual(
      expect.arrayContaining(['.dot', '.dot.running', '.dot.done', '.dot.error', '.dot.stopped'])
    );
  });
});
