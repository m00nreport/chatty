/**
 * One control over two stored settings.
 *
 * `planFirst` and `permissionMode` were always one question asked twice. The
 * host has said so since the beginning - `effectiveMode` is
 * `planFirst ? 'plan' : permissionMode`, a single value the CLI is actually
 * given - but the panel reported it in three places: a switch in Settings, a
 * pill in the composer row, and a picker beside that pill showing the mode
 * plan mode was currently overriding. So the picker could read "Allow
 * everything" while nothing was allowed without a plan first.
 *
 * They stay two fields in `SessionSettings`, and that is deliberate rather
 * than left over: the mode underneath is what the session returns to when a
 * plan is agreed, and plan mode clears itself at that moment. Collapsing them
 * into one field would lose the thing to go back to.
 *
 * Shared rather than living in the composer, so the mapping is unit-testable
 * without a webview, and so the host reads the same definition if it ever
 * needs it.
 */

import { PERMISSION_MODES, type PermissionChoice } from './types';

/**
 * The picker's options, hardest first.
 *
 * Plan mode at the top because the list is a ladder - plan, read only, ask for
 * commands, allow everything - and it is the rung above "read only": it will
 * not touch anything either, and it goes further by saying what it intends
 * first. The old arrangement could not show that at all, with one rung a
 * switch in a different menu.
 */
export const PERMISSION_OPTIONS: readonly PermissionChoice[] = ['plan', ...PERMISSION_MODES];

/** Which option is selected, given both stored fields. */
export function permissionValue(settings: {
  planFirst: boolean;
  permissionMode: PermissionChoice;
}): PermissionChoice {
  return settings.planFirst ? 'plan' : settings.permissionMode;
}

/**
 * What to store when an option is picked.
 *
 * Picking plan mode leaves `permissionMode` alone - it is what the session
 * goes back to - and picking anything else turns plan mode off, which is the
 * half a plain `permissionMode` write used to miss: choosing "Allow
 * everything" under plan mode changed the value behind the override and
 * nothing observable, so the control looked broken.
 */
export function permissionChange(choice: PermissionChoice): {
  planFirst: boolean;
  permissionMode?: PermissionChoice;
} {
  return choice === 'plan' ? { planFirst: true } : { planFirst: false, permissionMode: choice };
}
