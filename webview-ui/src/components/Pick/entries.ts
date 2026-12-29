/**
 * Which rows a menu shows, and what each of them is.
 *
 * Pure on purpose: the menu and a list one of its rows opened are two views
 * of the same options, and which one is showing decides what a click, Enter
 * or an arrow key does. Written as one function the two cannot disagree, and
 * the unit suite - the only automatic lane here - can read it.
 */
import type { PickLevel, PickLevels, PickOption, PickSubmenu } from './types';

/**
 * What a row does when it is taken.
 *
 * `choice` answers its list and shuts the menu; `switch` flips and leaves it
 * open; `action` does its one thing and leaves it open too; `opens` shows its
 * list in place of the menu; `levels` carries a track and is answered by the
 * track, not by the row.
 */
export type RowKind = 'choice' | 'switch' | 'action' | 'opens' | 'levels';

export type Entry = {
  option: PickOption;
  kind: RowKind;
  /** This row is the answer - or one of them, on a list of switches. */
  chosen: boolean;
  /** The row whose list this one belongs to; absent for the menu's own rows. */
  owner?: string;
};

type List = { value: string; selected?: readonly string[] };

function entry(option: PickOption, list: List, topLevel: boolean, owner?: string): Entry {
  const kind: RowKind = option.levels
    ? 'levels'
    : topLevel && option.submenu
      ? 'opens'
      : option.action
        ? 'action'
        : list.selected
          ? 'switch'
          : 'choice';
  const chosen = list.selected ? list.selected.includes(option.value) : option.value === list.value;
  return { option, kind, chosen, ...(owner === undefined ? {} : { owner }) };
}

/** The rows on screen: the open list, else the menu itself. */
export function visibleEntries(input: {
  options: readonly PickOption[];
  value: string;
  selected?: readonly string[];
  openSub?: string;
  /** What is typed in the open list's search box. */
  query?: string;
}): Entry[] {
  const root: List = { value: input.value, selected: input.selected };
  const sub = submenuOf(input.options, input.openSub);
  if (sub && input.openSub !== undefined) {
    return found(sub.options, input.query ?? '').map((option) => entry(option, sub, false, input.openSub));
  }
  return input.options.map((option) => entry(option, root, true));
}

/**
 * The options holding every word typed, those with a word that BEGINS that way
 * first: "ch" is Chinese before it is French. The middle of a word still
 * counts, because not every script puts a space where a word begins.
 */
function found(options: readonly PickOption[], query: string): readonly PickOption[] {
  const typed = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (typed.length === 0) {
    return options;
  }
  const words = (option: PickOption) => ` ${option.label} ${option.find ?? ''}`.toLowerCase();
  const holding = options.filter((option) => typed.every((word) => words(option).includes(word)));
  const begins = (option: PickOption) => typed.every((word) => words(option).includes(` ${word}`));
  return [...holding.filter(begins), ...holding.filter((option) => !begins(option))];
}

/** The list a row with this value opens, if it has one. */
export function submenuOf(
  options: readonly PickOption[],
  owner: string | undefined
): PickSubmenu | undefined {
  return owner === undefined ? undefined : options.find((option) => option.value === owner)?.submenu;
}

/** A switch drawn as a chip. */
export function isChip(row: Entry): boolean {
  return row.kind === 'switch' && row.option.chip !== undefined;
}

export type Block =
  | { kind: 'group'; title: string }
  | { kind: 'row'; at: number }
  | { kind: 'chips'; at: number[] };

/**
 * The rows as they are drawn: a heading wherever the group changes, and a run
 * of chips gathered onto one line. `at` indexes `entries`, which stays the
 * one order the keyboard walks.
 */
export function blocksOf(entries: readonly Entry[]): Block[] {
  const blocks: Block[] = [];
  entries.forEach((row, at) => {
    const group = row.option.group;
    if (group && group !== entries[at - 1]?.option.group) {
      blocks.push({ kind: 'group', title: group });
    }
    const last = blocks[blocks.length - 1];
    if (isChip(row) && last?.kind === 'chips') {
      last.at.push(at);
    } else if (isChip(row)) {
      blocks.push({ kind: 'chips', at: [at] });
    } else {
      blocks.push({ kind: 'row', at });
    }
  });
  return blocks;
}

/** What the footer says while the pointer is on a level of a track. */
export function levelNote(level: PickLevel): string {
  return level.description ? `${level.label}: ${level.description}` : level.label;
}

/**
 * The footer's line: the level under the pointer, else the highlighted row's
 * own description. A choice says its line in place, so it puts nothing here.
 *
 * A level's note only while its row is the one highlighted: the keyboard
 * moving on would otherwise leave the last level the pointer touched there.
 */
export function footLine(input: {
  entries: readonly Entry[];
  active: number;
  note: string | undefined;
}): string | undefined {
  const highlighted = input.entries[input.active];
  return (
    (highlighted?.kind === 'levels' ? input.note : undefined) ??
    (highlighted && highlighted.kind !== 'choice' ? highlighted.option.description : undefined)
  );
}

/**
 * Every line `footLine` can give for this list, so the footer is as tall as
 * the longest of them from the moment the list shows.
 *
 * The menu is anchored by its bottom edge, so a footer that grows lifts every
 * row above it. Reported 2026-11-30 on macOS: "Ultracode: ..." wrapped to two
 * lines there, the chip rose out from under the pointer, the line went, the
 * chip came back under it, and the menu shook - 46 times in 1.5s measured.
 * On Windows the same line fitted by 3px, and wrapped anyway in a narrow tab.
 * Sizing to the longest line holds in every font and at every width, which no
 * cap on the copy can.
 */
export function footLines(entries: readonly Entry[]): string[] {
  const lines = entries.flatMap((row) => [
    ...(row.kind !== 'choice' && row.option.description ? [row.option.description] : []),
    ...(row.kind === 'levels' && row.option.levels ? row.option.levels.options.map(levelNote) : []),
  ]);
  return [...new Set(lines)];
}

/**
 * The level one step along the track, or undefined at its end. A toned level
 * steps down to the rung it rides on - from Ultracode to xhigh, not to Max,
 * which would light more of the track for a step meant as "less".
 */
export function stepLevel(levels: Pick<PickLevels, 'options' | 'value'>, step: number): string | undefined {
  const current = levels.options.find((level) => level.value === levels.value);
  if (step < 0 && current?.fills) {
    return current.fills;
  }
  const at = levels.options.findIndex((level) => level.value === levels.value);
  const next = Math.max(0, Math.min(levels.options.length - 1, (at < 0 ? 0 : at) + step));
  return next === at ? undefined : levels.options[next]?.value;
}

/**
 * How much of the track is lit: the rungs up to the current level, or up to
 * the rung a toned level `fills`, in that level's colour.
 */
export function levelFill(levels: Pick<PickLevels, 'options' | 'value'>): {
  rungs: number;
  lit: number;
  tone?: string;
} {
  const rungs = levels.options.filter((level) => !level.tone);
  const current = levels.options.find((level) => level.value === levels.value);
  const upTo = current?.tone ? current.fills : current?.value;
  const lit = rungs.findIndex((level) => level.value === upTo) + 1;
  return { rungs: rungs.length, lit, ...(current?.tone ? { tone: current.tone } : {}) };
}
