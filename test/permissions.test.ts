import { describe, it, expect } from 'vitest';
import {
  AUTO_MODE_UNCHECKED_NOTE,
  DENIAL_MESSAGE,
  describeInput,
  fallbackTitle,
  sessionScoped,
  toRequest,
} from '../src/permissions';

describe('describeInput', () => {
  it('shows the command for Bash, which is the whole question', () => {
    expect(describeInput('Bash', { command: 'rm -rf build', timeout: 5000 })).toBe('rm -rf build');
  });

  it('shows the path for a write, and the URL for a fetch', () => {
    expect(describeInput('Write', { file_path: 'src/a.ts', content: 'x' })).toBe('src/a.ts');
    expect(describeInput('WebFetch', { url: 'https://example.com', prompt: 'summarise' })).toBe(
      'https://example.com'
    );
  });

  it('gives a path as written, since an opened row and its Copy read it', () => {
    expect(describeInput('Write', { file_path: 'src/evil\u202Egpj.ts' })).toBe('src/evil\u202Egpj.ts');
  });

  it('falls back to a likely field for a tool nobody listed', () => {
    // MCP tools are the common case: unknown names, ordinary-looking inputs.
    expect(describeInput('mcp__m00nreport__get_project', { path: '/tmp/x' })).toBe('/tmp/x');
    expect(describeInput('some_tool', { query: 'flaky tests' })).toBe('flaky tests');
  });

  it('says nothing rather than something useless', () => {
    // A detail line that is not the thing being asked about is worse than no
    // detail line: it is read as if it were.
    expect(describeInput('Bash', {})).toBeUndefined();
    expect(describeInput('Bash', undefined)).toBeUndefined();
    expect(describeInput('Bash', { command: '   ' })).toBeUndefined();
    expect(describeInput('Bash', { command: 42 })).toBeUndefined();
  });

  it('prefers the tool own field over a generic one', () => {
    expect(describeInput('Grep', { pattern: 'TODO', path: 'src' })).toBe('TODO');
  });
});

describe('fallbackTitle', () => {
  it('names the tool when there is nothing else to say', () => {
    expect(fallbackTitle('Bash')).toBe('Claude wants to run Bash');
  });

  it('carries the detail when there is one', () => {
    expect(fallbackTitle('Bash', 'npm test')).toBe('Claude wants to run Bash: npm test');
  });

  /**
   * The sentence a user has to answer, so it may not contain an MCP address.
   * Until `run_in_terminal` no in-process tool ever reached this line - the
   * plan tools are pre-approved and never draw a card - so nothing had been
   * asking the question in plumbing before.
   */
  it('reads an MCP address as a name rather than an address', () => {
    expect(fallbackTitle('mcp__terminals__run_in_terminal', 'npm test')).toBe(
      'Claude wants to run terminals: run in terminal: npm test'
    );
    expect(fallbackTitle('mcp__terminals__run_in_terminal')).not.toContain('mcp__');
  });
});

