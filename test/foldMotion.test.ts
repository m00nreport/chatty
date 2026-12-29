import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import * as path from 'node:path';
import { reducedMotion, rulesOf } from './cssRules';

/**
 * Every fold has to be named in two hand-written selector lists, and one was
 * missed for a day.
 *
 * `main.css` animates an opening `<details>` by naming its body class - there
 * is no selector for "the thing after the summary" - and names the same set a
 * second time under `prefers-reduced-motion` to take it back. So a new fold is
 * silently unanimated until someone adds it to both, and the plan pin was:
 * it landed 68 minutes after the motion rule, its body is an `<ol class=
 * "plan-list">` rather than a div, and it opened with a snap beside three
 * folds that faded. Reported by the owner as the animations having disappeared,
 * which is exactly what one fold without one looks like next to three with.
 *
 * This reads the components rather than a list kept beside them, because a
 * list kept beside them is the thing that rotted.
 */
const root = path.join(__dirname, '..');
const CSS = readFileSync(path.join(root, 'webview-ui', 'src', 'main.css'), 'utf8');

function componentFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return componentFiles(full);
    }
    return entry.name.endsWith('.tsx') ? [full] : [];
  });
}

/**
 * The class on the element a `<details>` reveals.
 *
 * Every fold in the panel is written the same way - `</summary>` and then the
 * body element on the next line - so the body is what follows the close of the
 * summary. If that shape ever changes the count below drops and this test says
 * so, which is the intended failure: a fold it cannot see is a fold it cannot
 * check.
 */
function foldBodies(source: string): string[] {
  const bodies: string[] = [];
  for (const match of source.matchAll(/<\/summary>\s*\n\s*<\w+\s+className="([^"]+)"/g)) {
    // `fold-body diff` is one body wearing two classes; the first is the one
    // the animation selector names.
    bodies.push(match[1].split(/\s+/)[0]);
  }
  return bodies;
}

const bodies = new Set(
  componentFiles(path.join(root, 'webview-ui', 'src'))
    .flatMap((file) => foldBodies(readFileSync(file, 'utf8')))
);

/** The classes one `details[open] >` list names. */
function animatedIn(block: string): Set<string> {
  return new Set([...block.matchAll(/details\[open\]\s*>\s*\.([a-zA-Z-]+)/g)].map((m) => m[1]));
}

// The reduced-motion blocks, and everything that is not one. There are several,
// scattered next to the rules they answer - so splitting the file at the first
// one put most of the stylesheet on the wrong side, which is what the first
// draft of this test did. `reducedMotion` matches braces instead.
const { normal: NORMAL, blocks } = reducedMotion(CSS);
/** The rules outside reduced motion, comments stripped and selectors split. */
const NORMAL_RULES = rulesOf(NORMAL);
const REDUCED = blocks.map(({ inner }) => inner).join('\n');

describe('the fold open animation', () => {
  it('sees every fold in the panel', () => {
    // Seven today: the general fold, a subagent, the live subagent strip, a
    // message from another session, the plan pin, the session archive and an
    // MCP server's tools on the /mcp card. A
    // drop here means the regex stopped matching, not that a fold was deleted
    // - check before adjusting the number.
    expect([...bodies].sort()).toEqual([
      'agent-body',
      'fold-body',
      'history-archive-rows',
      'live-agents-body',
      'mcp-tools',
      'peer-body',
      'plan-list',
    ]);
  });

  it('animates every one of them', () => {
    const animated = animatedIn(NORMAL);
    const missing = [...bodies].filter((body) => !animated.has(body)).sort();
    expect(missing).toEqual([]);
  });

  it('takes the animation back from every one of them under reduced motion', () => {
    const stilled = animatedIn(REDUCED);
    const missing = [...bodies].filter((body) => !stilled.has(body)).sort();
    expect(missing).toEqual([]);
  });

  it('keeps the two lists identical, in both directions', () => {
    // A class in one list and not the other is a bug whichever way round it
    // is: granted and never taken back, or taken back and never granted.
    expect([...animatedIn(NORMAL)].sort()).toEqual([...animatedIn(REDUCED)].sort());
  });
});

