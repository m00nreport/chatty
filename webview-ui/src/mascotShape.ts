import type { LiveMood } from './session/types';

/**
 * The mascot's drawing, apart from the component so a test can hold it
 * against `media/icon.svg` without rendering anything.
 *
 * The body is the icon's grid, run by run, exactly as `scripts/make-icon.mjs`
 * writes it - `test/mascot.test.ts` fails the moment the two differ. In the
 * icon's 16-cell space; the component crops the empty rows around it.
 */
export const MASCOT_BODY =
  'M3 2h10v1H3zM2 3h12v1H2zM2 4h12v1H2zM2 5h12v1H2zM1 6h14v1H1zM1 7h14v1H1zM2 8h12v1H2zM2 9h12v1H2zM3 10h10v1H3zM4 11h3v1H4zM4 12h2v1H4z';

type EyeShape ='caret' | 'square' | 'flat' | 'squint';

/**
 * Pairs of eyes, left then right, cut out of the body. `caret` is the icon's
 * own and the only pair it ships; the rest exist for faces the icon never
 * pulls. Every one fits inside the body with a cell to spare, because the eyes
 * move by a whole cell and must not cut through its edge.
 */
export const MASCOT_EYES: Record<EyeShape, readonly [string, string]> = {
  caret: ['M3.1 8L5 4.3L6.9 8L5.8 8L5 6.2L4.2 8z', 'M9.1 8L11 4.3L12.9 8L11.8 8L11 6.2L10.2 8z'],
  square: ['M4 5h2v3H4z', 'M10 5h2v3h-2z'],
  flat: ['M3.5 6.4h3v1.2h-3z', 'M9.5 6.4h3v1.2h-3z'],
  squint: [
    'M3.4 4.6L6.6 6.3L3.4 8L3.4 6.9L5.2 6.3L3.4 5.7z',
    'M12.6 4.6L9.4 6.3L12.6 8L12.6 6.9L10.8 6.3L12.6 5.7z',
  ],
};

/** Every face the mascot pulls: the live strip's moods, and a tab reopening. */
export type MascotFace = LiveMood | 'reopening';

/** Which eyes each face wears. How they MOVE is `main.css`'s, per face. */
export const FACE_EYES: Record<MascotFace, EyeShape> = {
  thinking: 'caret',
  writing: 'square',
  tool: 'square',
  subagent: 'caret',
  asking: 'square',
  stopping: 'flat',
  waiting: 'flat',
  idle: 'square',
  compacting: 'squint',
  reopening: 'caret',
};
