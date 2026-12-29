import { describe, it, expect, vi } from 'vitest';

vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  createSdkMcpServer: (options: unknown) => ({ type: 'sdk', ...(options as object) }),
  tool: (name: string) => ({ name }),
}));

import {
  buildOptions,
  experimentEnv,
  withoutStrayExperiments,
} from '../src/sessionManager/sessionOptions';
import { defaultSettings } from '../src/sessionManager/settingsStore';
import { setTelemetryEnabled } from '../src/telemetryEnv';
import type { SessionSettings } from '../src/types';
import { buildSessionView, openingWarnings } from '../webview-ui/src/session/reducer';
import { agentLabel, sendRefused, sentText } from '../webview-ui/src/session/reducer/teams';
import type { RawMessage } from '../webview-ui/src/session/types';

/**
 * The two Claude Code experiments the Settings menu can switch on - Code Mode
 * and agent teams - and what the panel draws of them.
 *
 * Shapes from `scripts/probe-code-mode.ts` and `scripts/probe-agent-teams.ts`,
 * run against Claude Code 2.1.330 on 2026-11-20.
 */

const terminals = {
  reports: () => [],
  outputOf: () => undefined,
  run: async () => ({ kind: 'refused', reason: 'switched-off' }) as const,
};

function optionsFor(settings: Partial<SessionSettings>) {
  return buildOptions({
    cwd: '/tmp/project',
    settings: { ...defaultSettings(), ...settings },
    resumeId: undefined,
    extensionPath: '/tmp/extension',
    configuredExecutable: undefined,
    canUseTool: async () => ({ behavior: 'allow', updatedInput: {} }) as never,
    planItems: () => [],
    terminals,
  });
}

describe('the experiment switches', () => {
  it('start off', () => {
    expect(defaultSettings().codeMode).toBe(false);
    expect(defaultSettings().agentTeams).toBe(false);
  });

  it('send nothing while both are off, so a session is what it was before', () => {
    expect(experimentEnv({ codeMode: false, agentTeams: false })).toBeUndefined();
    const options = optionsFor({});
    expect((options.settings as { env?: unknown }).env).toBeUndefined();
  });

  it('ask for each through the settings layer', () => {
    expect(experimentEnv({ codeMode: true, agentTeams: false })).toEqual({
      CLAUDE_CODE_EXPERIMENTAL_CODE_MODE: '1',
    });
    expect(experimentEnv({ codeMode: false, agentTeams: true })).toEqual({
      CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS: '1',
    });
    const options = optionsFor({ codeMode: true, agentTeams: true });
    expect((options.settings as { env?: unknown }).env).toEqual({
      CLAUDE_CODE_EXPERIMENTAL_CODE_MODE: '1',
      CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS: '1',
    });
  });

  it('never put Code Mode in the process environment, where the CLI refuses it', () => {
    // Under an SDK entrypoint the CLI turns Code Mode down unless flag
    // settings asked for it, as its own warning says - the reason the variable
    // travels in `settings.env` above.
    // Unset for the check, because the variable is in this process whenever
    // the suite is run from a Code Mode session - the CLI puts it in the
    // environment of every command it runs - and a copy of it is not ours.
    const inherited = process.env.CLAUDE_CODE_EXPERIMENTAL_CODE_MODE;
    delete process.env.CLAUDE_CODE_EXPERIMENTAL_CODE_MODE;
    // Telemetry off, so `Options.env` is written at all - with telemetry on
    // there is none and the check below would pass on nothing.
    setTelemetryEnabled(false);
    try {
      const options = optionsFor({ codeMode: true, agentTeams: true });
      expect(options.env).toBeDefined();
      expect(options.env?.CLAUDE_CODE_EXPERIMENTAL_CODE_MODE).toBeUndefined();
    } finally {
      setTelemetryEnabled(true);
      if (inherited !== undefined) {
        process.env.CLAUDE_CODE_EXPERIMENTAL_CODE_MODE = inherited;
      }
    }
  });
});

describe('an experiment switched off', () => {
  const TEAMS = 'CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS';

  it('is taken out of an environment that inherited it', () => {
    // VS Code started from a shell that has the variable - a Claude Code
    // session with teams on puts it on every command it runs - and teams reads
    // it from the environment, so leaving the switch off was not enough.
    const inherited = { PATH: '/bin', [TEAMS]: '1' };
    expect(withoutStrayExperiments(undefined, undefined, inherited)).toEqual({ PATH: '/bin' });
    expect(withoutStrayExperiments({ PATH: '/bin', [TEAMS]: '1', X: '1' }, undefined, inherited)).toEqual({
      PATH: '/bin',
      X: '1',
    });
  });

  it('is left alone when it is switched on, or not inherited at all', () => {
    const inherited = { PATH: '/bin', [TEAMS]: '1' };
    expect(withoutStrayExperiments(undefined, { [TEAMS]: '1' }, inherited)).toBeUndefined();
    expect(withoutStrayExperiments(undefined, undefined, { PATH: '/bin' })).toBeUndefined();
  });

  it('reaches the session through buildOptions', () => {
    const before = process.env[TEAMS];
    process.env[TEAMS] = '1';
    try {
      const off = optionsFor({ agentTeams: false });
      expect(off.env).toBeDefined();
      expect(off.env?.[TEAMS]).toBeUndefined();
    } finally {
      if (before === undefined) {
        delete process.env[TEAMS];
      } else {
        process.env[TEAMS] = before;
      }
    }
  });
});

const notification = (key: string, text: string): RawMessage =>
  ({
    type: 'system',
    subtype: 'notification',
    key,
    text,
    priority: 'high',
    color: 'warning',
    uuid: `n-${key}`,
    session_id: 's1',
  }) as unknown as RawMessage;

