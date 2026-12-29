import { describe, it, expect } from 'vitest';
import {
  createAskPermission,
  settlePermission,
  type PendingPermissions,
} from '../src/sessionManager/permissionBroker';

describe('an ask the CLI says must not become a standing rule', () => {
  it('allows the one call and writes nothing, even when answered "session"', async () => {
    const pending: PendingPermissions = new Map();
    const emitted: unknown[][] = [];
    const ask = createAskPermission(pending, (...args) => emitted.push(args));
    const answer = ask('Bash', { command: 'rm -rf build' }, {
      signal: new AbortController().signal,
      requestId: 'r1',
      toolUseID: 't1',
      suggestions: [
        { type: 'addRules', rules: [{ toolName: 'Bash' }], behavior: 'allow', destination: 'localSettings' },
      ],
      suppressAlwaysAllowRule: true,
      defaultToNo: true,
    } as unknown as Parameters<typeof ask>[2]);

    settlePermission(pending, 'r1', 'session');

    expect(await answer).toEqual({ behavior: 'allow' });
    const request = emitted.find(([event]) => event === 'permission')?.[1];
    expect(request).toMatchObject({ canRemember: false, defaultToNo: true });
  });

  // SDK 0.3.346: a call auto mode could not check is allowed for that call
  // only, and a rule sent with the allow is dropped.
  it('treats a call auto mode could not check the same way', async () => {
    const pending: PendingPermissions = new Map();
    const emitted: unknown[][] = [];
    const ask = createAskPermission(pending, (...args) => emitted.push(args));
    const answer = ask('Bash', { command: 'curl example.com' }, {
      signal: new AbortController().signal,
      requestId: 'r2',
      toolUseID: 't2',
      suggestions: [
        { type: 'addRules', rules: [{ toolName: 'Bash' }], behavior: 'allow', destination: 'localSettings' },
      ],
      autoModeUnchecked: true,
    } as unknown as Parameters<typeof ask>[2]);

    settlePermission(pending, 'r2', 'session');

    expect(await answer).toEqual({ behavior: 'allow' });
    const request = emitted.find(([event]) => event === 'permission')?.[1] as { canRemember: boolean; reason?: string; defaultToNo?: true };
    expect(request.canRemember).toBe(false);
    expect(request.reason).toMatch(/^Auto mode could not check/);
    // Opens on Deny: it arrives unasked, to someone who may be typing.
    expect(request.defaultToNo).toBe(true);
  });
});
