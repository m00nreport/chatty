import { describe, expect, it } from 'vitest';
import {
  blocksOf,
  footLine,
  footLines,
  levelFill,
  levelNote,
  stepLevel,
  visibleEntries,
} from '../webview-ui/src/components/Pick/entries';
import type { PickOption } from '../webview-ui/src/components/Pick';
import {
  APPEARANCE,
  APPEARANCE_GROUPS,
  MENU_ROW_DESCRIPTIONS,
  TOGGLE_LABELS,
  effortLevels,
  effortsFor,
} from '../webview-ui/src/components/Composer/labels';

/**
 * Which rows the Settings menu shows and what taking each one does. The menu
 * and an opened list are two views of the same options, so a row that means
 * one thing in one view and another in the next is the bug this guards.
 */
const noop = () => {};

const MENU: PickOption[] = [
  {
    value: 'model',
    label: 'Model',
    submenu: {
      title: 'Model',
      value: 'opus',
      onChange: noop,
      options: [
        { value: 'opus', label: 'Opus 5.5' },
        { value: 'haiku', label: 'Haiku 5.5', description: 'Fastest, for quick answers' },
      ],
    },
  },
  {
    value: 'effort',
    label: 'Reasoning effort',
    levels: { value: 'high', onChange: noop, options: effortLevels(effortsFor(undefined)) },
  },
  {
    value: 'appearance',
    label: 'Appearance',
    submenu: {
      title: 'Appearance',
      value: '',
      selected: ['showCost'],
      onChange: noop,
      options: [
        { value: 'expandTools', label: 'Tool call chain', group: 'Conversation' },
        { value: 'showCost', label: 'Cost counter', chip: 'Cost', group: 'Counters' },
        { value: 'showTokens', label: 'Token counter', chip: 'Tokens', group: 'Counters' },
      ],
    },
  },
  { value: 'terminals', label: 'Terminals', group: 'Switches' },
];

const view = (input: { openSub?: string }) =>
  visibleEntries({ options: MENU, value: '', selected: ['terminals'], ...input });

describe('the rows of the menu', () => {
  it('says what each top-level row does when taken', () => {
    expect(view({}).map((row) => [row.option.value, row.kind, row.chosen])).toEqual([
      ['model', 'opens', false],
      ['effort', 'levels', false],
      ['appearance', 'opens', false],
      ['terminals', 'switch', true],
    ]);
  });

  it('shows an opened list in place of the menu, answering to its own value', () => {
    expect(view({ openSub: 'model' }).map((row) => [row.option.value, row.kind, row.chosen, row.owner])).toEqual([
      ['opus', 'choice', true, 'model'],
      ['haiku', 'choice', false, 'model'],
    ]);
    expect(view({ openSub: 'appearance' }).map((row) => [row.option.value, row.kind, row.chosen])).toEqual([
      ['expandTools', 'switch', false],
      ['showCost', 'switch', true],
      ['showTokens', 'switch', false],
    ]);
  });

  it('falls back to the menu when the opened row is gone', () => {
    // The effort row hides on a model without effort; a list that was open
    // when its row went must not leave the menu empty.
    expect(view({ openSub: 'nothing-here' }).map((row) => row.option.value)).toEqual([
      'model',
      'effort',
      'appearance',
      'terminals',
    ]);
  });
});

describe('how the rows are drawn', () => {
  it('heads each group once and gathers chips onto one line', () => {
    expect(blocksOf(view({ openSub: 'appearance' }))).toEqual([
      { kind: 'group', title: 'Conversation' },
      { kind: 'row', at: 0 },
      { kind: 'group', title: 'Counters' },
      { kind: 'chips', at: [1, 2] },
    ]);
  });

});

