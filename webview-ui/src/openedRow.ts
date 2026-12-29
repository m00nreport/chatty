/**
 * A row opened at the foot of the transcript stays where it was pressed.
 *
 * At the bottom the panel follows its own end, so whatever opened there pushed
 * everything above it up: the line that was pressed left from under the
 * pointer, and past the top edge in a short panel, with the end of what it
 * opened in its place (seen while filming the README, 2026-12-28). What the
 * reader opened is what they want to read, so for a moment after their click
 * the line is held instead, and the view moves only as far as the opened part
 * needs - `scrollToOpened`. The same further up, where a row near the bottom
 * edge used to open under it, out of sight.
 */
import { giveBack, topIn, type BottomSlack } from './bottomSlack';
import { scrollToOpened } from './scrolling';

/** What opens something in place: a fold's own line, and a work window's. */
const OPENERS = 'summary, button[aria-expanded]';

/** How long after the click what grows is what it opened, and not the reply going on under it. */
const OPENED_MS = 400;

export type OpenedRow = {
  /** The line that was pressed, and where it stood in the view. */
  line: Element;
  y: number;
  /** The transcript's height the last time anyone looked. */
  height: number;
  until: number;
};

/** The row a click is about to open, or nothing for a click that opens none. */
export function openingRow(target: EventTarget | null, stream: HTMLElement, now: number): OpenedRow | undefined {
  const content = stream.querySelector<HTMLElement>('.stream-content');
  // The nearest control is the one that was pressed: Stop or Open inside a
  // row's line is its own action and opens nothing.
  const line = target instanceof Element ? target.closest(`${OPENERS}, button, a, input`) : null;
  if (!content || !line?.matches(OPENERS) || !content.contains(line)) {
    return undefined;
  }
  const fold = line.parentElement;
  const open = fold instanceof HTMLDetailsElement ? fold.open : line.getAttribute('aria-expanded') === 'true';
  return open ? undefined : { line, y: topIn(line, stream), height: content.offsetHeight, until: now + OPENED_MS };
}

/** Whether `row` is still the reader's last word on where the view should be. */
export function isOpening(row: OpenedRow | undefined, now: number): row is OpenedRow {
  return row !== undefined && now < row.until && row.line.isConnected;
}

/** The transcript changed size under an opened row: put the row back, and show as much of it as fits. */
export function holdOpened(
  row: OpenedRow,
  stream: HTMLElement,
  content: HTMLElement,
  slack: BottomSlack,
  spacer: HTMLElement | null
): void {
  // The room kept at the foot is blank, so what opens takes it before the
  // end of the transcript goes under the edge.
  if (spacer) {
    giveBack(slack, spacer, content.offsetHeight - row.height);
  }
  row.height = content.offsetHeight;
  stream.scrollTop += topIn(row.line, stream) - row.y;
  const top = topIn(row.line, stream);
  const fold = row.line.parentElement ?? row.line;
  stream.scrollTop += scrollToOpened({ top, bottom: top + fold.getBoundingClientRect().height, view: stream.clientHeight });
  row.y = topIn(row.line, stream);
}
