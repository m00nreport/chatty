/**
 * A settings menu that opens UPWARD, and the state the rest of this directory
 * is handed.
 *
 * The parts that can be reasoned about on their own sit beside this file -
 * `entries` for which rows are showing and what each does, `usePickKeys` for
 * the keyboard, `PickOptionRow` for a row, `usePickPlacement` for where the
 * popup lands, `types` for what a caller passes. What is left here is the
 * state they all move through.
 *
 * Since 2026-11-28 a row's list opens IN PLACE of the menu, with a way back,
 * rather than beside it. Beside it, the Appearance list was taller than the
 * menu it came out of and covered the conversation to one side; in a narrow
 * tab there was no beside at all and it covered the menu anyway. One box that
 * changes what it shows is the same on every width.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { reducedMotion } from '../../reducedMotion';
import type { ReactNode } from 'react';
import { Chevron } from '../Chevron';
import { PickOptionRow } from './PickOptionRow';
import { blocksOf, footLine, footLines, submenuOf, visibleEntries } from './entries';
import type { Entry } from './entries';
import { usePickKeys } from './usePickKeys';
import { usePickPlacement } from './usePickPlacement';
import type { PickOption } from './types';

export type { PickLevel, PickLevels, PickOption, PickSubmenu } from './types';

/** Which way the rows slid in, so the new list arrives from the right side. */
type Motion = 'deeper' | 'back';

/**
 * A settings menu that opens UPWARD. The panel sits at the bottom of the
 * window, so a native select's list is rendered below the trigger and falls off
 * the bottom of the editor entirely. Owning the popup is what lets it open the
 * other way - at the cost of implementing the keyboard behaviour a native
 * select gives for free, which is what `usePickKeys` is for.
 */
