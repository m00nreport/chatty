import { describe, it, expect } from 'vitest';
import {
  PERMISSION_OPTIONS,
  permissionChange,
  permissionValue,
} from '../src/permissionChoice';
import { PERMISSION_MODES } from '../src/types';

/**
 * The picker that now answers for both `planFirst` and `permissionMode`.
 *
 * They were one question stored in two fields and reported in three places -
 * a switch in Settings, a pill in the composer row, and this picker showing
 * the mode plan mode was overriding. The bug that made it worth merging: under
 * plan mode the picker read "Allow everything" while nothing was allowed
 * without a plan first, and choosing a different mode there changed the value
 * behind the override and nothing on screen.
 */
describe('the permission picker over two settings', () => {
  it('offers plan mode as the hardest rung, above read only', () => {
    expect(PERMISSION_OPTIONS[0]).toBe('plan');
    // The other three keep their order and none is lost.
    expect(PERMISSION_OPTIONS.slice(1)).toEqual([...PERMISSION_MODES]);
  });

  it('reads plan mode whenever the switch is on, whatever is underneath', () => {
    for (const mode of PERMISSION_MODES) {
      expect(permissionValue({ planFirst: true, permissionMode: mode })).toBe('plan');
    }
  });

  it('reads the mode itself when plan mode is off', () => {
    for (const mode of PERMISSION_MODES) {
      expect(permissionValue({ planFirst: false, permissionMode: mode })).toBe(mode);
    }
  });

  it('turns plan mode on without disturbing what it overrides', () => {
    // The mode underneath is what the session goes back to once a plan is
    // agreed, so picking plan mode must not overwrite it.
    expect(permissionChange('plan')).toEqual({ planFirst: true });
    expect(permissionChange('plan')).not.toHaveProperty('permissionMode');
  });

  it('turns plan mode off when any other rung is picked', () => {
    // The half a plain `permissionMode` write used to miss.
    for (const mode of PERMISSION_MODES) {
      expect(permissionChange(mode)).toEqual({ planFirst: false, permissionMode: mode });
    }
  });

  /**
   * The property that matters more than any single case: whatever is picked is
   * what the picker then reads back. Without it the control can be set to a
   * value it will not show, which is exactly the state the pill was papering
   * over.
   */
  it('shows back whatever was just chosen, from any starting point', () => {
    for (const startPlan of [false, true]) {
      for (const startMode of PERMISSION_MODES) {
        for (const picked of PERMISSION_OPTIONS) {
          const next = { planFirst: startPlan, permissionMode: startMode, ...permissionChange(picked) };
          expect(permissionValue(next), `${startPlan}/${startMode} -> ${picked}`).toBe(picked);
        }
      }
    }
  });
});
