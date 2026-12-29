import { useId } from 'react';
import { FACE_EYES, MASCOT_BODY, MASCOT_EYES } from '../mascotShape';
import type { MascotFace } from '../mascotShape';

/**
 * The extension icon, alive: the live strip's "still working" mark, where a
 * spinner used to be. Which face is `liveMood`'s; how each face moves is
 * `main.css`'s, keyed on the `is-<face>` class.
 *
 * The eyes are HOLES, cut with a mask rather than painted, so what shows
 * through them is whatever the strip is drawn on in either theme. The mask is
 * addressed by id, and subagents put two mascots on screen at once, so the id
 * comes from `useId` - colons stripped, since it returns `:r1:` and that has
 * to survive inside `url(#...)`.
 *
 * The mask sits inside the bob group's coordinates, so it rides along when the
 * body hops or squashes. It reaches two cells above and below the icon for the
 * same reason.
 */
export function Mascot({ face }: { face: MascotFace }) {
  const mask = `mascot-${useId().replace(/:/g, '')}`;
  const [left, right] = MASCOT_EYES[FACE_EYES[face]];
  return (
    <svg className={`mascot is-${face}`} viewBox="1 1 14 13" aria-hidden="true">
      <mask id={mask} maskUnits="userSpaceOnUse" x="0" y="-2" width="16" height="20">
        <rect x="0" y="-2" width="16" height="20" fill="white" />
        <g className="mascot-eyes">
          <path className="mascot-eye" d={left} fill="black" />
          <path className="mascot-eye" d={right} fill="black" />
        </g>
      </mask>
      <g className="mascot-bob">
        <path d={MASCOT_BODY} fill="currentColor" mask={`url(#${mask})`} />
      </g>
    </svg>
  );
}
