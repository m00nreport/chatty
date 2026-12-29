import { describe, it, expect, vi } from 'vitest';

vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  query: vi.fn(),
  startup: vi.fn(),
  createSdkMcpServer: (options: unknown) => ({ type: 'sdk', ...(options as object) }),
  tool: (name: string) => ({ name }),
}));

import { buildOptions, compactWindowTokens } from '../src/sessionManager/sessionOptions';
import { defaultSettings } from '../src/sessionManager/settingsStore';
import { SessionManager } from '../src/sessionManager';
import { COMPACT_WINDOWS } from '../src/types';
import type { CompactWindow, SessionSettings } from '../src/types';
import { COMPACT_LABELS, compactDetail } from '../webview-ui/src/components/Composer/labels';

/**
 * The Auto-compact row: what each choice sends the CLI at start.
 *
 * `scripts/probe-compact-window.mjs` measured the CLI's side on 2026-11-28:
 * a window in the start settings moves `getContextUsage().rawMaxTokens` and
 * wins over one the user saved; `applyFlagSettings` on a running session
 * does not move it, which is why the choice applies from the next session.
 */

function settingsFor(settings: Partial<SessionSettings>) {
  return buildOptions({
    cwd: '/tmp/project',
    settings: { ...defaultSettings(), ...settings },
    resumeId: undefined,
    extensionPath: '/tmp/extension',
    configuredExecutable: undefined,
    canUseTool: async () => ({ behavior: 'allow', updatedInput: {} }) as never,
    planItems: () => [],
  }).settings as Record<string, unknown>;
}

describe('the compaction window', () => {
  it('starts at Auto, which sends nothing', () => {
    expect(defaultSettings().compactWindow).toBe('auto');
    expect(settingsFor({})).not.toHaveProperty('autoCompactWindow');
  });

  it('sends each fixed window as a token count', () => {
    expect(settingsFor({ compactWindow: '400k' }).autoCompactWindow).toBe(400000);
    // The CLI's own Auto can be well under the model's window (see
    // COMPACT_WINDOWS), so the whole window has to be asked for by number.
    expect(settingsFor({ compactWindow: '1m' }).autoCompactWindow).toBe(1000000);
    expect(COMPACT_WINDOWS.map(compactWindowTokens)).toEqual([
      undefined, 1000000, 600000, 400000, 300000, 200000,
    ]);
  });

  it('never sends one under the CLI\'s 100K floor', () => {
    for (const window of COMPACT_WINDOWS) {
      expect(compactWindowTokens(window) ?? Infinity).toBeGreaterThanOrEqual(100000);
    }
  });

  it('has words for every choice, and a short form for the row', () => {
    for (const window of COMPACT_WINDOWS) {
      expect(COMPACT_LABELS[window].label).toBeTruthy();
    }
    expect(compactDetail('auto')).toBe('Auto');
    expect(compactDetail('400k')).toBe('400K');
    expect(compactDetail('1m')).toBe('1M');
  });

  it('is remembered, and a stored value the list no longer has is ignored', () => {
    const manager = new SessionManager();
    manager.applySettings({ compactWindow: '300k' });
    expect(manager.getSettings().compactWindow).toBe('300k');
    manager.applySettings({ compactWindow: '150k' as CompactWindow });
    expect(manager.getSettings().compactWindow).toBe('300k');
  });
});
