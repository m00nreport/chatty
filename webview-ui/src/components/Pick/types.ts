/**
 * What the menu is given: an option, and the list a row can open instead of
 * choosing.
 *
 * Their own file because every sibling in this directory takes one of them as
 * an argument - the row draws an option, the key handling walks a list of
 * them - and a type all of them read should not have to be imported back out
 * of the component that happens to draw it. `index.tsx` re-exports all four, so
 * `from './Pick'` still names the whole of it.
 */
import type { ReactNode } from 'react';

/**
 * A list a row opens instead of choosing.
 *
 * It carries its own value and handler rather than reporting through the
 * parent's `onChange`, so folding four controls into one menu is the four
 * `options` / `value` / `onChange` triples they already had, moved. No routing
 * table in the caller, and no way for two of them to collide on a value.
 */
export type PickSubmenu = {
  title: string;
  value: string;
  options: readonly PickOption[];
  onChange: (value: string) => void;
  /**
   * Switches rather than a choice, exactly as on the outer menu: every option
   * is independently on or off, the list stays open across clicks, and `value`
   * is unused. It is what lets the display switches leave the top level for a
   * group of their own without each flick shutting the menu.
   */
  selected?: readonly string[];
  /**
   * Given, the list has a box to narrow it with, and this is what the empty
   * box says. For a list too long to read, such as the languages.
   */
  search?: string;
};

/** One rung of a `PickLevels` track, or a chip beside it. */
export type PickLevel = {
  value: string;
  label: string;
  /**
   * A level that is not a rung of the ladder. Drawn as a chip after the track
   * in its own colour, rendered as `pick-tone-<tone>` - today only Ultracode.
   */
  tone?: string;
  /** Said in the menu's footer while the pointer is on it. */
  description?: string;
  /**
   * The rung a toned level lights the track up to. Ultracode is xhigh with
   * the work fanned out, so it lights four rungs in its colour, not all five:
   * it is not a step past Max.
   */
  fills?: string;
};

/**
 * A choice along one ladder, drawn as a track inside its row rather than as
 * a list behind it. Reasoning effort is the one: five steps of the same thing
 * read better as a meter than as five rows, and it is one click instead of two.
 */
export type PickLevels = {
  options: readonly PickLevel[];
  value: string;
  onChange: (value: string) => void;
};

export type PickOption = {
  value: string;
  label: string;
  /** More words a search finds it by: what a language calls itself, its code. */
  find?: string;
  /**
   * For a CHOICE, the line under its label. For a switch, a row that opens a
   * list, or a track, it is said in the menu's footer while that row is
   * highlighted instead: those rows are one line each, and a column of
   * one-line explanations under every switch is what made the menu a wall.
   */
  description?: string;
  /**
   * A heading printed above this option. Options carrying the same group in a
   * row sit under one heading - which is how the older models stay in the same
   * menu as the current ones instead of needing a second control that cannot
   * show which is selected.
   */
  group?: string;
  /**
   * The current answer, printed right-aligned on the row. It is what lets a
   * control live in a menu and still be readable without opening it - the
   * reason four pickers could leave the composer row at all.
   */
  detail?: string;
  /**
   * The caveat the row has no room for, on hover.
   *
   * Descriptions are held to one line - the cap and the measurement behind it
   * are in test/settingsSwitches.test.ts - so a switch with a second thing to
   * say cannot say it in place. Dropping it is not the alternative: what these
   * carry is always some version of "this does not take effect the way you
   * expect", and hovering is precisely what someone does when a switch seems
   * not to have worked.
   */
  title?: string;
  /** Given, the row opens this in place of the menu rather than choosing itself. */
  submenu?: PickSubmenu;
  /**
   * The row does something rather than being on or off: `onChange` is told, and
   * the menu stays. Choosing the key to hold for the microphone is the one.
   */
  action?: boolean;
  /** Given, the row carries a track of levels instead of choosing itself. */
  levels?: PickLevels;
  /** A small glyph before the label, for the rows of a menu's top level. */
  icon?: ReactNode;
  /**
   * A switch drawn as a chip, with this as its word. Consecutive chips share a
   * line - four counters that are one decision take one row instead of four.
   */
  chip?: string;
  /**
   * A switch that cannot be turned on right now, dimmed and deaf to a click.
   * The reason goes in `detail`, which stays at full strength beside it.
   * Only ever set on a switch that is OFF: one that is on has to stay
   * possible to turn off, whatever stopped it working.
   */
  disabled?: boolean;
  /**
   * A name for this option's own colour, rendered as `pick-tone-<tone>`.
   *
   * For the rare option that is not another rung on the same ladder - today
   * only `ultracode`, which spends agents rather than thinking harder. Kept as
   * a name rather than a colour so the menu does not start carrying literal
   * values, which would be a bug in one of the two themes by construction.
   */
  tone?: string;
};
