import { describe, it, expect, vi } from 'vitest';
import { serverSwitches } from './serverSwitches';

vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  createSdkMcpServer: (options: unknown) => ({ type: 'sdk', ...(options as object) }),
  tool: (name: string) => ({ name }),
}));

import { buildOptions, PLAN_PROMPT } from '../src/sessionManager/sessionOptions';
import { defaultSettings } from '../src/sessionManager/settingsStore';

/**
 * Every session gets Claude Code's own system prompt, whatever the plan
 * toggle is set to.
 *
 * The bug this pins: `buildOptions` passed `systemPrompt` only when the plan
 * tools were on, because that was the only reason it had to name the option
 * at all - it needed somewhere to hang `append: PLAN_PROMPT`. Omitting the key
 * is not "the preset with nothing appended" though; it is no preset.
 *
 * Measured 2026-08-27 with `node scripts/probe-memory-context.mjs`, reading
 * the CLI's own `getContextUsage()` on three otherwise identical sessions:
 *
 *   planning ON  (preset + append)      System prompt = 3603 tokens
 *   preset alone (nothing appended)     System prompt = 3589 tokens
 *   planning OFF (key absent)           System prompt =  241 tokens
 *
 * So turning off a switch about the plan pin also threw away some 3.4k tokens
 * of the harness prompt - how to use the tools, when to verify, how to report.
 * The two are unrelated in the UI and were welded together here.
 *
 * What did NOT move is worth recording too, because it is what makes the bug
 * quiet: the "Memory files" category read 30752 tokens in all three runs, so
 * both CLAUDE.md files and the memory index loaded eitherway. Nothing looked
 * missing; the session just answered like a plainer model.
 */
function optionsFor(planning: boolean) {
  return buildOptions({
    cwd: '/tmp/project',
    // Every other server off: each appends a prompt of its own, and what is
    // measured here is the plan's.
    settings: { ...defaultSettings(), ...serverSwitches(false), planning },
    resumeId: undefined,
    extensionPath: '/tmp/extension',
    configuredExecutable: undefined,
    canUseTool: async () => ({ behavior: 'allow', updatedInput: {} }) as never,
    planItems: () => [],
  });
}

describe('the system prompt is not the plan toggle', () => {
  it('passes the claude_code preset with the plan prompt appended when planning is on', () => {
    expect(optionsFor(true).systemPrompt).toEqual({
      type: 'preset',
      preset: 'claude_code',
      append: PLAN_PROMPT,
    });
  });

  it('still passes the claude_code preset when planning is off', () => {
    const systemPrompt = optionsFor(false).systemPrompt;
    expect(systemPrompt).toEqual({ type: 'preset', preset: 'claude_code' });
  });

  it('appends nothing about a plan tool the session does not have', () => {
    // The other half of the same rule. Leaving the append in place would tell
    // a model with no `set_plan` to call `set_plan`, which is worse than the
    // silence it replaced: the tool is not merely unused, it is absent.
    const systemPrompt = optionsFor(false).systemPrompt as { append?: string };
    expect(systemPrompt.append).toBeUndefined();
  });

  it('never omits the key, in either position', () => {
    // Stated separately from the two above because it is the actual defect:
    // an absent `systemPrompt` is not the preset, and no assertion about the
    // preset's shape would have caught the key simply not being there.
    for (const planning of [true, false]) {
      expect(optionsFor(planning)).toHaveProperty('systemPrompt');
    }
  });
});
