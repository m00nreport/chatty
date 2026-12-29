import { describe, it, expect } from 'vitest';
import { applyInitFrame, emptyCatalogue } from '../src/sessionManager/catalogue';
import {
  OUTPUT_STYLE_LABELS,
  outputStyleDetail,
  outputStyleName,
} from '../webview-ui/src/components/Composer/labels';
import { reducePanelState, INITIAL_PANEL_STATE } from '../webview-ui/src/session/panelState';
import type { HostToWebviewMessage } from '../src/types';
import { OUTPUT_STYLES } from '../src/types';

/**
 * The answer style, reported on 2026-08-27 as two bugs wearing one screenshot:
 * Concise was chosen, the menu came back saying Default, "and yet it feels
 * like it still works".
 *
 * Both halves were true. The restore was simply missing - `rememberable()`
 * persisted `outputStyle` and `applySettings` had no branch for it, so the
 * stored value was loaded and dropped on the floor (covered in
 * `test/sessionManager.test.ts`, where the rest of `applySettings` lives).
 * And it worked anyway because with nothing restored the panel passes no
 * start option, so the CLI falls back to `~/.claude/settings.json`, which on
 * the reporting machine reads `"outputStyle": "Concise"`.
 *
 * Which is the second bug and it outlives the fix for the first: the panel
 * ASSUMED `default` rather than reading what the CLI says is in force. This
 * file covers that half.
 *
 * Measured by `scripts/probe-output-style.mjs` on 2026-08-28, because the
 * comment this code replaced was measured off the wrong frame:
 *
 *   ~/.claude/settings.json          "Concise"
 *   start option                     (none passed)
 *   initializationResult()           output_style "Concise"
 *                                    available_output_styles
 *                                      ["default","Proactive","Concise",
 *                                       "Explanatory","Learning"]
 *   system/init stream frame         output_style "Concise"
 *                                    available_output_styles undefined
 *
 * Two facts fall out of that and both are load-bearing here. The list is NOT
 * custom-styles-only - it carries the built-ins plus, on this machine, a fifth
 * name the hardcoded list never had. And `output_style` echoes whatever was
 * SENT: the same probe with `NoSuchStyle` came back `NoSuchStyle`, so it only
 * says something new when the panel sent nothing.
 */
describe('what the CLI says is running', () => {
  it('is taken off the init frame, and is not a setting', () => {
    const catalogue = emptyCatalogue();
    expect(catalogue.outputStyleInForce).toBeUndefined();

    applyInitFrame(catalogue, { output_style: 'Concise' });
    expect(catalogue.outputStyleInForce).toBe('Concise');
  });

  it('is left alone by a frame that does not carry it', () => {
    // Not every init frame is a full one, and an absent field is not a claim
    // that nothing is in force. Overwriting with undefined would blank the
    // row on the next turn of a session that had already answered.
    const catalogue = emptyCatalogue();
    applyInitFrame(catalogue, { output_style: 'Concise' });
    applyInitFrame(catalogue, { skills: ['a'] });
    expect(catalogue.outputStyleInForce).toBe('Concise');
  });
});

describe('the Answer style row', () => {
  it('names what default resolves to, rather than the word default', () => {
    // The reported screenshot, in one line.
    expect(outputStyleDetail('default', 'Concise')).toBe('Default - Concise');
  });

  it('says nothing extra when there is nothing to say', () => {
    // No frame yet: the panel does not know, and inventing an answer here is
    // the defect this row exists to close, not a smaller version of it.
    expect(outputStyleDetail('default', undefined)).toBe('Default');
    // The CLI agrees with us.
    expect(outputStyleDetail('default', 'default')).toBe('Default');
    // An explicit choice IS what is running - `output_style` echoes what was
    // sent, so repeating it would be the row talking to itself.
    expect(outputStyleDetail('Concise', 'Concise')).toBe('Concise');
  });

  it('does not second-guess an explicit choice, even a disagreeing one', () => {
    // A style the CLI does not know is accepted and ignored, so a disagreement
    // here would most likely be a typo in the user's own choice - and the row
    // showing two names would not tell them that. The submenu already shows
    // which row is ticked.
    expect(outputStyleDetail('Learning', 'Concise')).toBe('Learning');
  });

  it('uses a custom style verbatim, having no label for it', () => {
    expect(outputStyleName('Pirate')).toBe('Pirate');
    expect(outputStyleDetail('default', 'Pirate')).toBe('Default - Pirate');
  });

  it('describes every built-in the CLI ships', () => {
    // The built-ins the CLI lists. Proactive is one of them; the test above used to take it as
    // the example of a CUSTOM style, which is how it sat in the menu with no
    // description at all.
    for (const style of ['default', 'Proactive', 'Concise', 'Explanatory', 'Learning']) {
      expect(OUTPUT_STYLE_LABELS[style]?.description).toBeTruthy();
    }
  });
});

describe('the list the menu offers', () => {
  const from = (state: typeof INITIAL_PANEL_STATE, message: HostToWebviewMessage) =>
    reducePanelState(state, { kind: 'host', message });
  const reduce = (message: HostToWebviewMessage) => from(INITIAL_PANEL_STATE, message);

  it('starts as the built-ins, so the row is never empty', () => {
    expect(INITIAL_PANEL_STATE.outputStyles).toEqual([...OUTPUT_STYLES]);
  });

  it('takes the CLI custom styles and keeps the built-ins', () => {
    const next = reduce({
      type: 'outputStyles',
      styles: ['default', 'Proactive', 'Concise', 'Explanatory', 'Learning'],
      inForce: 'Concise',
    });
    // Exactly the probe's answer, and every built-in still present. Order
    // matters to the menu, so it is pinned rather than sorted: the built-ins
    // first, in the order they have always been offered, then whatever else
    // the CLI has.
    expect(next.outputStyles).toEqual([
      'default',
      'Concise',
      'Explanatory',
      'Learning',
      'Proactive',
    ]);
    expect(next.outputStyleInForce).toBe('Concise');
  });

  it('never lets an empty answer blank a list it already had', () => {
    // The host asks twice - once on ready, before the session is warm and
    // while the answer is still empty. The models row learned this the hard
    // way and the comment there says so.
    const seeded = reduce({ type: 'outputStyles', styles: ['default', 'Proactive'] });
    const after = from(seeded, { type: 'outputStyles', styles: [] });
    expect(after.outputStyles).toEqual(['default', 'Concise', 'Explanatory', 'Learning', 'Proactive']);
  });

  it('keeps the style in force when a later message does not carry one', () => {
    const seeded = reduce({ type: 'outputStyles', styles: [], inForce: 'Concise' });
    const after = from(seeded, { type: 'outputStyles', styles: ['default'] });
    expect(after.outputStyleInForce).toBe('Concise');
  });
});