const REFUSED =
  "Code Mode (experimental) isn't available: for now it only works with Opus 5.5, Sonnet 5.5 and later models. Starting with the ordinary tools.";

describe('Code Mode turned down by the CLI', () => {
  it('is said in the CLI own words, on the opening screen too', () => {
    const view = buildSessionView([notification('code-mode-opt-in', REFUSED)]);
    const warnings = openingWarnings(view);
    expect(warnings).toHaveLength(1);
    expect(warnings[0].text).toBe(REFUSED);
  });

  it('is said once however often the CLI repeats it', () => {
    const view = buildSessionView([
      notification('code-mode-opt-in', REFUSED),
      notification('code-mode-opt-in', REFUSED),
    ]);
    expect(openingWarnings(view)).toHaveLength(1);
  });

  it('leaves every other notification alone', () => {
    // Several of the CLI's other warnings are already drawn their own way -
    // a refused bypass mode is a banner - and a second copy is noise.
    const view = buildSessionView([
      notification('bypass-permissions-disabled-by-settings', 'Bypass is disabled.'),
    ]);
    expect(openingWarnings(view)).toHaveLength(0);
  });
});

const assistant = (blocks: unknown[], parent: string | null = null): RawMessage =>
  ({ type: 'assistant', parent_tool_use_id: parent, message: { content: blocks } }) as unknown as RawMessage;

const result = (id: string, content: string, parent: string | null = null): RawMessage =>
  ({
    type: 'user',
    parent_tool_use_id: parent,
    message: { content: [{ type: 'tool_result', tool_use_id: id, content }] },
  }) as unknown as RawMessage;

describe('an agent team in the transcript', () => {
  it('titles a teammate box with its name, which is what its messages say', () => {
    expect(agentLabel({ name: 'writer', description: 'Writer implements slug.js' }, 'general-purpose')).toBe(
      'writer: Writer implements slug.js'
    );
    expect(agentLabel({ description: 'Count lines' }, 'general-purpose')).toBe('Count lines');
    expect(agentLabel({ name: 'words' }, 'general-purpose')).toBe('words');
    expect(agentLabel({}, 'general-purpose')).toBe('general-purpose');

    const view = buildSessionView([
      assistant([
        {
          type: 'tool_use',
          id: 'toolu_writer',
          name: 'Agent',
          input: { name: 'writer', description: 'Writer implements slug.js', prompt: 'x', run_in_background: true },
        },
      ]),
    ]);
    expect(view.agents[0].label).toBe('writer: Writer implements slug.js');
  });

  it('says what a structured protocol message asked, instead of drawing it empty', () => {
    expect(sentText({ type: 'shutdown_request' })).toBe('Asked to shut down');
    expect(sentText({ type: 'shutdown_request', reason: 'review approved' })).toBe(
      'Asked to shut down: review approved'
    );
    expect(sentText({ type: 'shutdown_response', request_id: 'r', approve: true })).toBe('Agreed to shut down');
    expect(sentText({ type: 'shutdown_response', request_id: 'r', approve: false, reason: 'busy' })).toBe(
      'Declined to shut down: busy'
    );
    expect(sentText({ type: 'plan_approval_response', request_id: 'r', approve: false, feedback: 'add tests' })).toBe(
      'Sent the plan back: add tests'
    );
    expect(sentText('plain words')).toBe('plain words');

    // The exact call the lead made in the probe.
    const view = buildSessionView([
      assistant([
        {
          type: 'tool_use',
          id: 'toolu_stop',
          name: 'SendMessage',
          input: { to: 'writer', message: { type: 'shutdown_request' } },
        },
      ]),
    ]);
    const card = view.main.find((item) => item.kind === 'peer');
    expect(card).toMatchObject({ kind: 'peer', out: true, name: 'writer', text: 'Asked to shut down' });
  });

  it('marks a message the CLI could not deliver as failed', () => {
    const refused =
      '{"success":false,"message":"No agent named \'team-lead\' is reachable.\\nCheck the spelling, or use the agent ID from a background agent\'s spawn result."}';
    expect(sendRefused(refused)).toBe(true);
    expect(sendRefused([{ type: 'text', text: refused }])).toBe(true);
    expect(sendRefused('{"success":true,"message":"Message queued for the main conversation\'s next turn."}')).toBe(
      false
    );
    expect(sendRefused('not json')).toBe(false);

    const view = buildSessionView([
      assistant([{ type: 'tool_use', id: 'toolu_send', name: 'SendMessage', input: { to: 'team-lead', message: 'ok' } }]),
      result('toolu_send', refused),
    ]);
    expect(view.main.find((item) => item.kind === 'peer')).toMatchObject({ status: 'error' });
  });

  it('leaves a delivered message, and any other tool answering success:false, as done', () => {
    const view = buildSessionView([
      assistant([
        { type: 'tool_use', id: 'toolu_send', name: 'SendMessage', input: { to: 'main', message: 'ok' } },
        { type: 'tool_use', id: 'toolu_bash', name: 'Bash', input: { command: 'echo' } },
      ]),
      result('toolu_send', '{"success":true,"message":"Message queued for the main conversation\'s next turn."}'),
      result('toolu_bash', '{"success":false}'),
    ]);
    expect(view.main.find((item) => item.kind === 'peer')).toMatchObject({ status: 'done' });
    const rows = view.main.filter((item) => item.kind === 'tool');
    expect(rows.every((row) => row.kind === 'tool' && row.status === 'done')).toBe(true);
  });
});
