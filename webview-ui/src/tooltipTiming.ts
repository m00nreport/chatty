/**
 * Whether a hint opens at once or after the usual rest.
 *
 * At once for keyboard focus, and while the panel is "warm" - just after
 * another hint closed - so a row of icons reads as one question rather than
 * a wait per icon. But never warm inside a `data-tooltip-cold` container:
 * in a menu the rows touch, the pointer crosses one in a few milliseconds,
 * and every row's hint popped up the moment the pointer passed over it
 * (reported 2026-11-28 on the Settings menu). There each row waits.
 */
export function opensAtOnce(input: { focus: boolean; warm: boolean; cold: boolean }): boolean {
  return input.focus || (input.warm && !input.cold);
}