describe('the footer', () => {
  // The menu is anchored by its bottom edge, so a footer that grows pushes
  // every row above it up. On macOS "Ultracode: ..." wrapped to two lines, the
  // chip slid out from under the pointer, the line went away, the chip slid
  // back, and the menu shook. Whatever is pointed at, the footer may only ever
  // show a line it already made room for.
  const described: PickOption[] = MENU.map((option) =>
    option.value === 'terminals' ? { ...option, description: 'Lets Claude see your terminals' } : option
  ).map((option) => (option.value === 'appearance' ? { ...option, description: 'Strips and counters' } : option));
  const entries = visibleEntries({ options: described, value: '', selected: ['terminals'] });
  const notes = [undefined, ...(described.find((option) => option.levels)?.levels?.options.map(levelNote) ?? [])];

  it('makes room for every line any row or level can put there', () => {
    const lines = footLines(entries);
    entries.forEach((_, active) => {
      for (const note of notes) {
        const line = footLine({ entries, active, note });
        if (line !== undefined) {
          expect(lines, `row ${active}, ${note ?? 'no level'}`).toContain(line);
        }
      }
    });
  });

  it("says each level's line while the pointer is on it, and the row's own otherwise", () => {
    const effort = entries.findIndex((row) => row.kind === 'levels');
    const ultracode = levelNote({ value: 'ultracode', label: 'Ultracode', description: 'Extra high, split across subagents' });
    expect(footLine({ entries, active: effort, note: ultracode })).toBe(ultracode);
    expect(footLines(entries)).toContain('Lets Claude see your terminals');
    // A note left behind by a level is not said over another row.
    const terminals = entries.findIndex((row) => row.option.value === 'terminals');
    expect(footLine({ entries, active: terminals, note: ultracode })).toBe('Lets Claude see your terminals');
  });

  it('has nothing to make room for on a list of choices, which say theirs in place', () => {
    expect(footLines(view({ openSub: 'model' }))).toEqual([]);
  });
});

describe('the effort track', () => {
  const track = (value: string) => ({ options: effortLevels(effortsFor(undefined)), value });

  it('lights the rungs up to the current level', () => {
    expect(levelFill(track('low'))).toEqual({ rungs: 5, lit: 1 });
    expect(levelFill(track('max'))).toEqual({ rungs: 5, lit: 5 });
  });

  it('lights Ultracode up to xhigh in its own colour, not past Max', () => {
    expect(levelFill(track('ultracode'))).toEqual({ rungs: 5, lit: 4, tone: 'ultracode' });
  });

  it('steps along the track and stops at its ends', () => {
    expect(stepLevel(track('high'), 1)).toBe('xhigh');
    expect(stepLevel(track('low'), -1)).toBeUndefined();
    expect(stepLevel(track('max'), 1)).toBe('ultracode');
    expect(stepLevel(track('ultracode'), 1)).toBeUndefined();
    // Down from Ultracode is the rung it rides on, not Max, which would light
    // more of the track for a step meant as "less".
    expect(stepLevel(track('ultracode'), -1)).toBe('xhigh');
  });

  it('offers Ultracode only to a model with xhigh', () => {
    expect(effortsFor(['low', 'medium', 'high'])).toEqual(['low', 'medium', 'high']);
    expect(effortsFor(['low', 'xhigh'])).toEqual(['low', 'xhigh', 'ultracode']);
  });
});

describe('the Settings menu copy', () => {
  it('files every Appearance switch in exactly one group', () => {
    expect(new Set(APPEARANCE).size).toBe(APPEARANCE.length);
  });

  it('gives every counter a chip word, and no other switch one', () => {
    const counters = APPEARANCE_GROUPS.find((group) => group.title === 'Counters')?.toggles ?? [];
    for (const [toggle, labels] of Object.entries(TOGGLE_LABELS)) {
      expect(Boolean(labels.chip), toggle).toBe(counters.includes(toggle as never));
    }
  });

  it('says each effort level in one line of the footer, like a switch', () => {
    // The footer makes room for its longest line, so one over the measure
    // costs every Settings menu a second, mostly empty line.
    for (const level of effortLevels(effortsFor(undefined))) {
      expect(levelNote(level).length, levelNote(level)).toBeLessThanOrEqual(47);
    }
  });

  it('says each opening row in one line of the footer, like a switch', () => {
    // The same 47-character measure test/settingsSwitches.test.ts holds the
    // switches' descriptions to.
    for (const description of Object.values(MENU_ROW_DESCRIPTIONS)) {
      expect(description.length, description).toBeLessThanOrEqual(47);
    }
  });
});
