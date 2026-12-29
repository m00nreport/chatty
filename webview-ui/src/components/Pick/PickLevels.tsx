/**
 * A ladder of levels as a track inside its row: one rung per level, lit up to
 * the current one, and a chip after it for a level that is not a rung.
 *
 * Reasoning effort used to be a row that opened a list of six. Five of them
 * are steps of one thing, which a meter says at a glance and a list does not,
 * and choosing one took two clicks and covered the menu to do it.
 */
import { levelFill, levelNote } from './entries';
import type { PickLevels as Levels } from './types';

export function PickLevels({
  levels,
  onNote,
}: {
  levels: Levels;
  /** What the menu's footer says while the pointer is on a rung or a chip. */
  onNote: (note: string | undefined) => void;
}) {
  const fill = levelFill(levels);
  const rungs = levels.options.filter((level) => !level.tone);
  const toned = levels.options.filter((level) => level.tone);
  return (
    <span className="pick-levels" onMouseLeave={() => onNote(undefined)}>
      <span className="pick-track">
        {rungs.map((level, index) => (
          <span
            key={level.value}
            role="radio"
            aria-checked={level.value === levels.value}
            aria-label={level.label}
            className={
              'pick-rung' +
              (index < fill.lit ? ' is-lit' : '') +
              (fill.tone ? ` pick-tone-${fill.tone}` : '')
            }
            onMouseEnter={() => onNote(levelNote(level))}
            onClick={(event) => {
              event.stopPropagation();
              levels.onChange(level.value);
            }}
          />
        ))}
      </span>
      {toned.map((level) => {
        const on = level.value === levels.value;
        return (
          <span
            key={level.value}
            role="radio"
            aria-checked={on}
            className={`pick-level-chip pick-tone-${level.tone}${on ? ' is-on' : ''}`}
            onMouseEnter={() => onNote(levelNote(level))}
            onClick={(event) => {
              event.stopPropagation();
              // Clicked again, it steps back down to the rung it rides on
              // rather than doing nothing: there is no other way off a chip.
              levels.onChange(on && level.fills ? level.fills : level.value);
            }}
          >
            {level.label}
          </span>
        );
      })}
    </span>
  );
}
