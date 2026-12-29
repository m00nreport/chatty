/**
 * One row of the menu, whichever list it is in and whatever it does.
 *
 * What it draws on the right says what taking it does: a chevron opens a list,
 * a switch flips, a tick marks the one answer of a list. Until 2026-11-28 a
 * tick meant both "chosen" and "on", and a switch that was off was an empty
 * gap where a tick would go - which read as a row that had not finished
 * drawing.
 */
import { Chevron } from '../Chevron';
import { PickLevels } from './PickLevels';
import { isChip } from './entries';
import type { Entry } from './entries';

export function PickOptionRow({
  row,
  active,
  onActivate,
  onChoose,
  onNote,
}: {
  row: Entry;
  /** True when the keyboard highlight is on this row. */
  active: boolean;
  /** The pointer moved onto this row, which is where the highlight follows it. */
  onActivate: () => void;
  onChoose: () => void;
  onNote: (note: string | undefined) => void;
}) {
  const { option, kind, chosen } = row;
  const common = {
    role: 'option',
    'aria-selected': chosen,
    'aria-disabled': option.disabled || undefined,
    'data-tooltip': option.title,
    onMouseEnter: onActivate,
    // Keeps focus on the menu, so the keyboard carries on from the row
    // that was clicked.
    onMouseDown: (event: React.MouseEvent) => event.preventDefault(),
    onClick: onChoose,
  };

  if (isChip(row)) {
    return (
      <span
        {...common}
        className={`pick-chip${chosen ? ' is-on' : ''}${active ? ' active' : ''}`}
      >
        {option.chip}
      </span>
    );
  }

  return (
    <div
      {...common}
      aria-haspopup={kind === 'opens' ? 'listbox' : undefined}
      className={
        `pick-option pick-kind-${kind}${active ? ' active' : ''}` +
        (option.tone ? ` pick-tone-${option.tone}` : '')
      }
    >
      <span className="pick-option-line">
        {option.icon && (
          <span className="pick-icon" aria-hidden="true">
            {option.icon}
          </span>
        )}
        <span className="pick-option-text">
          <span className="pick-option-label">{option.label}</span>
          {/* Only a choice says it in place: the line is part of choosing
              between rows. Everything else says it in the footer. */}
          {kind === 'choice' && option.description && (
            <span className="pick-option-desc">{option.description}</span>
          )}
        </span>
        {/* What this control is currently set to. It is what lets a
            picker live in a menu and stay readable without opening it. On a
            switch it is a figure the switch spends - Fast mode's money. */}
        {kind !== 'choice' && option.detail && (
          <span className="pick-detail">{option.detail}</span>
        )}
        {kind === 'opens' && (
          <span className="pick-arrow" aria-hidden="true">
            <Chevron />
          </span>
        )}
        {kind === 'switch' && (
          <span className={chosen ? 'pick-switch is-on' : 'pick-switch'} aria-hidden="true" />
        )}
        {/* Always rendered, shown or not: drawn only when chosen it took its
            width with it, and the labels stepped sideways. */}
        {kind === 'choice' && (
          <span className={chosen ? 'pick-check is-on' : 'pick-check'} aria-hidden="true">
            ✓
          </span>
        )}
      </span>
      {kind === 'levels' && option.levels && <PickLevels levels={option.levels} onNote={onNote} />}
    </div>
  );
}
