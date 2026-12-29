import { describe, it, expect } from 'vitest';
import { ASK, FIRST, PLAN, STEER, composerHint } from '../webview-ui/src/composerHint';

/**
 * What the empty box says.
 *
 * This used to have a second half - a pill in the controls row that appeared
 * wherever the placeholder could not carry the news, so that between the two
 * plan mode was never unsaid. Both the pill and that invariant are gone,
 * because plan mode is now a rung of the permission picker: a control that
 * sits in the same row, wears its own colour, and reads "Plan mode" whether or
 * not anything is typed. An indicator that cannot disagree with the control is
 * better than two that can.
 *
 * So what is pinned here is the placeholder alone, and the two decisions in
 * it: steering while a turn runs, and otherwise a suggestion ahead of the
 * invitation and plan mode.
 */
describe('what the empty composer says', () => {
  it('offers the plain invitation when nothing special is on', () => {
    expect(composerHint({ planFirst: false, busy: false })).toEqual({ placeholder: ASK });
  });

  it('names plan mode while the box is empty and idle', () => {
    expect(composerHint({ planFirst: true, busy: false })).toEqual({ placeholder: PLAN });
  });

  /**
   * The one decision: what this message does to the turn in flight is the more
   * immediate fact, and plan mode applies to the turn after it. Nothing is
   * lost by giving the line to steering any more, because the picker says plan
   * mode is on the whole time.
   */
  it('gives the line to steering while a turn is running, plan mode or not', () => {
    expect(composerHint({ planFirst: false, busy: true })).toEqual({ placeholder: STEER });
    expect(composerHint({ planFirst: true, busy: true })).toEqual({ placeholder: STEER });
  });

  it('sends the reader to the opening screen own button first', () => {
    expect(composerHint({ planFirst: true, busy: false, missing: 'signIn' })).toEqual({ placeholder: FIRST.signIn });
    expect(composerHint({ planFirst: false, busy: false, missing: 'install' })).toEqual({ placeholder: FIRST.install });
  });

  it('shows the suggested next message in an idle box, ahead of the invitation and plan mode', () => {
    const suggestion = 'Go with the presigned URL';
    expect(composerHint({ planFirst: false, busy: false, suggestion })).toEqual({ placeholder: suggestion });
    expect(composerHint({ planFirst: true, busy: false, suggestion })).toEqual({ placeholder: suggestion });
    // Steering still wins while a turn runs, whatever is held.
    expect(composerHint({ planFirst: false, busy: true, suggestion })).toEqual({ placeholder: STEER });
  });

  it('says exactly one line, and a suggestion only in an idle box', () => {
    for (const planFirst of [false, true]) {
      for (const busy of [false, true]) {
        for (const suggestion of [undefined, 'held']) {
          const { placeholder } = composerHint({ planFirst, busy, suggestion });
          const allowed = suggestion && !busy ? [suggestion] : [ASK, PLAN, STEER];
          expect(allowed, `planFirst=${planFirst} busy=${busy} suggestion=${suggestion}`).toContain(placeholder);
        }
      }
    }
  });
});
