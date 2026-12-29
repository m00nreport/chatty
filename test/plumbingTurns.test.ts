import { describe, it, expect } from 'vitest';
import { PLUMBING_TURN_PREFIXES, isPlumbingTurn } from '../src/plumbingTurns';
import { rewindTargets } from '../src/rewind';
import { buildSessionView } from '../webview-ui/src/session/reducer';
import type { RawMessage } from '../webview-ui/src/session/types';

/**
 * The invariant the two halves have to keep together: **a row the panel does
 * not count as a turn is a row `rewindTargets` does not offer.**
 *
 * Written after that invariant was found broken in production, measured
 * against a real transcript rather than argued: one stored session gave 20
 * rewind targets and 9 of them were `<task-notification>` rows, showing up in
 * the picker as `<task-notification> <task-id>ae4187dd… <tool-use-id>…`. The
 * newest such row is labelled "the last thing you asked".
 *
 * The second failure is the one that costs files. `targetForTurn` falls back
 * to POSITION when the same text was sent twice, and the panel numbers turns
 * without these rows while the picker listed them - so the two lists were out
 * of step by up to nine, and rewinding to the second of two identical prompts
 * restored a different turn's checkpoint.
 *
 * A per-wrapper test would not have caught it: `test/rewind.test.ts` checks
 * one tag at a time, and the tag that was missing was simply never listed.
 * So this walks the list itself and drives BOTH functions, which is what makes
 * adding a fourth wrapper without wiring it up fail here.
 */

const user = (uuid: string, text: string): RawMessage =>
  ({ type: 'user', uuid, parent_tool_use_id: null, message: { content: text } }) as RawMessage;

/** A body of the right shape for each wrapper, so the fold really folds it. */
const BODIES: Record<string, string> = {
  '<local-command-': '<local-command-stdout>Set model to sonnet</local-command-stdout>',
  '<task-notification>':
    '<task-notification><task-id>t1</task-id><summary>Agent finished</summary></task-notification>',
  '<vscode-terminal-finished>':
    '<vscode-terminal-finished>\n`npm test` finished in VS Code terminal [3] - exit 0.\n' +
    '12 passed\n</vscode-terminal-finished>',
};

describe('rows that are plumbing rather than turns', () => {
  it('has a body in this test for every prefix the predicate knows', () => {
    // The list is the thing under test, so it is walked rather than re-typed.
    // A prefix added to `plumbingTurns.ts` with no body here fails on this
    // line instead of silently skipping the two assertions below.
    expect(Object.keys(BODIES).sort()).toEqual([...PLUMBING_TURN_PREFIXES].sort());
  });

  for (const [prefix, body] of Object.entries(BODIES)) {
    describe(prefix, () => {
      it('is recognised by the predicate', () => {
        expect(isPlumbingTurn(body)).toBe(true);
      });

      it('is not offered as a point to rewind to', () => {
        expect(rewindTargets([user('a', 'run the tests'), user('b', body)])).toEqual([
          { uuid: 'a', label: 'run the tests' },
        ]);
      });

      /**
       * The other half, and the half a `rewindTargets`-only test cannot see:
       * the panel must not count it either, or the two lists drift apart by
       * one for every such row and `targetForTurn`'s position fallback lands
       * on the wrong turn.
       */
      it('does not count as a turn in the panel', () => {
        const view = buildSessionView([user('a', 'run the tests'), user('b', body)]);
        expect(view.turns).toBe(1);
        expect(view.main.filter((row) => row.kind === 'user')).toHaveLength(1);
      });
    });
  }

  it('leaves an ordinary message alone', () => {
    expect(isPlumbingTurn('run the tests')).toBe(false);
    // A message that MENTIONS a tag is not one: the prefix is matched at the
    // start of the body, not anywhere in it.
    expect(isPlumbingTurn('what does <task-notification> mean?')).toBe(false);
  });

  it('tolerates leading whitespace, which the two callers trim differently', () => {
    expect(isPlumbingTurn(`  ${BODIES['<local-command-']}`)).toBe(true);
  });
});
