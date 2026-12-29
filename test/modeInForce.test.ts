import { describe, it, expect } from 'vitest';
import { answerReportedMode } from '../src/sessionManager/modeInForce';

/**
 * The permission mode the CLI says it is in, while the phone can change it.
 *
 * Under Remote Control the phone switches modes in the CLI directly, so the
 * panel learns of it only from the mode an `init` or `status` frame reports.
 * It follows what the phone chose, except "Allow everything", which can only be
 * turned on at the machine itself.
 */
const panel = (permissionMode: 'acceptEdits' | 'dontAsk' | 'bypassPermissions', planFirst = false) => ({
  permissionMode,
  planFirst,
});

describe('answerReportedMode', () => {
  it('has nothing to say when the CLI is where the panel thinks', () => {
    expect(answerReportedMode(panel('acceptEdits'), 'acceptEdits')).toBeUndefined();
    expect(answerReportedMode(panel('acceptEdits', true), 'plan')).toBeUndefined();
  });

  it('follows a mode chosen on the phone', () => {
    expect(answerReportedMode(panel('acceptEdits'), 'dontAsk')).toEqual({
      follow: { permissionMode: 'dontAsk', planFirst: false },
    });
  });

  it('follows the phone into plan mode, keeping the mode to come back to', () => {
    expect(answerReportedMode(panel('acceptEdits'), 'plan')).toEqual({
      follow: { permissionMode: 'acceptEdits', planFirst: true },
    });
  });

  it('takes plan-first off when the plan was approved on the phone', () => {
    expect(answerReportedMode(panel('acceptEdits', true), 'acceptEdits')).toEqual({
      follow: { permissionMode: 'acceptEdits', planFirst: false },
    });
  });

  // The CLI's own modes the panel has no choice for: the plan was still left.
  it('leaves plan-first even for a mode the panel cannot show', () => {
    expect(answerReportedMode(panel('acceptEdits', true), 'default')).toEqual({
      follow: { permissionMode: 'acceptEdits', planFirst: false },
    });
    expect(answerReportedMode(panel('acceptEdits'), 'default')).toBeUndefined();
  });

  it('refuses bypass turned on anywhere but here', () => {
    expect(answerReportedMode(panel('acceptEdits'), 'bypassPermissions')).toEqual({ refuse: true });
    expect(answerReportedMode(panel('acceptEdits', true), 'bypassPermissions')).toEqual({ refuse: true });
  });

  it('ignores a frame that reports no mode', () => {
    expect(answerReportedMode(panel('acceptEdits'), undefined)).toBeUndefined();
    expect(answerReportedMode(panel('acceptEdits'), 42)).toBeUndefined();
  });
});
