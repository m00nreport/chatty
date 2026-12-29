import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { serverSwitches } from './serverSwitches';

vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  createSdkMcpServer: (options: unknown) => ({ type: 'sdk', ...(options as object) }),
  tool: (name: string) => ({ name }),
  query: () => undefined,
}));

import { buildOptions } from '../src/sessionManager/sessionOptions';
import { defaultSettings } from '../src/sessionManager/settingsStore';
import { cliEnv, setTelemetryEnabled } from '../src/telemetryEnv';

/**
 * VS Code's telemetry switch reaches every Claude Code process this extension
 * starts. One module holds it, because the first version threaded it through
 * three of the five spawn sites and missed `claude rc` and `claude auth status`.
 */
function sessionOptions() {
  return buildOptions({
    cwd: '/tmp/project',
    settings: { ...defaultSettings(), ...serverSwitches(false) },
    resumeId: undefined,
    extensionPath: '/tmp/extension',
    configuredExecutable: undefined,
    canUseTool: async () => ({ behavior: 'allow', updatedInput: {} }) as never,
    planItems: () => [],
  });
}

// The suite run from a Claude Code session with an experiment on inherits
// its variable, and a session switched off strips it from the environment
// (`withoutStrayExperiments`), which would write an `env` this file expects
// to be absent. The runner's environment is not what these tests are about.
beforeEach(() => {
  vi.stubEnv('CLAUDE_CODE_EXPERIMENTAL_CODE_MODE', undefined);
  vi.stubEnv('CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS', undefined);
});
afterEach(() => {
  setTelemetryEnabled(true);
  vi.unstubAllEnvs();
});

describe('cliEnv', () => {
  it('inherits, by saying nothing, while telemetry is on', () => {
    // `Options.env` replaces the environment rather than merging into it, so
    // the key has to be absent for the inherited one to stay as it was.
    expect(cliEnv()).toBeUndefined();
  });

  it('turns telemetry off and keeps everything else when VS Code has it off', () => {
    setTelemetryEnabled(false);
    const env = cliEnv();
    expect(env?.DISABLE_TELEMETRY).toBe('1');
    // PATH is how the CLI finds git.
    expect(env?.PATH).toBe(process.env.PATH);
  });

  it('follows VS Code when the setting changes back', () => {
    setTelemetryEnabled(false);
    setTelemetryEnabled(true);
    expect(cliEnv()).toBeUndefined();
  });
});

describe('the processes that read it', () => {
  it('a session leaves its environment alone while telemetry is on, and switches it off when not', () => {
    expect(sessionOptions().env).toBeUndefined();
    setTelemetryEnabled(false);
    expect(sessionOptions().env?.DISABLE_TELEMETRY).toBe('1');
  });
});