/**
 * The other half of the same problem: a child combinator is a claim about the
 * markup, and nothing checks it.
 *
 * `main.css` gives an arriving message its entrance with
 * `.stream-content > *`. That was written as `.stream > *`, when messages were
 * direct children of the scroller. Nine hours later `52b5636` wrapped them in
 * a `.stream-content` div for the surface work, and the rule went on matching
 * perfectly - the wrapper, once, instead of every message. Nothing failed,
 * nothing was edited, and the transcript stopped animating for a day. Measured
 * in the preview: `.stream` had one child and every message computed
 * `animation-name: none`.
 *
 * So this reads the JSX for the element that actually holds the transcript
 * items and requires the rule to name it.
 */
const APP = readFileSync(path.join(root, 'webview-ui', 'src', 'App.tsx'), 'utf8');

/**
 * The className of the innermost `<div>` still open at `anchor`.
 *
 * Only divs are tracked, and only their opening tags are matched, because that
 * is all this file uses on the way down to the transcript. Fragments and
 * conditionals in between are invisible in the DOM and so are ignored here for
 * the same reason.
 */
function enclosingDivClass(source: string, anchor: string): string | undefined {
  const end = source.indexOf(anchor);
  if (end === -1) {
    return undefined;
  }
  const stack: string[] = [];
  for (const match of source.slice(0, end).matchAll(/<div\b([^>]*)>|<\/div>/g)) {
    if (match[0] === '</div>') {
      stack.pop();
      continue;
    }
    // A self-closing div would never contain anything, so it never becomes a
    // parent. None exist here today; the guard is for when one does.
    if (match[1].trimEnd().endsWith('/')) {
      continue;
    }
    stack.push(/className="([^"]+)"/.exec(match[1])?.[1] ?? '');
  }
  return stack.at(-1);
}

describe('the entrance animation for arriving content', () => {
  it('names the element that actually holds the transcript', () => {
    // App draws the main transcript as already-grouped blocks, for the window
    // over it - see `session/transcriptWindow.ts`.
    const holder = enclosingDivClass(APP, '<RenderNodeList');
    expect(holder).toBeDefined();
    const parents = [...CSS.matchAll(/\.([a-zA-Z-]+) > \*:not\(\.turn-text\)/g)].map((m) => m[1]);
    // Two occurrences: the rule that grants it and the reduced-motion twin.
    expect(parents.length).toBe(2);
    for (const parent of parents) {
      expect(holder!.split(/\s+/)).toContain(parent);
    }
  });

  it('does not target the scroller, which has one child and is not it', () => {
    // Named specifically because this is the regression, and because the
    // selector reads perfectly right: `.stream` is where the messages look
    // like they live.
    expect(CSS).not.toContain('.stream > *');
  });
});

/**
 * The composer bar's figures fade in on arrival.
 *
 * Their sibling used to be a ramp over the newest streamed words - they landed
 * at 0.3, then 0.55, then 0.8 - and the owner asked for it gone on 2026-08-28:
 * a grey tail behind the live edge. Streamed words fade again since
 * 2026-11-28, asked for after he saw the desktop app's, and that fade is a
 * TIME rather than a level (`session/fade.ts`): it runs in `FadeSpan` through
 * the Web Animations API, and nothing in this stylesheet dims text. The last
 * case here keeps the old ramp's class from coming back beside it.
 */
