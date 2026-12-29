import { describe, it, expect } from 'vitest';
// @ts-expect-error - scripts/ is plain JS with no declarations, on purpose.
import { demoScript, FACES } from '../scripts/demo.mjs';
import { SIGNED_OUT_MESSAGE } from '../src/claudeAuth';
import { installWays, missingClaudeMessage } from '../src/installWays';
import { TERMINAL_LATE_END_TAG } from '../src/terminalNames';
import { buildSessionView, describeActivity, liveMood } from '../webview-ui/src/session/reducer';
import type { RawMessage } from '../webview-ui/src/session/types';

/**
 * The demo overlay parses, runs, and offers a button for every state it
 * declares.
 *
 * Written after breaking it: a backtick inside a comment ended the template
 * literal `demoScript()` returns, the module stopped parsing, and the preview
 * answered 404 on the page while still serving its assets - which reads as a
 * server problem rather than a syntax one. Nothing caught it. The whole suite
 * stayed green, because until now nothing here imported this file, and the
 * lane that would have noticed is the owner's browser.
 *
 * That is the gap worth closing rather than the backtick. `demo.mjs` is the
 * one piece of the webview lane an agent owns (CLAUDE.md), so it is the one
 * piece that has to fail loudly in the lane an agent runs.
 *
 * And it does: the same backtick-in-a-comment broke it TWICE more on
 * 2026-08-28, both times in a comment explaining something else, both times
 * caught here within a minute. So the trap is not learned-once - the overlay
 * simply does not look like a template literal from inside it. What the
 * failure reads as is worth knowing in advance: rollup, at collection, with
 * `Expected ';', got 'ident'` and no mention of a backtick. `node --check
 * scripts/demo.mjs` names the line.
 */
describe('the preview demo', () => {
  const script = demoScript() as string;

  it('is a string with the overlay in it', () => {
    // Importing this file at all is most of the test: a parse error in
    // `demo.mjs` fails the suite at collection, which is exactly what was
    // missing.
    expect(script.length).toBeGreaterThan(1000);
    expect(script).toContain('demo-bar');
  });

  it('gives every declared state a button to press', () => {
    // The bar is a hand-written list, not a walk of STATES - so a state added
    // without a button is invisible, which is how four sign-in states shipped
    // that nobody could reach. Read back out of the generated script rather
    // than from an exported list: what matters is what the page ends up with.
    // Read off the JSON the page is actually handed, not off the source: the
    // overlay embeds `JSON.stringify(STATES)` on one line, so source
    // indentation is not there to match against.
    const line = script.split('\n').find((text) => text.trim().startsWith('const STATES = '));
    expect(line, 'the overlay declares STATES').toBeDefined();
    const declared = Object.keys(
      JSON.parse(line!.trim().replace(/^const STATES = /, '').replace(/;$/, ''))
    );
    expect(declared.length).toBeGreaterThan(20);

    const unreachable = declared.filter((state) => !script.includes(`STATES.${state}`));
    expect(unreachable).toEqual([]);
  });

  it('offers every face of the live strip, each from an empty session', () => {
    // The seed has subagents running, and they outrank every other face, so a
    // face pressed on top of it read as subagent - of nineteen presets, only
    // compacting and waiting got through (measured 2026-09-22). So each face
    // reloads into an empty session behind a flag, the idiom History uses,
    // and the buttons are built from FACES so none can go missing.
    //
    // The embed is the part that can be forgotten: FAKE_SESSIONS was once
    // left out of the overlay, and History threw on its first line.
    expect(script).toContain(`const FACES = ${JSON.stringify(FACES)};`);
    expect(script).toContain('Object.keys(FACES)');
    expect(script).toContain("localStorage.getItem('demo-face')");
  });

  it('reaches the face each button is named for', () => {
    // The part of it that is the transcript's to decide. Thinking and Writing
    // come from the two live buffers, which only the panel fills, so for those
    // the frames are checked to carry the delta that fills them.
    const payloads = (frames: { type: string; payload?: RawMessage }[]) =>
      frames.filter((frame) => frame.type === 'sdkMessage').map((frame) => frame.payload!);
    const moodOf = (label: string) =>
      liveMood(describeActivity(buildSessionView(payloads(FACES[label]))));

    expect(moodOf('Running tool')).toBe('tool');
    expect(moodOf('Three reads at once')).toBe('tool');
    expect(moodOf('After a tool')).toBe('idle');
    expect(moodOf('Retrying')).toBe('waiting');
    // Its subagent is in the pin, and the strip is about the reply.
    expect(moodOf('Subagent in the background')).toBe('idle');
    for (const [label, card] of [
      ['Needs permission', 'permissionRequest'],
      ['Needs an answer', 'questionRequest'],
    ]) {
      expect(FACES[label].map((frame: { type: string }) => frame.type)).toContain(card);
    }
    expect(moodOf('Waiting for Claude')).toBe('idle');
    expect(moodOf('Thinking')).toBe('idle');
    expect(JSON.stringify(FACES.Thinking)).toContain('thinking_delta');
    expect(moodOf('Writing')).toBe('idle');
    expect(JSON.stringify(FACES.Writing)).toContain('text_delta');
    expect(moodOf('Writing a file')).toBe('idle');
    expect(JSON.stringify(FACES['Writing a file'])).toContain('input_json_delta');
    expect(FACES.Reopening).toEqual([{ type: 'restoring' }]);
  });

  it('carries the sign-in states the banner needs', () => {
    for (const state of ['signedOut', 'authExpired', 'needsSignIn', 'signingIn', 'signInFailed', 'signedIn']) {
      expect(script).toContain(`STATES.${state}`);
    }
    // Spelled out in the demo for the same reason as the tag below.
    expect(script).toContain(SIGNED_OUT_MESSAGE);
  });

  // Until 2026-12-28 this one was kept in step by hand, and had gone on
  // showing an npm line the panel no longer led with.
  it('says what the panel says when Claude Code is missing', () => {
    expect(script).toContain(JSON.stringify(installWays('darwin')));
    expect(script).toContain(JSON.stringify(missingClaudeMessage('darwin')));
  });

  /**
   * `demo.mjs` is plain JS re-imported by the preview server, so it genuinely
   * cannot import a `.ts` constant and spells the tag out. This is where that
   * third spelling gets pinned - the test CAN import both sides.
   *
   * What it buys: renaming `TERMINAL_LATE_END_TAG` otherwise leaves the
   * owner's `npm run preview` quietly drawing a raw `<vscode-terminal-finished>`
   * bubble instead of the note, in the lane an agent is told not to look at.
   */
  it('seeds the terminal completion message under the tag the panel folds', () => {
    expect(script).toContain(`<${TERMINAL_LATE_END_TAG}>`);
    expect(script).toContain(`</${TERMINAL_LATE_END_TAG}>`);
  });
});
