import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';

/**
 * The question card is drawn INSIDE the scroller, and three separate pieces
 * have to agree about that or it half-works in a way nothing else notices.
 *
 * It was pinned above the composer until 2026-09-21, with the permission
 * prompt, on the argument that a blocked turn has to be seen. Measured on the
 * window it was reported from: four options with a sentence each is 445px,
 * which left an 800px panel 144px of transcript and, at 600px, pushed the
 * composer off the bottom edge - `.asks` is `flex: none` and the scroller
 * floors at its own padding, so the overflow goes to whatever is last. The
 * card that could not be scrolled away also could not be scrolled PAST.
 *
 * What holds it together now:
 *
 * - `App.tsx` renders it inside `.stream-content`, not beside it. The follow
 *   effect's ResizeObserver watches that one element, so a card mounted as its
 *   sibling changes no height it is looking at, and a question can arrive
 *   below the fold with nothing scrolling to it.
 * - The two cards that stayed pinned say so with `.pinned`, which is what
 *   carries them into the shared pinned-column rule. A bare `.asks` is now the
 *   in-transcript one, and it is also what the follow effect looks for when it
 *   decides not to land past the top of a card taller than the panel.
 *
 * A rename or a move breaks one of those silently: the card still draws, still
 * answers, and is merely in the wrong place, full-bleed, or scrolled past.
 * This is cheaper than finding that out from a screenshot.
 */
const root = path.join(__dirname, '..');
const APP = readFileSync(path.join(root, 'webview-ui', 'src', 'App.tsx'), 'utf8');
const QUESTIONS = readFileSync(
  path.join(root, 'webview-ui', 'src', 'components', 'Questions.tsx'),
  'utf8'
);
const PERMISSION = readFileSync(
  path.join(root, 'webview-ui', 'src', 'components', 'PermissionPrompt.tsx'),
  'utf8'
);
const PROPOSAL = readFileSync(
  path.join(root, 'webview-ui', 'src', 'components', 'PlanProposal.tsx'),
  'utf8'
);
const CSS = readFileSync(path.join(root, 'webview-ui', 'src', 'main.css'), 'utf8');

describe('the question card rides the transcript', () => {
  it('is rendered inside .stream-content, above the pinned stack', () => {
    const content = APP.indexOf('className="stream-content"');
    const card = APP.indexOf('<Questions ');
    // The jump arrow is the landmark, not the permission prompt: it is drawn
    // after the scroller closes, so "before it" is the same claim as "inside
    // the scroller" and a card moved back to the pinned stack lands after it.
    // Anchoring on `<PermissionPrompt` alone does not discriminate - the
    // pinned position is before that too, and this test passed on it.
    const afterScroller = APP.indexOf('className="jump-bottom"');
    expect(content).toBeGreaterThan(-1);
    expect(card).toBeGreaterThan(content);
    expect(card).toBeLessThan(afterScroller);
  });

  it('is the only blocking card that left the pinned stack', () => {
    // The two that stay are short, and for them "this has to be seen" is true.
    const stack = APP.slice(APP.indexOf('<PlanProposals '));
    expect(stack).toContain('<PermissionPrompt ');
    expect(stack).not.toContain('<Questions ');
  });

  it('is the one wrapper that is not .pinned', () => {
    expect(QUESTIONS).toContain('className="asks"');
    expect(PERMISSION).toContain('className="asks pinned"');
    expect(PROPOSAL).toContain('className="asks pinned"');
    // The follow effect finds it by the same bare class, scoped to the
    // scroller - which is why the two pinned ones cannot be caught by it.
    expect(APP).toContain(".querySelector('.asks')");
  });

  it('takes the pinned column with .pinned, so nothing has to un-take it', () => {
    // The shared rule gives a pinned block `--measure` and centres it. The
    // in-transcript card must not be in that list: the scroller pads itself to
    // the same column, so the max-width would draw a second, narrower one
    // inside it - which is what four negating declarations used to hide.
    const shared = CSS.slice(0, CSS.indexOf('max-width: var(--measure)'));
    expect(shared.slice(shared.lastIndexOf('.live-agents,'))).toContain('.asks.pinned,');
    expect(CSS).not.toContain('.asks.in-transcript');
  });
});