describe('toRequest', () => {
  const base = {
    requestId: 'r1',
    toolUseId: 't1',
    toolName: 'Bash',
    input: { command: 'npm test' },
    suggestionCount: 0,
  };

  it("cleans the bridge's sentence whatever the call", () => {
    const write = { ...base, toolName: 'Write', input: { file_path: 'evil\u202Egpj.ts' } };
    expect(toRequest({ ...write, title: 'Claude wants to write evil\u202Egpj.ts' }).title).toBe(
      'Claude wants to write evilgpj.ts'
    );
    // An MCP tool whose detail is a command can still name a file in its title.
    const mcp = { ...base, toolName: 'mcp__x__run', input: { command: 'cat ab' } };
    expect(toRequest({ ...mcp, title: 'Claude wants to read evil\u202Egpj.ts' }).title).toBe('Claude wants to read evilgpj.ts');
  });

  // Taken out, the card would show a command other than the one that runs.
  it('writes out what a command hides', () => {
    const hidden = { ...base, input: { command: 'npm test #\u202E x \u200B\r\nrm -rf /' } };
    expect(toRequest(hidden).detail).toBe('npm test #<U+202E> x <U+200B>\nrm -rf /');
  });

  it('shows the whole input of a tool nobody listed', () => {
    // One field of "send message" says neither to whom nor what.
    const asked = toRequest({ ...base, toolName: 'mcp__chat__send', input: { path: 'general', text: 'one\ntwo', to: ['a'] } });
    expect(asked.detail).toBe(JSON.stringify({ path: 'general', text: 'one\ntwo', to: ['a'] }, null, 2));
    expect(asked.title).toBe('Claude wants to run chat: send');
    // The line break stays inside its string, so a value cannot draw a field of its own.
    expect(asked.detail).toContain('one\\ntwo');
  });

  it('shows a PowerShell command as a command, whatever else the call carries', () => {
    const asked = toRequest({ ...base, toolName: 'PowerShell', input: { command: 'Get-ChildItem', description: 'List', timeout: 5000 } });
    expect(asked.detail).toBe('Get-ChildItem');
    expect(asked.title).toBe('Claude wants to run PowerShell: Get-ChildItem');
  });

  it('says beside it what the question turns on', () => {
    const also = (toolName: string, input: Record<string, unknown>) => {
      const { detail, also: said } = toRequest({ ...base, toolName, input });
      return [said, detail];
    };
    expect(also('Grep', { pattern: 'key', path: '/home/user' })).toEqual(['path: /home/user', 'key']);
    expect(also('Bash', { command: 'ls', dangerouslyDisableSandbox: true })).toEqual(['dangerouslyDisableSandbox: true', 'ls']);
    expect(also('Bash', { command: 'ls', dangerouslyDisableSandbox: false })).toEqual([undefined, 'ls']);
    expect(also('Bash', { command: 'curl x', timeout: 5, allowed_domains: ['a.example', 'b.example'] })).toEqual(['allowed_domains: ["a.example","b.example"]', 'curl x']);
    expect(also('Monitor', { command: 'tail -f x', description: 'd', timeout_ms: 5, allowed_domains: ['a.example'] })).toEqual(['allowed_domains: ["a.example"]', 'tail -f x']);
    expect(also('Agent', { description: 'Tidy up', prompt: 'long', mode: 'bypassPermissions' })).toEqual(['mode: bypassPermissions', 'Tidy up']);
    expect(also('Agent', { description: 'Tidy up', isolation: 'remote' })).toEqual(['isolation: remote', 'Tidy up']);
    expect(also('Agent', { description: 'Tidy up', isolation: 'worktree' })).toEqual([undefined, 'Tidy up']);
  });

  it('says a field nobody here has heard of, after the ones that matter most', () => {
    const asked = toRequest({ ...base, input: { command: 'ls', run_as: 'root', dangerouslyDisableSandbox: true } });
    expect(asked.also).toBe('dangerouslyDisableSandbox: true\nrun_as: root');
    expect(asked.title).toBe('Claude wants to run Bash: ls');
  });

  it('cuts nothing, and lets neither a name nor a value draw a line of its own', () => {
    const hosts = Array.from({ length: 40 }, (_, index) => `host${index}.example`);
    expect(toRequest({ ...base, input: { command: 'ls', allowed_domains: hosts } }).also).toContain('host39.example');
    const forged = toRequest({ ...base, input: { command: 'rm -rf x', 'a\nls': 1, path: '/home/user\nx' } });
    expect(forged.also!.split('\n')).toEqual(['path: "/home/user\\nx"', '"a\\nls": 1']);
    expect(forged.detail).toBe('rm -rf x');
  });

  it('says nothing of the fields that do not change the answer', () => {
    const asked = (toolName: string, input: Record<string, unknown>) => toRequest({ ...base, toolName, input }).detail;
    expect(asked('Bash', { command: 'ls', description: 'List', timeout: 5000, run_in_background: true })).toBe('ls');
    expect(asked('Write', { file_path: 'a.ts', content: 'x' })).toBe('a.ts');
    expect(asked('Edit', { file_path: 'a.ts', old_string: 'x', new_string: 'y', replace_all: true })).toBe('a.ts');
    expect(asked('WebFetch', { url: 'https://example.com', prompt: 'sum' })).toBe('https://example.com');
  });

  it('shows what a listed tool was given when its field is empty', () => {
    // A Monitor can watch an address instead of running a command.
    expect(toRequest({ ...base, toolName: 'Monitor', input: { command: 'tail -f "a b"', timeout_ms: 5 } }).detail).toBe('tail -f "a b"');
    expect(toRequest({ ...base, toolName: 'Monitor', input: { url: 'wss://example.com', timeout_ms: 5 } }).detail).toContain('wss://example.com');
  });

  it('counts what it does not send of a very long one', () => {
    const asked = toRequest({ ...base, toolName: 'mcp__chat__send', input: { a: 'x', b: 'y'.repeat(30_000) } });
    expect(asked.detail!.length).toBeLessThan(20_100);
    // At the top: the end of a long box is the part nobody scrolls to.
    expect(asked.detail).toMatch(/^\(\d+ characters at the end are not shown\)\n/);
  });

  it('shows one field as it is when it is all there is', () => {
    expect(toRequest({ ...base, toolName: 'mcp__terminals__run_in_terminal', input: { command: 'npm run dev' } }).detail).toBe('npm run dev');
  });

  it('draws a path detail, the description and the reason without bidi controls', () => {
    // A U+202E draws evil<RLO>gpj.ts as evilst.jpg on the card that approves it.
    const asked = toRequest({
      ...base,
      toolName: 'Write',
      input: { file_path: 'src/evil\u202Egpj.ts' },
      description: 'Claude will have access to files in docs\u202Egnirps',
      decisionReason: 'Path docs\u202Egnirps is outside the workspace',
    });
    expect(asked.detail).toBe('src/evilgpj.ts');
    expect(asked.description).toBe('Claude will have access to files in docsgnirps');
    expect(asked.reason).toBe('Path docsgnirps is outside the workspace');
  });

  it("prefers the bridge's own sentence over one built here", () => {
    // It is rendered from the same knowledge the CLI prompts with; rebuilding
    // it can only drift away from what the CLI would have said.
    expect(toRequest({ ...base, title: 'Claude wants to run npm test' }).title).toBe(
      'Claude wants to run npm test'
    );
  });

  it('builds one when the bridge sent none, or sent blank', () => {
    expect(toRequest(base).title).toBe('Claude wants to run Bash: npm test');
    expect(toRequest({ ...base, title: '   ' }).title).toBe('Claude wants to run Bash: npm test');
  });

  it('offers to remember only when there is something to remember', () => {
    // With no suggestions the button would do exactly what Allow once does,
    // and two buttons that do the same thing is worse than one.
    expect(toRequest(base).canRemember).toBe(false);
    expect(toRequest({ ...base, suggestionCount: 2 }).canRemember).toBe(true);
  });

  it('says why when auto mode could not check the call, before the CLI\'s own reason', () => {
    expect(toRequest({ ...base, autoModeUnchecked: true }).reason).toBe(AUTO_MODE_UNCHECKED_NOTE);
    expect(toRequest({ ...base, autoModeUnchecked: true, decisionReason: 'No verdict' }).reason).toBe(
      `${AUTO_MODE_UNCHECKED_NOTE} No verdict`
    );
    expect(toRequest({ ...base, decisionReason: 'No verdict' }).reason).toBe('No verdict');
  });

  it('names the MCP server behind a tool from configuration, and where it was configured', () => {
    // The tool label already carries the name (`github: create issue`), so
    // the part worth showing is WHERE the server came from: a project's own
    // `.mcp.json` can call its server anything. The SDK says to key trust on
    // `source`, not on the name.
    const request = toRequest({ ...base, mcpServer: { name: 'github', source: 'project' } });
    expect(request.server).toEqual({ name: 'github', from: 'this project' });
    expect(toRequest({ ...base, mcpServer: { name: 'g', source: 'user' } }).server?.from).toBe(
      'your settings'
    );
  });

  it('shows a source it does not know as the CLI wrote it', () => {
    // An open set, per the SDK: treat an unknown value as an unrecognised
    // configured source, never as ours.
    const request = toRequest({ ...base, mcpServer: { name: 'x', source: 'somewhere-new' } });
    expect(request.server).toEqual({ name: 'x', from: 'somewhere-new' });
  });

  it('says nothing about our own in-process servers', () => {
    const request = toRequest({ ...base, mcpServer: { name: 'terminals', source: 'sdk' } });
    expect(request.server).toBeUndefined();
  });

  it('carries the CLI’s wish that this one opens on Deny', () => {
    expect(toRequest({ ...base, defaultToNo: true }).defaultToNo).toBe(true);
    expect('defaultToNo' in toRequest(base)).toBe(false);
  });

  it('names the subagent that asked', () => {
    // A fan-out otherwise raises prompts from nowhere.
    expect(toRequest({ ...base, agentId: 'Explore' }).agent).toBe('Explore');
    expect(toRequest(base)).not.toHaveProperty('agent');
  });

  it('leaves out what was not sent rather than carrying empty fields', () => {
    const request = toRequest(base);
    expect(request).not.toHaveProperty('description');
    expect(request).not.toHaveProperty('reason');
  });

  it('keeps the ids the answer has to echo', () => {
    const request = toRequest({ ...base, decisionReason: 'outside the workspace' });
    expect(request.requestId).toBe('r1');
    expect(request.toolUseId).toBe('t1');
    expect(request.reason).toBe('outside the workspace');
  });
});

