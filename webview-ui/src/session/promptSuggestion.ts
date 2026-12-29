/**
 * The suggested next message: what the CLI thinks the person will type after
 * the turn that just ended, greyed into the empty composer the way the
 * terminal does it.
 *
 * The CLI writes it, not the panel. With `promptSuggestions` on it sends a
 * `prompt_suggestion` frame after a `result`: one short sentence. Measured 2026-11-20 with `scripts/probe-prompt-suggestion.mjs`: ~0.8s after
 * the result, in the panel's own session shape, on CLI 2.1.323 and 2.1.330.
 * Not every turn has one: `sdk.d.ts` lists when there is none, at
 * `promptSuggestions`.
 *
 * Three small rules, here so they can be run without a DOM.
 */

import { KEY } from '../keys';

/** The text of a `prompt_suggestion` frame, or undefined for any other frame. */
export function suggestionIn(frame: { type?: unknown; suggestion?: unknown }): string | undefined {
  if (frame.type !== 'prompt_suggestion' || typeof frame.suggestion !== 'string') {
    return undefined;
  }
  const text = frame.suggestion.trim();
  return text ? text : undefined;
}

/**
 * What the composer shows, if anything.
 *
 * The switch is read here rather than only at the start of a session, because
 * it has two speeds: asking for suggestions is a start option, so turning it
 * off leaves the running CLI still sending them, and off has to mean off now.
 * `busy` is read for the frame that was already on its way when a message
 * went out: the CLI abandons a suggestion when the next message arrives, but
 * one sent a moment earlier still lands, and it answers a turn that is over.
 */
export function composerSuggestion(state: {
  settings: { promptSuggestions: boolean };
  busy: boolean;
  suggestion: string | undefined;
}): string | undefined {
  return state.settings.promptSuggestions && !state.busy ? state.suggestion : undefined;
}

/**
 * Whether a key takes the suggestion into the box. Tab, as the terminal does,
 * and the Right arrow, which is what the eye expects of grey text ahead of the
 * caret.
 *
 * Only in an EMPTY box: once anything is typed the grey text is gone and both
 * keys go back to their ordinary jobs. With Shift, Tab is still the way out
 * of the box backwards, and a modified arrow belongs to selection and word
 * moves, so neither is taken. Enter is deliberately not one of them: it
 * would send words the person never wrote or saw in the box.
 */
export function takesSuggestion(
  event: { key: string; shiftKey: boolean; ctrlKey: boolean; altKey: boolean; metaKey: boolean },
  draft: string,
  suggestion: string | undefined
): suggestion is string {
  if (!suggestion || draft !== '') {
    return false;
  }
  if (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) {
    return false;
  }
  return event.key === KEY.tab || event.key === KEY.right;
}
