import { ICON_SIZE, ICON_VIEWBOX } from './icons';

/**
 * A chevron, drawn rather than typed.
 *
 * A character renders differently in every font the editor might be set to,
 * and these sit beside numbers and menu labels where a shifting glyph is
 * visible. Shared by the questions pager - where it steps between questions -
 * and the settings menu, where it says a row opens a list of its own.
 */
export function Chevron({ back, size = ICON_SIZE.chevron }: { back?: boolean; size?: number }) {
  return (
    <svg viewBox={ICON_VIEWBOX} width={size} height={size} aria-hidden="true">
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        d={back ? 'M10 3 L5 8 L10 13' : 'M6 3 L11 8 L6 13'}
      />
    </svg>
  );
}
