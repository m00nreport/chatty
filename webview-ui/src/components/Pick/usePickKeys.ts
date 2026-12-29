/**
 * The keyboard behaviour a native select would have given for free, for both
 * views of the menu at once.
 *
 * One handler rather than two. The list a row opens is drawn in place of the
 * menu, so there is only ever one list on screen and one highlight to move -
 * what differs between the views is how far Escape backs out, which is the
 * first case below.
 */
import { KEY, arrowStep } from '../../keys';
import { isChip, stepLevel } from './entries';
import type { Entry } from './entries';

export function usePickKeys({
  entries,
  active,
  setActive,
  choose,
  inList,
  back,
  close,
}: {
  /** The rows on screen, in the order the highlight walks them. */
  entries: readonly Entry[];
  active: number;
  setActive: React.Dispatch<React.SetStateAction<number>>;
  choose: (row: Entry) => void;
  /** A row's list is showing in place of the menu. */
  inList: boolean;
  /** Back from that list to the menu. */
  back: () => void;
  /** Shut the whole menu. */
  close: () => void;
}): (event: React.KeyboardEvent) => void {
  return (event) => {
    const row = entries[active];
    const levels = row?.kind === 'levels' ? row.option.levels : undefined;

    // In a list's search box the keys that move a caret or edit text are the
    // box's own. Enter still takes the highlighted row.
    if (event.target instanceof HTMLInputElement) {
      if (event.key === KEY.enter && row) {
        event.preventDefault();
        choose(row);
        return;
      }
      if (event.key !== KEY.escape && event.key !== KEY.up && event.key !== KEY.down) {
        return;
      }
    }

    switch (event.key) {
      case KEY.escape:
        // One step at a time: the list, then the menu. Closing both at once
        // loses the place of anyone who opened the wrong row.
        event.preventDefault();
        if (inList) {
          back();
        } else {
          close();
        }
        return;
      case KEY.down:
      case KEY.up:
        event.preventDefault();
        if (entries.length > 0) {
          const step = arrowStep(event.key);
          setActive((previous) => (previous + step + entries.length) % entries.length);
        }
        return;
      case KEY.home:
      case KEY.end:
        event.preventDefault();
        setActive(event.key === KEY.home ? 0 : entries.length - 1);
        return;
      case KEY.enter:
      case KEY.space:
        // A focused button inside the menu - Back - takes its own key, or
        // Enter on it would take the highlighted row instead.
        if (event.target !== event.currentTarget) {
          return;
        }
        if (row && row.kind !== 'levels') {
          event.preventDefault();
          choose(row);
        }
        return;
      case KEY.right:
      case KEY.left: {
        const step = event.key === KEY.right ? 1 : -1;
        const beside = entries[active + step];
        if (levels) {
          event.preventDefault();
          const next = stepLevel(levels, step);
          if (next !== undefined) {
            levels.onChange(next);
          }
        } else if (row && isChip(row)) {
          // Chips share a line, so the side arrows walk along it.
          event.preventDefault();
          if (beside && isChip(beside)) {
            setActive(active + step);
          }
        } else if (step > 0 && row?.kind === 'opens') {
          // The chevron on the row says which key opens it.
          event.preventDefault();
          choose(row);
        } else if (step < 0 && inList) {
          event.preventDefault();
          back();
        }
        return;
      }
      case 'Backspace':
        if (inList) {
          event.preventDefault();
          back();
        }
        return;
    }
  };
}
