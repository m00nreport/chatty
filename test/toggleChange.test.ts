import { describe, expect, it } from 'vitest';
import { toggleChange } from '../webview-ui/src/toggleChange';
import { SessionManager } from '../src/sessionManager';
import { restoreToggles } from '../src/sessionManager/settingsStore';

const settings = () => new SessionManager().getSettings();

describe('Tool call chain and Compact work', () => {
  it('turning Tool call chain on turns Compact work off', () => {
    const now = { ...settings(), expandTools: false, workWindow: true };
    expect(toggleChange(now, 'expandTools')).toEqual({ expandTools: true, workWindow: false });
  });

  it('turning Compact work on turns Tool call chain off', () => {
    const now = { ...settings(), expandTools: true, workWindow: false };
    expect(toggleChange(now, 'workWindow')).toEqual({ workWindow: true, expandTools: false });
  });

  it('turning either off leaves the other alone', () => {
    const now = { ...settings(), expandTools: true, workWindow: false };
    expect(toggleChange(now, 'expandTools')).toEqual({ expandTools: false });
  });

  it('a setting stored with both on comes back with Tool call chain only', () => {
    // Stored before the two excluded each other: the menu would draw both on
    // while Compact work did nothing.
    const restored = settings();
    restoreToggles(restored, { expandTools: true, workWindow: true });
    expect([restored.expandTools, restored.workWindow]).toEqual([true, false]);
  });

  it('touches nothing else for any other switch', () => {
    const now = { ...settings(), showCost: true };
    expect(toggleChange(now, 'showCost')).toEqual({ showCost: false });
  });
});
