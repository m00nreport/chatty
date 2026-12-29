/** Just past `--motion` in `main.css`: whatever it moves is there by now. */
export const MOTION_OVER_MS = 220;

/** Whether the reader asked for less motion, for what moves from code rather than CSS. */
export function reducedMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}