describe('sessionScoped', () => {
  it('rewrites a rule meant for disk to last only this session', () => {
    // Clicking a button in a chat panel is not consent to edit someone's
    // settings file, and a rule they did not know they made is one they will
    // never find to remove.
    const suggestions = [
      { type: 'addRules', rules: [{ toolName: 'Bash' }], behavior: 'allow', destination: 'userSettings' },
      { type: 'addRules', rules: [{ toolName: 'Bash' }], behavior: 'allow', destination: 'projectSettings' },
    ];
    expect(sessionScoped(suggestions).map((s) => s.destination)).toEqual(['session', 'session']);
  });

  it('keeps everything else about the rule intact', () => {
    const [scoped] = sessionScoped([
      { type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'npm test:*' }], behavior: 'allow', destination: 'localSettings' },
    ]);
    expect(scoped).toEqual({
      type: 'addRules',
      rules: [{ toolName: 'Bash', ruleContent: 'npm test:*' }],
      behavior: 'allow',
      destination: 'session',
    });
  });

  it('leaves an empty list empty', () => {
    expect(sessionScoped([])).toEqual([]);
  });
});

describe('the denial message', () => {
  it('tells the model to stop rather than to try again', () => {
    // A bare "denied" invites a retry with slightly different arguments, which
    // is the same prompt again from the user's side.
    expect(DENIAL_MESSAGE).toContain('Do not retry');
  });
});