export function Pick({
  value,
  options,
  onChange,
  title,
  selected,
  label,
  badge,
  tooltip,
  tone,
  onOpen,
  trigger,
  className,
}: {
  value: string;
  options: readonly PickOption[];
  onChange: (value: string) => void;
  title: string;
  /**
   * Switches rather than a choice. Given, every option is independently on or
   * off, the menu stays open across clicks - flicking three switches should not
   * mean opening the same menu three times - and `value` is unused.
   */
  selected?: readonly string[];
  /** What the trigger reads when no single option is the answer. */
  label?: string;
  /** Drawn after the trigger's label - the effort meter, on Settings. */
  badge?: ReactNode;
  /** The trigger's tooltip, when it should say more than the menu's title. */
  tooltip?: string;
  /** The trigger's colour when no single option is the answer - as `label`. */
  tone?: string;
  /** Called each time the menu opens - Settings asks the host for fresh figures. */
  onOpen?: () => void;
  /**
   * What opens the menu, in place of the button this draws itself: the
   * microphone, whose click already means something and whose menu is on the
   * right button.
   */
  trigger?: (menu: { open: boolean; toggle: () => void }) => ReactNode;
  /** Beside `pick`, for a menu that stands somewhere of its own. */
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  /** The value of the row whose list is showing in place of the menu, if any. */
  const [openSub, setOpenSub] = useState<string | undefined>(undefined);
  /** What the footer says while the pointer is on one rung of a track. */
  const [note, setNote] = useState<string | undefined>(undefined);
  const [motion, setMotion] = useState<Motion | undefined>(undefined);
  /** What is typed in the open list's search box. */
  const [query, setQuery] = useState('');
  const rootRef = useRef<HTMLSpanElement>(null);
  /** The menu is being closed from the keyboard, so focus has to go somewhere. */
  const byKeyboard = useRef(false);
  const popupRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  /** The popup's height just before its list changed, to grow or shrink from. */
  const fromHeight = useRef<number | undefined>(undefined);

  const current = options.find((option) => option.value === value);
  const triggerTone = tone ?? current?.tone;
  const sub = submenuOf(options, openSub);
  const entries = visibleEntries({ options, value, selected, openSub, query });

  /**
   * Open on the current value, so the first arrow key moves from where you are.
   *
   * ON THE OPENING ONLY, which is what `open` alone in the dependencies buys.
   * `options` is rebuilt inline by the caller on every render, so with it in
   * here a streamed message re-ran this while the menu was open, threw away the
   * row under the pointer and pulled focus back. Reported while hovering a row
   * mid-turn.
   */
  useLayoutEffect(() => {
    if (open) {
      onOpen?.();
      const index = options.findIndex((option) => option.value === value);
      setActive(index < 0 ? 0 : index);
      popupRef.current?.focus();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Back to the button that opened it. The popup held focus and is gone, so
  // without this the next key went to nothing at all: Escape in Settings left
  // focus on the page. Only for the keyboard - a click has its own target.
  useLayoutEffect(() => {
    if (!open && byKeyboard.current) {
      byKeyboard.current = false;
      rootRef.current?.querySelector<HTMLElement>('button')?.focus();
    }
  }, [open]);

  // A closed menu starts over: no list open, from the top level.
  useEffect(() => {
    if (!open) {
      setOpenSub(undefined);
      setNote(undefined);
      setMotion(undefined);
      setQuery('');
    }
  }, [open]);

  /**
   * After a list opens or closes: take focus, and grow or shrink from the
   * height it had to the height it has, rather than jumping. The menu is
   * anchored by its bottom edge, so it grows upward and nothing under the
   * pointer moves.
   */
  useLayoutEffect(() => {
    const popup = popupRef.current;
    if (!open || !popup) {
      return;
    }
    (searchRef.current ?? popup).focus();
    const from = fromHeight.current;
    fromHeight.current = undefined;
    const to = popup.offsetHeight;
    if (from === undefined || from === to || reducedMotion()) {
      return;
    }
    // While the box is still the old height the new rows already have
    // their full one, and `.pick-body` would draw a scrollbar for the length
    // of the animation - reported 2026-11-28 on every list taller than the
    // menu. `is-resizing` holds the scroll off until the box has caught up,
    // but only for a list that fits once settled: one that will scroll anyway
    // keeps its scrollbar throughout, or the rows would narrow at the end.
    const body = popup.querySelector<HTMLElement>('.pick-body');
    if (!body || body.scrollHeight <= body.clientHeight) {
      popup.classList.add('is-resizing');
    }
    popup.style.height = `${from}px`;
    popup.getBoundingClientRect();
    popup.style.transition = 'height var(--motion) var(--ease)';
    popup.style.height = `${to}px`;
    const settle = () => {
      popup.style.height = '';
      popup.style.transition = '';
      popup.classList.remove('is-resizing');
    };
    const timer = window.setTimeout(settle, 200);
    return () => {
      window.clearTimeout(timer);
      settle();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openSub]);

  // The keyboard can walk a long list past the edge of the room it has.
  useLayoutEffect(() => {
    popupRef.current?.querySelector('.pick-body .active')?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  usePickPlacement({ open, popupRef });

  useEffect(() => {
    if (!open) {
      return;
    }
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [open]);

  /**
   * Show a row's list, or the menu again when `next` is undefined.
   *
   * The highlight lands where the eye already is: on the list's current
   * answer going in, on the row that was opened coming back.
   */
  const show = (next: string | undefined) => {
    const popup = popupRef.current;
    fromHeight.current = popup?.offsetHeight;
    // A search pinned the height, and only an animation would have let it go.
    if (popup) {
      popup.style.height = '';
    }
    const list = visibleEntries({ options, value, selected, openSub: next });
    const index =
      next === undefined
        ? list.findIndex((row) => row.option.value === openSub)
        : list.findIndex((row) => row.kind === 'choice' && row.chosen);
    setActive(index < 0 ? 0 : index);
    setMotion(next === undefined ? 'back' : 'deeper');
    setOpenSub(next);
    setNote(undefined);
    setQuery('');
  };

  /**
   * Narrow the open list. The menu stands on its bottom edge, so one that got
   * shorter as the rows went would carry the box being typed in down with it:
   * it keeps the height it had when the typing began.
   */
  const search = (typed: string) => {
    const popup = popupRef.current;
    if (popup && !popup.style.height) {
      popup.style.height = `${popup.offsetHeight}px`;
    }
    setQuery(typed);
    setActive(0);
  };

  /**
   * Take a row. A choice answers its list and closes the whole menu; a switch
   * answers it and stays, because each click is one of several and closing
   * after the first is the menu losing the thread.
   */
  const choose = (row: Entry) => {
    if (row.kind === 'levels' || row.option.disabled) {
      return;
    }
    if (row.kind === 'opens') {
      show(row.option.value);
      return;
    }
    const list = submenuOf(options, row.owner);
    (list ? list.onChange : onChange)(row.option.value);
    if (row.kind === 'choice') {
      setOpen(false);
    }
  };

  const onKeyDown = usePickKeys({
    entries,
    active,
    setActive,
    choose: (row) => {
      byKeyboard.current = row.kind === 'choice';
      choose(row);
    },
    inList: sub !== undefined,
    back: () => show(undefined),
    close: () => {
      byKeyboard.current = true;
      setOpen(false);
    },
  });

  // Only a list with something other than choices has a footer: a choice
  // says its line in place, and a menu of choices has nothing to put there.
  const footed = entries.some((row) => row.kind !== 'choice');
  const footer = footLine({ entries, active, note });
  // Every line the footer can say, stacked in one cell with only the current
  // one showing, so it is as tall as the longest from the start and pointing
  // at something never resizes the menu (see `footLines`, which a unit test
  // holds to every line `footLine` can give).
  const lines = footLines(entries);

  const rowAt = (at: number) => {
    const row = entries[at];
    return (
      <PickOptionRow
        key={`${row.owner ?? ''}/${row.option.value}`}
        row={row}
        active={at === active}
        onActivate={() => {
          setActive(at);
          setNote(undefined);
        }}
        onChoose={() => choose(row)}
        onNote={setNote}
      />
    );
  };

  const toggle = () => setOpen((previous) => !previous);

  return (
    <span className={className ? `pick ${className}` : 'pick'} ref={rootRef}>
      {/* The selected option's tone rides on the trigger too, so a mode with a
          colour of its own still has it with the menu shut. A menu of switches
          has no current option, so it passes `tone` itself - Settings, for
          Ultracode. */}
      {trigger ? (
        trigger({ open, toggle })
      ) : (
        <button
          type="button"
          className={triggerTone ? `pick-trigger pick-tone-${triggerTone}` : 'pick-trigger'}
          data-tooltip={tooltip ?? title}
          // Which menu this opens, whatever the trigger currently reads: the
          // Settings one names a model now, so `scripts/shots.mjs` finds it here.
          data-menu={title}
          aria-haspopup="listbox"
          aria-expanded={open}
          onClick={toggle}
        >
          <span className="pick-label">{label ?? current?.label ?? value}</span>
          {badge}
          <span className="caret pick-caret" aria-hidden="true" />
        </button>
      )}

      {open && (
        <div
          className="pick-popup"
          // Rows touch, so a warm hint would pop on every row the pointer
          // crosses. Each waits its own rest here (tooltipTiming.ts).
          data-tooltip-cold=""
          role="listbox"
          aria-label={sub?.title ?? title}
          tabIndex={-1}
          ref={popupRef}
          onKeyDown={onKeyDown}
        >
          <div className="pick-head">
            {sub ? (
              <div className="pick-popup-title">
                <button
                  type="button"
                  className="pick-back"
                  onClick={() => show(undefined)}
                  aria-label={`Back to ${title}`}
                  data-tooltip={`Back to ${title}`}
                >
                  <Chevron back />
                </button>
                {sub.title}
              </div>
            ) : (
              <div className="pick-popup-title">{title}</div>
            )}
            {sub?.search && (
              <input
                ref={searchRef}
                className="pick-search"
                type="text"
                spellCheck={false}
                placeholder={sub.search}
                aria-label={sub.search}
                value={query}
                onChange={(event) => search(event.target.value)}
              />
            )}
          </div>
          {/* Keyed by the list, so a list that opens or closes is a new box and
              slides in. */}
          <div
            key={sub ? `list:${openSub}` : 'menu'}
            className={`pick-body${motion ? ` pick-slide-${motion}` : ''}`}
          >
            {blocksOf(entries).map((block, index) =>
              block.kind === 'group' ? (
                <div key={`group:${index}`} className="pick-group">
                  {block.title}
                </div>
              ) : block.kind === 'chips' ? (
                <div key={`chips:${index}`} className="pick-chips">
                  {block.at.map(rowAt)}
                </div>
              ) : (
                rowAt(block.at)
              )
            )}
            {entries.length === 0 && <div className="pick-nothing">Nothing found</div>}
          </div>
          {footed && (
            <div className="pick-foot">
              {lines.map((line) => (
                <span key={line} className={line === footer ? 'pick-foot-line is-shown' : 'pick-foot-line'}>
                  {line}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </span>
  );
}