describe('a figure arriving on the composer bar', () => {
  it('fades in, because its arrival shoves the rest of the row along', () => {
    expect(CSS).toMatch(/\.composer-stat \{[^}]*animation: stat-in/);
  });

  it('does not, for a reader who asked for no motion', () => {
    const reduced = CSS.split('@media (prefers-reduced-motion: reduce)')
      .slice(1)
      .join('\n');
    expect(reduced).toMatch(/\.composer-stat \{\s*animation: none/);
  });

  it('leaves the 2026-08-28 ramp gone: no rule dims streamed text', () => {
    // A partial revert would leave dimmed text with nothing to undim it, and
    // the new fade's spans must not pick up a resting opacity from CSS either.
    expect(CSS).not.toContain('ink-run');
    expect(CSS).not.toMatch(/\.fade-in\b/);
  });
});

/**
 * Taking an entrance back under reduced motion only works from LOWER in the
 * file. A media query adds no specificity, so the override ties with the rule
 * that grants the animation, and the later of the two wins.
 *
 * Every test above passed while this was wrong: the lists matched and both
 * named every fold. Emulating the preference in the preview (2026-10-03) found
 * an arriving message and an opened fold still computing
 * `animation-name: enter`, because the panel's main reduced-motion block sits
 * a hundred and fifty lines above the rules it was meant to undo.
 */
describe('the reduced-motion override for each entrance', () => {
  const GRANTS = [
    '.stream-content > *:not(.turn-text):not(.asks)',
    '.stream-content > .turn-user:not(.asks)',
    '.stream .ask',
    '.live-label',
    '.live-peek.is-arriving',
    '.plan-mark.is-drawn',
    '.plan-glow',
    '.plan-label + .plan-current',
    '.plan-current-words.is-fresh',
    '.edit.is-drafting > .fold-body.diff',
    'details[open] > .fold-body',
    'details[open] > .plan-list',
    '.work-row.is-arriving',
    '.work-body.is-unfolding',
    '.stream-content[data-windowed] > .tool:not(.is-drafting)',
  ];

  for (const selector of GRANTS) {
    it(`comes after the rule that grants it: ${selector}`, () => {
      const granted = CSS.indexOf(`${selector}`);
      const grantRule = CSS.indexOf('animation:', granted);
      const override = blocks.find(({ inner }) => inner.includes(selector));
      expect(granted).toBeGreaterThan(-1);
      expect(override, `no reduced-motion block names ${selector}`).toBeDefined();
      expect(override!.at).toBeGreaterThan(grantRule);
    });
  }
});

/**
 * A reply being written has no cursor at its end.
 *
 * There was one - an `::after` on the reply's last block, kept out of the flow
 * because in it, after a list, a code block, a quote or a table, it was a line
 * of its own that went when the finished reply replaced the streaming one, and
 * the text dropped 20px (2026-11-11, `scripts/probe-bash-jump.mjs --reply`).
 * The owner asked for it gone on 2026-11-28, once the newest words fade in
 * (`session/fade.ts`) and show where the writing is by themselves.
 */
describe('a reply being written', () => {
  it('draws nothing after its last block', () => {
    const after = NORMAL_RULES.filter((rule) =>
      rule.selectors.some((selector) => selector.includes('.turn-streaming') && selector.includes('::after'))
    );
    expect(after).toEqual([]);
    expect(CSS).not.toContain('caret-blink');
  });
});

/**
 * A row that takes the place of something already on screen does not enter.
 *
 * Reported 2026-11-11 as the transcript blinking around every Bash call. A
 * finished tool row replaces the draft of the same call, and a run of calls
 * replaces the lone row it grew from with "2 tool calls" - a new element, so
 * the entrance played again on a line the reader had been looking at the whole
 * time: it vanished and faded back in. Same reasoning as the streamed reply,
 * which is excluded above for being already on screen.
 */
describe('a row that replaces one already on screen', () => {
  const source = (name: string) =>
    readFileSync(path.join(root, 'webview-ui', 'src', 'components', name), 'utf8');

  it('is named by a rule that takes the entrance away', () => {
    const landed = NORMAL_RULES.find((rule) =>
      rule.selectors.includes('.stream-content > .tool:not(.is-drafting)')
    );
    expect(landed?.body).toMatch(/animation:\s*none/);
    expect(landed?.selectors).toEqual(
      expect.arrayContaining([
        '.stream-content > .edit:not(.is-drafting)',
        '.stream-content > .tool-group.fold',
      ])
    );
  });

  it('carries the classes that rule names', () => {
    expect(source('ToolRow.tsx')).toMatch(/className=\{tool\.web \? 'tool tool-web' : 'tool'\}/);
    expect(source('ToolRow.tsx')).toContain('className="fold tool-group"');
    expect(source('FileEdit.tsx')).toContain("'fold edit'");
  });

  it('stands as tall as the row it grew from, by sharing its font rule', () => {
    // A lone row is mono at 0.92em; "2 tool calls" in the body font was 3px
    // taller, and the text stepped up by that when a run began.
    const font = NORMAL_RULES.filter((rule) => /font-(family|size):/.test(rule.body));
    const naming = (selector: string) => font.filter((rule) => rule.selectors.includes(selector));
    expect(naming('.tool')).toHaveLength(1);
    expect(naming('.fold.tool-group > summary')).toEqual(naming('.tool'));
  });

  it('is after the entrance it overrides, which it ties with', () => {
    const entrance = NORMAL.indexOf('.stream-content > *:not(.turn-text):not(.asks)');
    const landed = NORMAL.indexOf('.stream-content > .tool:not(.is-drafting)');
    expect(entrance).toBeGreaterThan(-1);
    expect(landed).toBeGreaterThan(entrance);
  });
});
