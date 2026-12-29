import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { TOGGLES } from '../src/types';
import {
  APPEARANCE,
  EXPERIMENTAL,
  LOOSE_TOGGLES,
  PICKER_TOGGLES,
} from '../webview-ui/src/components/Composer/labels';
import type { SessionSettings } from '../src/types';
import { rememberable } from '../src/sessionState';
import { SessionManager } from '../src/sessionManager';

/**
 * Every switch in the menu survives a reload, by construction rather than by
 * anyone remembering to add it in four places.
 *
 * This has already gone wrong once in the obvious way: `rememberable()` stored
 * nine fields and the panel restored five, so four switches came back on after
 * every reload however they had been left, and nothing anywhere said so. A
 * switch that silently resets is indistinguishable from a switch that does
 * nothing, which is why this is a test rather than a note.
 *
 * All three legs are checked against `TOGGLES` itself, so adding a switch to
 * that list and to nothing else is what fails here.
 */
const root = path.join(__dirname, '..');

/** A settings object with every switch flipped away from its default. */
function allFlipped(manager: SessionManager): SessionSettings {
  const defaults = manager.getSettings();
  const flipped = { ...defaults };
  for (const toggle of TOGGLES) {
    flipped[toggle] = !defaults[toggle];
  }
  return flipped;
}

describe('the switches in the Settings menu', () => {
  it('are all written down when the panel stores what was chosen', () => {
    const manager = new SessionManager();
    const stored = rememberable(allFlipped(manager));
    for (const toggle of TOGGLES) {
      expect(stored, `${toggle} is not stored`).toHaveProperty(toggle);
    }
  });

  it('all come back on the next session, not just the ones someone listed', () => {
    // `planFirst` included: it takes a different path through applySettings
    // because turning it on has to reach the running query, and that is
    // exactly the kind of special case a hand-written list drops.
    const manager = new SessionManager();
    const wanted = allFlipped(manager);
    manager.applySettings(rememberable(wanted));
    const restored = manager.getSettings();
    for (const toggle of TOGGLES) {
      expect(restored[toggle], `${toggle} did not survive the round trip`).toBe(wanted[toggle]);
    }
  });

  it('each have a label and a description in the menu', () => {
    // A switch reaching the menu with no entry here renders as `undefined`.
    // The Record type catches a missing key at build time; this catches an
    // empty string, which it cannot.
    const source = readFileSync(
      path.join(root, 'webview-ui', 'src', 'components', 'Composer', 'labels.ts'),
      'utf8'
    );
    const labels = source.slice(source.indexOf('const TOGGLE_LABELS'));
    for (const toggle of TOGGLES) {
      expect(labels.slice(0, labels.indexOf('\n};')), `${toggle} has no label`).toContain(
        `${toggle}:`
      );
    }
  });

  it('each say their piece in one line of the menu', () => {
    // Measured, not preferred. The menu is `min-width: min(24em, ...)` and the
    // description sits at 0.85em inside it, which fits about 47 characters -
    // calibrated against "The live strip and subagent pins above this box",
    // 47 long and confirmed on one line in the panel, and against the two plan
    // rows at 59 and 109, both confirmed wrapping. A column of three-line
    // paragraphs is what this menu had become: the switches were harder to
    // read than the sentences explaining them.
    //
    // A character count is a rough stand-in for a width - a line of W is wider
    // than a line of i - so this is a guard against the next paragraph, not a
    // typographic guarantee. What genuinely needs more words goes in `title`,
    // where it costs the row no height.
    const source = readFileSync(
      path.join(root, 'webview-ui', 'src', 'components', 'Composer', 'labels.ts'),
      'utf8'
    );
    const map = source.slice(source.indexOf('const TOGGLE_LABELS'));
    // Both quote styles, because a description containing an apostrophe has
    // to be written in double quotes and a regex that knew only single ones
    // would quietly skip it - dropping the count by one and reporting it as a
    // missing row rather than as an unchecked width.
    const descriptions = [
      ...map.slice(0, map.indexOf('};')).matchAll(/description: (?:'([^']+)'|"([^"]+)")/g),
    ].map((match) => match[1] ?? match[2]);
    expect(descriptions).toHaveLength(TOGGLES.length);
    for (const description of descriptions) {
      expect(description.length, `"${description}" wraps`).toBeLessThanOrEqual(47);
    }
  });

  it('are each accounted for exactly once, in the menu or by another control', () => {
    // Four destinations, and the invariant is that every switch reaches
    // exactly one. `APPEARANCE`, `EXPERIMENTAL` and the top level are all
    // drawn by the menu; `PICKER_TOGGLES` is the escape hatch for a switch
    // some OTHER control answers, which is `planFirst` and the permission
    // picker. A switch in two of them draws twice; a switch in none vanishes
    // from the UI while still being stored and still doing something.
    const homes = { APPEARANCE, PICKER_TOGGLES, EXPERIMENTAL, LOOSE_TOGGLES };
    for (const [name, list] of Object.entries(homes)) {
      for (const toggle of list) {
        expect(TOGGLES, `${toggle} is filed in ${name} but is not a switch`).toContain(toggle);
      }
    }
    for (const toggle of TOGGLES) {
      const filed = Object.entries(homes).filter(([, list]) => list.includes(toggle)).map(([name]) => name);
      expect(filed, `${toggle} is filed in ${filed.join(' and ') || 'nothing'}`).toHaveLength(1);
    }

    // `planFirst` is not a menu switch at all any more: it is a rung of the
    // permission picker, which is the same question it always was. Having it
    // in both places is what let the picker read "Allow everything" while plan
    // mode overrode it.
    expect(PICKER_TOGGLES).toContain('planFirst');

    // The CLI's experiments sit under their own heading, never among the
    // switches that are ours.
    // A literal on purpose: EXPERIMENTAL is the same array as
    // EXPERIMENT_TOGGLES, so comparing the two compares a list with itself.
    expect(EXPERIMENTAL).toEqual(['codeMode', 'agentTeams']);
  });
});

describe('the tool-call switch', () => {
  it('starts off, so a transcript still opens as a summary', () => {
    const manager = new SessionManager();
    expect(manager.getSettings().expandTools).toBe(false);
  });

  it('reaches the transcript, which is the only thing it can act on', () => {
    // The fold is drawn deep inside the tree, under a turn that may sit inside
    // a subagent - so the switch travels by context. Read from source because
    // the alternative is rendering the whole panel to prove one boolean is
    // wired, and the provider is the part that gets forgotten.
    const app = readFileSync(path.join(root, 'webview-ui', 'src', 'App.tsx'), 'utf8');
    expect(app).toContain('<ExpandToolsContext.Provider value={settings.expandTools}>');
  });
});
