import { useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { reducedMotion } from '../reducedMotion';
import { workRows, type WorkNode, type WorkRow } from '../session/reducer';
import { workSummary } from '../session/workSummary';
import { holdsOpenRow } from './openRows';
import { useLongRunning } from '../useLongRunning';

/** Windows the reader opened, by id, so they stay open as the transcript redraws. */
const openWork = new Set<string>();

/** How many rows a live window shows before the oldest fade out of its top. */
export const WORK_ROWS = 5;

/** main.css's `--ease`: the animations here run from script, where a CSS variable does not reach. */
const EASE = 'cubic-bezier(0.2, 0, 0, 1)';

/**
 * A stretch of a turn's work in one window - the "compact work" switch, and
 * `workWindows` for which items are in it.
 *
 * While the turn works it shows its newest rows under a line summing them up,
 * no taller than `WORK_ROWS` rows: a new row slides the others up and the
 * oldest fade out of the top, so the work takes the same room however long it
 * runs. When the work is done the rows fold away under the line, which opens
 * them all again. A run of calls is one "N tool calls" row that grows as they
 * land (`workRows`). Narration between calls is in here as one line each
 * while the window is live, and in full once opened.
 */
export function WorkWindow({ node, row }: { node: WorkNode; row: (item: WorkRow, open: boolean) => ReactNode }) {
  // A live window that forms around a row the reader opened - a Thinking, a
  // diff - opens with it: clipped to a few rows, it would take the fold out of
  // view through its top, and that is what the click on a row in a live
  // window does too (`openFromRow`).
  const [open, setOpen] = useState(() => {
    if (node.live && !openWork.has(node.id) && holdsOpenRow(node.items)) {
      openWork.add(node.id);
    }
    return openWork.has(node.id);
  });
  // Following `node.live` the way React documents for state that tracks a
  // prop: the window that has just stopped being live folds its rows away.
  const [wasLive, setWasLive] = useState(node.live);
  const [folding, setFolding] = useState(false);
  // The rows came in by opening a folded window: the one time they enter
  // together. Opening a live one keeps the rows the reader was watching.
  const [unfolding, setUnfolding] = useState(false);
  const cameAlive = node.live && !wasLive;
  if (wasLive !== node.live) {
    setWasLive(node.live);
    if (!node.live && !open) {
      setFolding(true);
    }
  }

  const showsRows = open || node.live || folding;
  const windowed = !open && (node.live || folding);
  const grouped = workRows(node.items);
  // Finished and opened, a window that holds one run of calls and nothing else
  // shows the calls: "Read 2 files" opened onto "2 tool calls", which opened
  // onto the files. While it works the run stays one row that grows.
  const only = grouped.length === 1 ? grouped[0]! : undefined;
  const shown: WorkRow[] = open && !node.live && only?.kind === 'toolGroup' ? only.tools : grouped;
  const clipped = windowed && shown.length > WORK_ROWS;

  // The items there were when the rows were last drawn, which do not play an
  // entrance: only a row that arrives while the reader is watching does. A
  // row is keyed by its item, a run of calls by its first call. When a
  // window forms while the turn works, the only call that can have been on
  // screen is one standing alone at the start of its run - compact work
  // draws no draft for a call or an edit that lands in a window - so every
  // later one arrived with the window, a burst from a script included. With
  // the Activity strip off an edit's draft IS drawn, and the edit enters once
  // more as the window forms; left so, as the strip off is the rare case.
  // Thinking was on screen. Narration always was, whenever it joins: it
  // stood under the window in full until the next call took it in, so it
  // never enters - it replayed the entrance (measured 2026-11-30). And a
  // window that comes back to life - two merged when a queued message was
  // taken back - takes its rows as they are rather than replaying them.
  const seen = useRef<Set<string> | undefined>(undefined);
  if (!showsRows || seen.current === undefined || cameAlive) {
    const fresh = showsRows && node.live && seen.current === undefined;
    const known = fresh
      ? node.items.filter((item, index) => (item.kind !== 'tool' && item.kind !== 'edit') || index === 0)
      : node.items;
    seen.current = new Set(known.map((item) => item.id));
  }

  const body = useRef<HTMLDivElement>(null);
  const rows = useRef<HTMLDivElement>(null);
  const lastHeight = useRef(0);

  // A full window: the new row pushes the others up through the fade rather
  // than jumping them a row in one frame. After every commit, not only when a
  // row is added: a row also grows where it stands - a web search's sources
  // arrive under its query - and measured only on a new row, that growth went
  // up in one frame and the next row then slid from the old height, twice as
  // far as the list had moved (52px for 26, measured 2026-11-30).
  useLayoutEffect(() => {
    const list = rows.current;
    const box = body.current;
    if (!list || !box || !windowed) {
      lastHeight.current = 0;
      return;
    }
    const height = list.offsetHeight;
    const before = lastHeight.current;
    lastHeight.current = height;
    if (before === 0 || height <= before || reducedMotion()) {
      return;
    }
    const room = box.clientHeight;
    const shift = Math.max(0, height - room) - Math.max(0, before - room);
    if (shift > 0) {
      // Added to a slide still running, not in place of it: calls a few
      // milliseconds apart snapped the rows up by what was left of the last.
      list.animate([{ transform: `translateY(${shift}px)` }, { transform: 'none' }], {
        duration: 240,
        easing: EASE,
        composite: 'add',
      });
    }
  });

  // The work is done: the rows fold up under the line. Held at 0 until the
  // commit that drops them, so no frame shows them back at full height.
  useLayoutEffect(() => {
    const box = body.current;
    if (!folding || !box) {
      return;
    }
    if (reducedMotion()) {
      setFolding(false);
      return;
    }
    const animation = box.animate(
      [
        { height: `${box.offsetHeight}px`, opacity: 1 },
        { height: '0px', opacity: 0 },
      ],
      { duration: 280, easing: EASE, fill: 'forwards' }
    );
    animation.onfinish = () => setFolding(false);
    return () => animation.cancel();
  }, [folding]);

  const toggle = () => {
    const next = !open;
    if (next) {
      openWork.add(node.id);
    } else {
      openWork.delete(node.id);
    }
    setUnfolding(next && !showsRows);
    setFolding(false);
    setOpen(next);
  };

  // A row opened inside the live window grows the list upward in a box that
  // is clipped and cannot scroll, so its own line left through the top. The
  // click opens the whole window as well, where the row has room.
  // A button inside a row's line - Stop, Open, Discard - is its own action
  // and opens nothing: this listens in the capture phase, ahead of their
  // stopPropagation.
  const openFromRow = (event: MouseEvent) => {
    const hit = event.target instanceof Element ? event.target.closest('button, a, input, summary') : null;
    if (windowed && !open && hit?.tagName === 'SUMMARY') {
      toggle();
    }
  };

  const long = useLongRunning(node.items);
  const state = `${node.live ? ' is-live' : ''}${open ? ' is-open' : ''}${clipped ? ' is-clipped' : ''}`;
  return (
    <div className={`work${state}`} data-work={node.id} style={{ '--work-rows': WORK_ROWS } as CSSProperties}>
      <button type="button" className="work-head" aria-expanded={open} onClick={toggle}>
        <span className="caret" aria-hidden="true" />
        <span className="work-summary">{workSummary(node.items, long)}</span>
      </button>
      {showsRows && (
        <div className={unfolding ? 'work-body is-unfolding' : 'work-body'} ref={body}>
          <div className="work-rows" ref={rows} onClickCapture={openFromRow}>
            {shown.map((item) => (
              <div
                key={item.id}
                className={item.kind === 'text' || seen.current?.has(item.id) ? 'work-row' : 'work-row is-arriving'}
              >
                {row(item, open)}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
