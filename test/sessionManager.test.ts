import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ADVANCE_TOOL } from '../src/planNames';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { serverSwitches } from './serverSwitches';

const queryMock = vi.fn();
const startupMock = vi.fn();

vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  query: (...args: unknown[]) => queryMock(...args),
  startup: (...args: unknown[]) => startupMock(...args),
  // The plan tool is built at module load, so these have to exist even though
  // the tests never let the model call it.
  createSdkMcpServer: (options: unknown) => ({ type: 'sdk', ...(options as object) }),
  tool: (name: string) => ({ name }),
}));

// Real filesystem state on the machine running the suite (an official
// extension install, a stray node_modules) would make the missing-binary
// case impossible to reproduce deterministically, so this is a mock rather
// than pointing SessionManager at an empty directory - `resolveClaudeExecutable`
// itself is covered by test/claudeBinary.test.ts against a real temp dir.
const resolveClaudeExecutableMock = vi.fn<() => string | undefined>();
vi.mock('../src/claudeBinary', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/claudeBinary')>();
  return { ...actual, resolveClaudeExecutable: () => resolveClaudeExecutableMock() };
});

import { NO_AUTO_MESSAGE, SessionManager } from '../src/sessionManager';
import type { SendUuid } from '../src/sessionState';
import { AsyncMessageQueue } from '../src/asyncMessageQueue';
import { MISSING_CLAUDE_MESSAGE } from '../src/claudeBinary';

function makeFakeQuery(messages: unknown[]) {
  return {
    async *[Symbol.asyncIterator]() {
      for (const message of messages) {
        yield message;
      }
    },
    close: vi.fn(),
    interrupt: vi.fn(),
    setModel: vi.fn(),
    // Resolved, because the real one returns Promise<void>. It mattered from
    // the moment the manager started CATCHING a refused mode: a bare vi.fn()
    // answers undefined, and `.catch` on that throws inside the call rather
    // than exercising anything.
    setPermissionMode: vi.fn().mockResolvedValue(undefined),
    applyFlagSettings: vi.fn(),
  };
}

/**
 * A query whose stream never ends, which is what a session with a turn in
 * flight actually looks like.
 *
 * `makeFakeQuery([])` ends the moment it is iterated, and `consume()`'s finally
 * then tears the session down - fine while every assertion ran synchronously,
 * but anything that awaits (an interrupt now waits for the CLI's receipt) finds
 * the session already gone and every answer trivially false.
 */
function makeLiveQuery() {
  const fake = makeFakeQuery([]);
  fake[Symbol.asyncIterator] = async function* () {
    await new Promise(() => {});
  };
  return fake;
}

/**
 * The first message the manager actually pushed into the query's prompt.
 *
 * Read off the queue rather than reconstructed, because the field under test -
 * the `uuid` an interrupt receipt names a message by - is added inside
 * `sendMessage` and appears nowhere else. The fake query never iterates its
 * prompt, so taking one item here competes with nothing.
 */
async function firstSentMessage(): Promise<{ uuid?: string }> {
  const [{ prompt }] = queryMock.mock.calls[0] as [{ prompt: AsyncIterable<{ uuid?: string }> }];
  const { value } = await prompt[Symbol.asyncIterator]().next();
  return value;
}

describe('SessionManager', () => {
  beforeEach(() => {
    queryMock.mockReset();
    resolveClaudeExecutableMock.mockReset();
    resolveClaudeExecutableMock.mockReturnValue('/fake/claude');
  });

  it('starts a session and relays SDK messages as message events, then ended', async () => {
    const fakeMessages = [
      { type: 'system' },
      {
        type: 'assistant',
        message: { content: [{ type: 'text', text: 'hi' }] },
        parent_tool_use_id: null,
      },
      { type: 'result' },
    ];
    queryMock.mockReturnValue(makeFakeQuery(fakeMessages));

    const manager = new SessionManager();
    const received: unknown[] = [];
    manager.on('message', (message) => received.push(message));

    const ended = new Promise<void>((resolve) => manager.on('ended', resolve));
    manager.start('hello', '/tmp/project');
    await ended;

    expect(received).toEqual(fakeMessages);
  });

  it('stops resuming the cleared conversation once /clear has moved the CLI on', async () => {
    // A tab reopened from history resumes A. `/clear` moves the CLI to a new
    // session, so a CLI started again after this one ends must not go back to
    // A under a transcript that shows the conversation after the clear.
    queryMock.mockReturnValue(
      makeFakeQuery([{ type: 'conversation_reset', trigger: 'clear', session_id: 'A' }])
    );
    const manager = new SessionManager();
    manager.setResume('A');
    const ended = new Promise<void>((resolve) => manager.on('ended', resolve));
    manager.start('/clear', '/tmp/project');
    expect(queryMock.mock.calls[0][0].options.resume).toBe('A');
    await ended;

    queryMock.mockReturnValue(makeFakeQuery([]));
    manager.start('and now', '/tmp/project');
    expect(queryMock.mock.calls[1][0].options.resume).toBeUndefined();
  });

  it('reports a clear message instead of calling the SDK when no claude binary was found', () => {
    resolveClaudeExecutableMock.mockReturnValue(undefined);

    const manager = new SessionManager();
    const errors: Error[] = [];
    manager.on('error', (error) => errors.push(error));

    manager.start('hello', '/tmp/project');

    expect(errors).toHaveLength(1);
    expect(errors[0].message).toBe(MISSING_CLAUDE_MESSAGE);
    expect(queryMock).not.toHaveBeenCalled();
    expect(manager.hasActiveSession()).toBe(false);
  });

  it('says the same from the warm-up, before the SDK can fail in its own words', async () => {
    resolveClaudeExecutableMock.mockReturnValue(undefined);
    startupMock.mockReset();

    await expect(new SessionManager().prepare('/tmp/project')).rejects.toThrow(MISSING_CLAUDE_MESSAGE);
    expect(startupMock).not.toHaveBeenCalled();
  });

  it('starts normally once a binary is found, unaffected by the check', () => {
    queryMock.mockReturnValue(makeFakeQuery([]));

    const manager = new SessionManager();
    manager.start('hello', '/tmp/project');

    expect(queryMock).toHaveBeenCalledTimes(1);
    expect(manager.hasActiveSession()).toBe(true);
  });

  it('calls query() with forwardSubagentText and the given cwd', async () => {
    queryMock.mockReturnValue(makeFakeQuery([]));

    const manager = new SessionManager();
    manager.start('hello', '/tmp/project');

    expect(queryMock).toHaveBeenCalledTimes(1);
    const callArgs = queryMock.mock.calls[0][0] as {
      options: { forwardSubagentText: boolean; cwd: string; permissionMode: string };
    };
    expect(callArgs.options.forwardSubagentText).toBe(true);
    // Backups before a file-editing tool writes. Dropped, rewind still answers
    // canRewind: true and restores nothing - it fails as a success.
    expect(
      (callArgs.options as { enableFileCheckpointing?: boolean }).enableFileCheckpointing
    ).toBe(true);
    // Read-only tools are pre-approved; anything that writes, executes or
    // reaches the network must stay out of this list.
    const allowed = (callArgs.options as { settings?: { permissions?: { allow?: string[] } } })
      .settings?.permissions?.allow;
    // Read-only tools plus the panel's own plan tools, which only report back
    // into this window and touch nothing outside it.
    // Scoped to the workspace, not bare. Measured 2026-08-26 with
    // `node scripts/probe-allow-scope.mjs`: a bare `Read` reads ANY file on
    // the machine with no card drawn, in every permission mode including the
    // one the composer labels "Read only" - while `Read(<cwd>/**)` keeps the
    // in-workspace silence and sends a read outside it to canUseTool. That is
    // what turns a remote prompt from "read this repository" into "read this
    // machine and post it back", since the tool_result crosses the bridge.
    expect(allowed).toEqual([
      'Read(/tmp/project/**)',
      'Grep(/tmp/project/**)',
      'Glob(/tmp/project/**)',
      'NotebookRead(/tmp/project/**)',
      'mcp__companion__set_plan',
      'mcp__companion__advance_plan',
      // Not the terminals: this manager has no window behind it, so that
      // server is not registered and its name is not vouched for.
      // Puts a file on the user's own screen; its content goes nowhere.
      'mcp__preview__show_file',
    ]);
    // The plan tools stay bare on purpose: they run in this process, take no
    // path, and scoping a name that has no path argument would match nothing.
    expect(allowed).toContain('mcp__companion__set_plan');
    for (const dangerous of ['Bash', 'Write', 'Edit', 'WebFetch', 'PowerShell']) {
      expect(allowed).not.toContain(dangerous);
    }
    expect(callArgs.options.cwd).toBe('/tmp/project');
    expect(callArgs.options.permissionMode).toBe('auto');
    // The SDK's typings call this flag a requirement of bypassPermissions.
    // `scripts/probe-bypass.mjs` measured 2026-08-24 that a session STARTED in
    // bypass runs either way, and this asserted the flag stayed off on the
    // strength of it - which was half the question. `probe-bypass-switch.mjs`
    // asked the other half 2026-08-26: SWITCHING a running session into bypass
    // is refused without it, which is the banner a fresh install got every
    // time. See the sibling test below.
    expect(callArgs.options).toHaveProperty('allowDangerouslySkipPermissions', true);
  });

  it('closes the last plan step the model left open when the turn succeeds', async () => {
    // The reported bug, end to end: the plan sat at "3 of 4" with the last step
    // marked running, under a reply saying the work was done. The model closes
    // each step with advance_plan as it goes and then does not call it for the
    // last one - there is no next step to start, so it reads as a no-op.
    const items = [
      { title: 'One', status: 'completed' },
      { title: 'Two', status: 'in_progress' },
    ];
    queryMock.mockReturnValue(
      makeFakeQuery([
        {
          type: 'assistant',
          parent_tool_use_id: null,
          message: {
            content: [
              {
                type: 'tool_use',
                id: 'p1',
                name: 'mcp__companion__set_plan',
                input: { items },
              },
            ],
          },
        },
        { type: 'result', subtype: 'success' },
      ])
    );

    const manager = new SessionManager();
    const plans: unknown[] = [];
    manager.on('plan', (next) => plans.push(next));
    const ended = new Promise<void>((resolve) => manager.on('ended', resolve));
    manager.start('go', '/tmp/project');
    await ended;

    expect(plans).toHaveLength(2);
    expect(plans[1]).toEqual([
      { title: 'One', status: 'completed' },
      { title: 'Two', status: 'completed' },
    ]);
  });

  it('leaves a plan alone when the turn did not succeed', async () => {
    // An interrupted turn finished nothing, and marking its step done would be
    // a worse answer than leaving the plan where the model left it.
    queryMock.mockReturnValue(
      makeFakeQuery([
        {
          type: 'assistant',
          parent_tool_use_id: null,
          message: {
            content: [
              {
                type: 'tool_use',
                id: 'p1',
                name: 'mcp__companion__set_plan',
                input: { items: [{ title: 'Only', status: 'in_progress' }] },
              },
            ],
          },
        },
        { type: 'result', subtype: 'error_during_execution' },
      ])
    );

    const manager = new SessionManager();
    const plans: unknown[] = [];
    manager.on('plan', (next) => plans.push(next));
    const ended = new Promise<void>((resolve) => manager.on('ended', resolve));
    manager.start('go', '/tmp/project');
    await ended;

    expect(plans).toHaveLength(1);
  });

  it('carries a restored plan forward, so a resumed session advances it', async () => {
    // The reported bug's other half. `close()` empties the plan and `resume()`
    // calls it, so a resumed session started from nothing: `advance_plan`
    // answered "no plan recorded yet", and the next advance folded over an
    // empty list instead of the three steps the transcript still held.
    queryMock.mockReturnValue(
      makeFakeQuery([
        {
          type: 'assistant',
          parent_tool_use_id: null,
          message: {
            content: [
              { type: 'tool_use', id: 'p1', name: 'mcp__companion__advance_plan', input: {} },
            ],
          },
        },
      ])
    );

    const manager = new SessionManager();
    // Exactly the order `resume()` uses: the pre-warm is closed, and only then
    // is the transcript's plan handed over.
    manager.close();
    manager.restorePlan([
      { title: 'One', status: 'completed' },
      { title: 'Two', status: 'in_progress' },
      { title: 'Three', status: 'pending' },
    ]);
    const plans: unknown[] = [];
    manager.on('plan', (next) => plans.push(next));
    const ended = new Promise<void>((resolve) => manager.on('ended', resolve));
    manager.start('carry on', '/tmp/project');
    await ended;

    expect(plans).toEqual([
      [
        { title: 'One', status: 'completed' },
        { title: 'Two', status: 'completed' },
        { title: 'Three', status: 'in_progress' },
      ],
    ]);
  });

  it('drops a restored plan when the tab moves to another conversation', async () => {
    // `close()` is what makes a tab leave a session, and the plan it was left
    // on must not follow it into the next one.
    const manager = new SessionManager();
    manager.restorePlan([{ title: 'One', status: 'in_progress' }]);
    manager.close();

    queryMock.mockReturnValue(
      makeFakeQuery([
        {
          type: 'assistant',
          parent_tool_use_id: null,
          message: {
            content: [
              { type: 'tool_use', id: 'p1', name: 'mcp__companion__advance_plan', input: {} },
            ],
          },
        },
      ])
    );
    const plans: unknown[] = [];
    manager.on('plan', (next) => plans.push(next));
    const ended = new Promise<void>((resolve) => manager.on('ended', resolve));
    manager.start('go', '/tmp/project');
    await ended;

    expect(plans).toEqual([[]]);
  });

  it('rebuilds a resumed tab plan from the transcript, not from the stream', () => {
    // `resume()` needs a real VS Code window, so the wiring is read from source
    // - the same guard shape the tab-title and warm-up tests use. The probe
    // (`scripts/probe-plan-resume.mjs`) showed the stream replays nothing on a
    // resumed session, so waiting for it would wait forever.
    const panel = readFileSync(
      path.join(__dirname, '..', 'src', 'sessionPanel', 'index.ts'),
      'utf8'
    );
    const resume = panel.slice(panel.indexOf('  async resume(sessionId: string)'));
    const body = resume.slice(0, resume.indexOf('\n  }'));
    expect(body).toContain('planFromHistory(');
    expect(body).toContain('restorePlan(');
  });

  it('emits an error event when the underlying query throws', async () => {
    queryMock.mockReturnValue({
      async *[Symbol.asyncIterator]() {
        throw new Error('boom');
      },
      close: vi.fn(),
    });

    const manager = new SessionManager();
    const error = new Promise<Error>((resolve) => manager.on('error', resolve));
    manager.start('hello', '/tmp/project');

    expect((await error).message).toBe('boom');
  });

  it('close() calls the underlying Query.close()', () => {
    const fakeQuery = makeFakeQuery([]);
    queryMock.mockReturnValue(fakeQuery);

    const manager = new SessionManager();
    manager.start('hello', '/tmp/project');
    manager.close();

    expect(fakeQuery.close).toHaveBeenCalledTimes(1);
  });

  it('hasActiveSession() reflects start()/close()', () => {
    queryMock.mockReturnValue(makeFakeQuery([]));
    const manager = new SessionManager();

    expect(manager.hasActiveSession()).toBe(false);
    manager.start('hello', '/tmp/project');
    expect(manager.hasActiveSession()).toBe(true);
    manager.close();
    expect(manager.hasActiveSession()).toBe(false);
  });

  it('throws if start() is called twice without close()', () => {
    queryMock.mockReturnValue(makeFakeQuery([]));
    const manager = new SessionManager();

    manager.start('hello', '/tmp/project');
    expect(() => manager.start('again', '/tmp/project')).toThrow(
      'SessionManager already has an active session; call close() first.'
    );
  });

  it('throws if sendMessage() is called before start()', () => {
    const manager = new SessionManager();
    expect(() => manager.sendMessage('hi')).toThrow(
      'No active session; call start() first.'
    );
  });

  it('hasActiveSession() becomes false after the session ends naturally, without close()', async () => {
    queryMock.mockReturnValue(makeFakeQuery([{ type: 'result' }]));
    const manager = new SessionManager();

    const ended = new Promise<void>((resolve) => manager.on('ended', resolve));
    manager.start('hello', '/tmp/project');
    await ended;

    expect(manager.hasActiveSession()).toBe(false);
  });

  it('hasActiveSession() becomes false after the session errors, without close()', async () => {
    queryMock.mockReturnValue({
      async *[Symbol.asyncIterator]() {
        throw new Error('boom');
      },
      close: vi.fn(),
    });
    const manager = new SessionManager();

    const errored = new Promise<void>((resolve) => manager.on('error', () => resolve()));
    manager.start('hello', '/tmp/project');
    await errored;

    expect(manager.hasActiveSession()).toBe(false);
  });

  it('does not clobber a newer session if a stale consume() loop settles after close()+start()', async () => {
    let resolveFirstYield: (() => void) | undefined;
    const firstQuery = {
      async *[Symbol.asyncIterator]() {
        await new Promise<void>((resolve) => {
          resolveFirstYield = resolve;
        });
        yield { type: 'system' };
      },
      close: vi.fn(),
    };
    let resolveSecondWait: (() => void) | undefined;
    const secondQuery = {
      async *[Symbol.asyncIterator]() {
        yield { type: 'result' };
        await new Promise<void>((resolve) => {
          resolveSecondWait = resolve;
        });
      },
      close: vi.fn(),
    };
    queryMock.mockReturnValueOnce(firstQuery).mockReturnValueOnce(secondQuery);

    const manager = new SessionManager();
    manager.start('first', '/tmp/project');
    manager.close();
    manager.start('second', '/tmp/project');

    expect(manager.hasActiveSession()).toBe(true);

    resolveFirstYield?.();
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(manager.hasActiveSession()).toBe(true);

    resolveSecondWait?.();
  });

  // Found by /simplify on 2026-10-13: the ownership check above guarded only
  // the teardown. A replaced CLI's last frames still went out as messages -
  // into the NEW conversation's transcript - and its end still emitted
  // `ended`, which stops the turn indicator of the session now running.
  it('says nothing at all about a CLI it has already replaced', async () => {
    let releaseOld: (() => void) | undefined;
    const oldQuery = {
      async *[Symbol.asyncIterator]() {
        await new Promise<void>((resolve) => (releaseOld = resolve));
        yield { type: 'assistant', message: { content: [{ type: 'text', text: 'from the old CLI' }] }, parent_tool_use_id: null };
      },
      close: vi.fn(),
    };
    queryMock.mockReturnValueOnce(oldQuery).mockReturnValueOnce(makeLiveQuery());
    const manager = new SessionManager();
    const heard: unknown[] = [];
    manager.on('message', (message) => heard.push(message));
    manager.on('ended', () => heard.push('ended'));
    manager.on('error', () => heard.push('error'));
    manager.start('first', '/tmp/project');
    manager.close();
    manager.start('second', '/tmp/project');

    releaseOld?.();
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(heard).toEqual([]);
  });
});

describe('SessionManager settings', () => {
  beforeEach(() => {
    queryMock.mockReset();
  });

  it('defaults to auto mode and no explicit model', () => {
    queryMock.mockReturnValue(makeFakeQuery([]));
    const manager = new SessionManager();
    manager.start('hi', '/tmp');

    const options = queryMock.mock.calls[0][0].options;
    expect(options.permissionMode).toBe('auto');
    expect(options).not.toHaveProperty('model');
    expect(manager.getSettings()).toEqual({
      model: 'default',
      // Nothing, so a fresh install sends no style and writes exactly what a
      // plain CLI session does. A name the CLI does not know is accepted,
      // echoed back and ignored, so the default has to be our own word rather
      // than a guess at one of theirs.
      outputStyle: 'default',
      effort: 'high',
      // What Claude Code itself starts in. Not 'dontAsk', which refuses in silence.
      permissionMode: 'auto',
      sendMode: 'steer',
      // Auto: the CLI compacts where it would on its own, and an earlier
      // window is a trade only the user can weigh.
      compactWindow: 'auto',
      // One line, so the panel opens with every pinned strip collapsed. The
      // plan pin and the subagent list are `<details>` and collapse
      // themselves; this strip is a three-position control instead, and its
      // middle position renders the thinking body - which made it the one
      // thing open by default.
      liveView: 'one',
      // Off: most work does not need a plan agreed first, and a panel that
      // refuses to touch anything until asked answers a question nobody put.
      planFirst: false,
      // The other five on: the live strip and the plan are what this panel was
      // built for, and a number nobody asked to see is still worth seeing.
      showActivity: true,
      planning: true,
      showCost: true,
      showTokens: true,
      // The one figure that says when a conversation has to end. The token
      // total beside it cannot answer that - it is cumulative, counts
      // subagents, and climbs straight through a compaction.
      showContext: true,
      showPlanLimits: false,
      expandTools: false,
      // On: a turn's work as one window that folds into a line when it ends.
      workWindow: true,
      // The one default decided by something outside this panel: dictation
      // is billed by the minute to the user's own Deepgram key, so whether to
      // use it is their decision. Pinned so that flipping it back on is a
      // decision rather than a slip.
      microphone: false,
      // On, unlike the microphone above: it spends no money and grants
      // nothing the session does not already have, and a switch that has to
      // be found before it helps cannot stop a second dev server.
      terminals: true,
      // Off: paid from usage credits, and off again in every new tab.
      fastMode: false,
      // On: it is meant to be reached for instead of opening a folder,
      // which a switch that starts off cannot be.
      filePreviews: true,
      // On: the two controls are there to be found, and off only hides
      // them while they are off.
      showRemote: true,
      // On: the strip is how two tabs on two folders are told apart, and
      // a reader who does not need it has to have seen it to know that.
      showPlace: true,
      // On, as in the terminal: ignored by typing, and never met if it has
      // to be found first.
      promptSuggestions: true,
      // Off, decided by the owner once it was measured: a request per
      // running subagent every half minute, at that subagent's whole
      // context. Pinned so that flipping it back on is a decision.
      subagentProgress: false,
      codeMode: false,
      agentTeams: false,
    });
  });

  it('lets a running session be switched into bypass, from any mode it started in', () => {
    // Not "starts in bypass" - it starts in acceptEdits above and this is
    // still set. The flag is permission to ASK for the mode, and without it
    // the CLI refuses to widen a live session with, verbatim from
    // `scripts/probe-bypass-switch.mjs`:
    //
    //   Cannot set permission mode to bypassPermissions because the session
    //   was not launched with --dangerously-skip-permissions
    //
    // which is what the panel answered with a banner on every fresh install:
    // "Allow everything" was reachable at startup and unreachable from the
    // control that offers it.
    queryMock.mockReturnValue(makeFakeQuery([]));
    const manager = new SessionManager();
    manager.start('hi', '/tmp');

    const options = queryMock.mock.calls[0][0].options as { allowDangerouslySkipPermissions?: boolean };
    expect(options.allowDangerouslySkipPermissions).toBe(true);
  });

  it('puts the plan in front of the model on every turn it takes', async () => {
    // The drift this closes was watched happening: the assistant set a plan,
    // advanced a few steps, then quietly stopped while work carried on and the
    // pin sat at "7 of 11" for hours. PLAN_PROMPT asks once at the top of a
    // context that grows for hours, and planTool's nudge() only answers a
    // model that has already remembered - so neither is on the path that
    // failed. A UserPromptSubmit hook is, because the user's message is a path
    // the model cannot skip.
    //
    // Hooks reaching the panel's own code path was measured rather than
    // assumed - `node scripts/probe-hooks.mjs gate` - because the panel hands
    // its options to startup() and then calls warm.query(), which takes only a
    // prompt.
    queryMock.mockReturnValue(makeFakeQuery([]));
    const manager = new SessionManager();
    manager.restorePlan([
      { title: 'Done step', status: 'completed' },
      { title: 'Open step', status: 'in_progress' },
    ]);
    manager.start('hi', '/tmp');

    // Searched rather than indexed. `UserPromptSubmit[0]` was the plan's only
    // because the plan was the only feature registering a hook at all; since
    // the servers were folded into one registry the matchers are concatenated,
    // so an index is a fact about declaration order. The day a second feature
    // hooks this event, indexing would assert against ITS hook and stay green
    // while saying nothing about the plan.
    const { options } = queryMock.mock.calls[0][0] as {
      options: { hooks?: Record<string, { hooks: ((...args: never[]) => Promise<unknown>)[] }[]> };
    };
    const said = await Promise.all(
      (options.hooks?.UserPromptSubmit ?? []).flatMap((matcher) =>
        matcher.hooks.map((hook) => hook())
      )
    );
    expect(said.length, 'no UserPromptSubmit hook was registered').toBeGreaterThan(0);
    expect(said).toContainEqual({
      hookSpecificOutput: {
        hookEventName: 'UserPromptSubmit',
        additionalContext: `Plan: 1/2 done. Now on "Open step", the last step - it closes by itself when your turn ends, so do not call ${ADVANCE_TOOL} for it.`,
      },
    });
  });

  it('says nothing on a turn where there is no plan to report', async () => {
    // Most sessions never set one, and a reminder about a plan that does not
    // exist would be noise on every turn of every one of them.
    queryMock.mockReturnValue(makeFakeQuery([]));
    const manager = new SessionManager();
    manager.start('hi', '/tmp');

    // Every matcher, for the same reason as above: what is being asserted is
    // that NOTHING was said, and an index could only ever speak for one of
    // them.
    const { options } = queryMock.mock.calls[0][0] as {
      options: { hooks?: Record<string, { hooks: ((...args: never[]) => Promise<unknown>)[] }[]> };
    };
    const said = await Promise.all(
      (options.hooks?.UserPromptSubmit ?? []).flatMap((matcher) =>
        matcher.hooks.map((hook) => hook())
      )
    );
    expect(said.length).toBeGreaterThan(0);
    expect(said.every((answer) => Object.keys(answer as object).length === 0)).toBe(true);
  });

  it('asks for prompt suggestions only while the switch is on', () => {
    // A start option: measured arriving in the panel's own session shape
    // (`scripts/probe-prompt-suggestion.mjs`, 2026-11-20). Off, the key is
    // absent rather than false, so that install asks the CLI for nothing new.
    queryMock.mockReturnValue(makeFakeQuery([]));
    const on = new SessionManager();
    on.start('hi', '/tmp');
    const first = queryMock.mock.calls[0][0] as { options: { promptSuggestions?: boolean } };
    expect(first.options.promptSuggestions).toBe(true);

    queryMock.mockReturnValue(makeFakeQuery([]));
    const off = new SessionManager();
    off.applySettings({ promptSuggestions: false });
    off.start('hi', '/tmp');
    const second = queryMock.mock.calls[1][0] as { options: Record<string, unknown> };
    expect('promptSuggestions' in second.options).toBe(false);
  });

  it('asks for the subagent progress line only while the switch is on', () => {
    // The CLI forks each running subagent about every 30s to write it: 6
    // requests beside the agents' own 14 over 105s, each at that subagent's
    // whole context (`scripts/probe-agent-summaries.mjs`, 2026-11-21). Off is
    // where a fresh install starts, and there the key is absent, which is
    // the SDK's own default.
    queryMock.mockReturnValue(makeFakeQuery([]));
    const fresh = new SessionManager();
    fresh.start('hi', '/tmp');
    const first = queryMock.mock.calls[0][0] as { options: Record<string, unknown> };
    expect('agentProgressSummaries' in first.options).toBe(false);

    queryMock.mockReturnValue(makeFakeQuery([]));
    const on = new SessionManager();
    on.applySettings({ subagentProgress: true });
    on.start('hi', '/tmp');
    const second = queryMock.mock.calls[1][0] as { options: { agentProgressSummaries?: boolean } };
    expect(second.options.agentProgressSummaries).toBe(true);
  });

  it('registers no hook at all when nothing wants one', () => {
    // The plan reminder would be telling the model to call a tool it has not
    // been given, since the plan server is left out entirely in that mode -
    // and with the memory carried off too there is nothing else asking for a
    // hook, so the key should be absent rather than present and empty.
    queryMock.mockReturnValue(makeFakeQuery([]));
    const manager = new SessionManager('', undefined, () => ({
      loadMemory: false,
      memoryBudget: 0,
      excludeInstructions: [],
    }));
    manager.applySettings({ planning: false });
    manager.start('hi', '/tmp');

    const { options } = queryMock.mock.calls[0][0] as { options: { hooks?: unknown } };
    expect(options.hooks).toBeUndefined();
  });

  it('carries the memory in the system prompt, not in a hook', () => {
    // It WAS a hook, and the hook silently did not work: the harness truncates
    // a large `additionalContext` to a ~2KB preview and spills the rest to a
    // file, so the block fired, returned 28655 characters and reached the
    // model as a stub. The system prompt has no such ceiling - measured with
    // `npx tsx scripts/probe-memory-injection.mts`, which now names a detail
    // that exists only inside a memory body.
    //
    // Hence this asserts the shape rather than the contents: `/tmp` has no
    // memory folder, so what is checked is that nothing registers a hook for
    // it and that the append is where the memory would go.
    queryMock.mockReturnValue(makeFakeQuery([]));
    const manager = new SessionManager('', undefined, () => ({
      loadMemory: true,
      memoryBudget: 8000,
      excludeInstructions: [],
    }));
    manager.applySettings(serverSwitches(false));
    manager.start('hi', '/tmp');

    const { options } = queryMock.mock.calls[0][0] as {
      options: { hooks?: unknown; mcpServers?: unknown; systemPrompt?: { append?: string } };
    };
    expect(options.hooks).toBeUndefined();
    expect(options.mcpServers).toBeUndefined();
    // The preset is still passed, which is the fix that went in beside this.
    expect(options.systemPrompt).toMatchObject({ type: 'preset', preset: 'claude_code' });
  });

  it('passes the excluded CLAUDE.md files through to the CLI settings', () => {
    // Measured with scripts/probe-instruction-budget.mjs: excluding the
    // CLAUDE.md above this repository took a session from 31155 instruction
    // tokens to 4333. The list only reaches the CLI through this key.
    queryMock.mockReturnValue(makeFakeQuery([]));
    const manager = new SessionManager('', undefined, () => ({
      loadMemory: false,
      memoryBudget: 0,
      excludeInstructions: ['C:/work/CLAUDE.md'],
    }));
    manager.start('hi', '/tmp');

    const { options } = queryMock.mock.calls[0][0] as {
      options: { settings?: { claudeMdExcludes?: string[] } };
    };
    expect(options.settings?.claudeMdExcludes).toEqual(['C:/work/CLAUDE.md']);
  });

  it('sends a chosen answer style, and nothing when it is the default', () => {
    // Measured 2026-08-27 by watching the system prompt's own size: `Concise`
    // took it from 3559 tokens to 4014, `Explanatory` to 3876, `Learning` to
    // 5119, and a made-up name left it at 3559 - accepted, echoed back on the
    // init frame, and ignored. So `default` has to be OUR word for "send no
    // style" rather than a guess at one of the CLI's, and the key must be
    // absent rather than set to it.
    queryMock.mockReturnValue(makeFakeQuery([]));
    const manager = new SessionManager();
    manager.setOutputStyle('Concise');
    manager.start('hi', '/tmp');

    const first = queryMock.mock.calls[0][0] as {
      options: { settings?: { outputStyle?: string } };
    };
    expect(first.options.settings?.outputStyle).toBe('Concise');

    queryMock.mockReset();
    queryMock.mockReturnValue(makeFakeQuery([]));
    const plain = new SessionManager();
    plain.start('hi', '/tmp');
    const second = queryMock.mock.calls[0][0] as { options: { settings?: Record<string, unknown> } };
    expect(second.options.settings).not.toHaveProperty('outputStyle');
  });

  it('writes no exclusion key at all when the list is empty', () => {
    // An empty array is not the same as absent: it would be this extension
    // taking a position on instruction loading for every default install.
    queryMock.mockReturnValue(makeFakeQuery([]));
    const manager = new SessionManager();
    manager.start('hi', '/tmp');

    const { options } = queryMock.mock.calls[0][0] as {
      options: { settings?: Record<string, unknown> };
    };
    expect(options.settings).not.toHaveProperty('claudeMdExcludes');
  });

  it('restores a remembered answer style, which it used to drop on the floor', () => {
    // The reported bug, 2026-08-27: Concise was chosen, the menu came back
    // saying Default. `rememberable()` persisted the field and the panel read
    // it back on open, and `applySettings` had a branch for model, effort,
    // sendMode, the toggles, liveView, permissionMode and planFirst - and none
    // for this one, so the stored value went nowhere.
    //
    // It worked anyway, which is what hid it: with nothing restored the start
    // option below is absent and the CLI falls back to its own
    // `~/.claude/settings.json`. So the assertion that matters is the OPTION,
    // not just `getSettings()` - a session that happens to be Concise for the
    // CLI's own reasons is indistinguishable from one this restored.
    queryMock.mockReturnValue(makeFakeQuery([]));
    const manager = new SessionManager();
    manager.applySettings({ outputStyle: 'Concise' });
    expect(manager.getSettings().outputStyle).toBe('Concise');

    manager.start('hi', '/tmp');
    const { options } = queryMock.mock.calls[0][0] as {
      options: { settings?: { outputStyle?: string } };
    };
    expect(options.settings?.outputStyle).toBe('Concise');
  });

  it('applies a model and permission mode chosen before the session starts', () => {
    queryMock.mockReturnValue(makeFakeQuery([]));
    const manager = new SessionManager();
    manager.setModel('opus');
    manager.setPermissionMode('acceptEdits');
    manager.start('hi', '/tmp');

    const options = queryMock.mock.calls[0][0].options;
    expect(options.model).toBe('opus');
    expect(options.permissionMode).toBe('acceptEdits');
  });

  it('passes an ordinary effort level through the settings layer', () => {
    queryMock.mockReturnValue(makeFakeQuery([]));
    const manager = new SessionManager();
    manager.setEffort('low');
    manager.start('hi', '/tmp');

    expect(queryMock.mock.calls[0][0].options.settings.effortLevel).toBe('low');
  });

  it("applies 'max' effort to the live query, since settings reject it", () => {
    const fake = makeFakeQuery([]);
    queryMock.mockReturnValue(fake);
    const manager = new SessionManager();
    manager.setEffort('max');
    manager.start('hi', '/tmp');

    // 'max' is session-scoped and the persisted settings type excludes it.
    expect(queryMock.mock.calls[0][0].options.settings).not.toHaveProperty('effortLevel');
    expect(fake.applyFlagSettings).toHaveBeenCalledWith({
      effortLevel: 'max',
      ultracode: false,
    });
  });

  it('pushes a mid-session change to the running query', () => {
    const fake = makeFakeQuery([]);
    queryMock.mockReturnValue(fake);
    const manager = new SessionManager();
    manager.start('hi', '/tmp');

    manager.setModel('haiku');
    manager.setEffort('xhigh');
    manager.setPermissionMode('plan');

    expect(fake.setModel).toHaveBeenCalledWith('haiku');
    expect(fake.applyFlagSettings).toHaveBeenCalledWith({
      effortLevel: 'xhigh',
      ultracode: false,
    });
    expect(fake.setPermissionMode).toHaveBeenCalledWith('plan');
  });

  it("clears the model override when 'default' is chosen mid-session", () => {
    const fake = makeFakeQuery([]);
    queryMock.mockReturnValue(fake);
    const manager = new SessionManager();
    manager.start('hi', '/tmp');
    manager.setModel('default');

    expect(fake.setModel).toHaveBeenCalledWith(undefined);
  });

  it('interrupts the running query without ending the session', async () => {
    const fake = makeLiveQuery();
    queryMock.mockReturnValue(fake);
    const manager = new SessionManager();
    manager.start('hi', '/tmp');
    await manager.interrupt();

    expect(fake.interrupt).toHaveBeenCalledTimes(1);
    expect(manager.hasActiveSession()).toBe(true);
  });

  it('reports that a message survived the abort when the receipt names one of ours', async () => {
    // `still_queued` is the only thing that knows, and it lists uuid-stamped
    // messages only - which is why every send carries one.
    const fake = makeLiveQuery();
    queryMock.mockReturnValue(fake);
    const manager = new SessionManager();
    manager.start('hi', '/tmp');

    const sent = await firstSentMessage();
    expect(sent.uuid, 'every outgoing message is stamped').toMatch(/^[0-9a-f-]{36}$/i);
    fake.interrupt = vi.fn(async () => ({ still_queued: [sent.uuid] }));

    expect(await manager.interrupt()).toBe(true);
  });

  it('forgets a send once the stream stamps a turn with it', async () => {
    // `sentUuids` used to grow for the life of the session, because the
    // comment above it said nothing in the stream could say a uuid had been
    // consumed. `user_message_uuid` on the turn's first reply frame says
    // exactly that. Asserted through `interrupt()` rather than by reaching
    // into the set, because that answer is the only thing the set is for.
    //
    // The frame is pushed through the query's own stream rather than into the
    // fold directly - what is being checked is that the manager's consume loop
    // does this, not that the helper it calls works.
    let deliver: ((message: unknown) => void) | undefined;
    const fake = makeFakeQuery([]);
    fake[Symbol.asyncIterator] = async function* () {
      while (true) {
        yield await new Promise((resolve) => {
          deliver = resolve;
        });
      }
    };
    queryMock.mockReturnValue(fake);
    const manager = new SessionManager();
    manager.start('hi', '/tmp');

    const sent = await firstSentMessage();
    fake.interrupt = vi.fn(async () => ({ still_queued: [sent.uuid] }));
    expect(await manager.interrupt(), 'still ours before the turn answers').toBe(true);

    // The turn takes it into work. A receipt naming it afterwards is naming a
    // message that is being answered, not one still waiting.
    await vi.waitFor(() => expect(deliver).toBeDefined());
    deliver!({
      type: 'assistant',
      message: { role: 'assistant', content: [] },
      parent_tool_use_id: null,
      user_message_uuid: sent.uuid,
    });
    await vi.waitFor(async () =>
      expect(await manager.interrupt(), 'forgotten once the stream answered it').toBe(false)
    );
  });

  it('takes back a queued send by its uuid, and forgets it once the CLI says yes', async () => {
    // `cancelAsyncMessage` is not declared in `sdk.d.ts`; measured by
    // `scripts/probe-cancel-queued.mjs`. A send taken back will never run,
    // so a later interrupt receipt naming it must not count it as ours.
    const fake = makeLiveQuery();
    const cancelAsyncMessage = vi.fn(async () => true);
    Object.assign(fake, { cancelAsyncMessage });
    queryMock.mockReturnValue(fake);
    const manager = new SessionManager();
    manager.start('hi', '/tmp');
    const sent = await firstSentMessage();
    fake.interrupt = vi.fn(async () => ({ still_queued: [sent.uuid] }));

    expect(await manager.cancelQueued(sent.uuid)).toBe(true);
    expect(cancelAsyncMessage).toHaveBeenCalledWith(sent.uuid);
    expect(await manager.interrupt(), 'forgotten once taken back').toBe(false);
  });

  it('says no when the CLI had already taken the send, cannot be asked, or fails', async () => {
    const fake = makeLiveQuery();
    queryMock.mockReturnValue(fake);
    const manager = new SessionManager();
    manager.start('hi', '/tmp');
    const sent = await firstSentMessage();
    fake.interrupt = vi.fn(async () => ({ still_queued: [sent.uuid] }));

    expect(await manager.cancelQueued(sent.uuid), 'an SDK without the method').toBe(false);
    Object.assign(fake, { cancelAsyncMessage: vi.fn(async () => false) });
    expect(await manager.cancelQueued(sent.uuid), 'already in a turn').toBe(false);
    expect(await manager.interrupt(), 'still ours: it was not taken back').toBe(true);
    Object.assign(fake, {
      cancelAsyncMessage: vi.fn(async () => {
        throw new Error('control request failed');
      }),
    });
    expect(await manager.cancelQueued(sent.uuid), 'a failed request').toBe(false);
  });

  it('ignores a queued uuid nobody here sent', () => {
    // The list can carry the CLI's own enqueued work - a cron trigger, an
    // auto-resume continuation. The SDK's own note is to ignore unknown uuids,
    // and reading one as ours would put the spinner back up over nothing.
    const fake = makeLiveQuery();
    fake.interrupt = vi.fn(async () => ({ still_queued: ['a-uuid-from-somewhere-else'] }));
    queryMock.mockReturnValue(fake);
    const manager = new SessionManager();
    manager.start('hi', '/tmp');

    return expect(manager.interrupt()).resolves.toBe(false);
  });

  it('reports that nothing survived when the mid-turn message was folded into the aborted turn', () => {
    // The reported hang, 2026-08-26. Measured with
    // `node scripts/probe-stop-during-tool.mjs 20000 fold`: once the CLI has
    // folded a steering message into the running turn, `still_queued` is empty
    // and no turn follows the abort. The panel used to assume one was coming
    // and left its spinner up forever.
    const fake = makeLiveQuery();
    fake.interrupt = vi.fn(async () => ({ still_queued: [] }));
    queryMock.mockReturnValue(fake);
    const manager = new SessionManager();
    manager.start('hi', '/tmp');
    manager.sendMessage('and also this');

    return expect(manager.interrupt()).resolves.toBe(false);
  });

  it('reports nothing surviving against a CLI too old to send a receipt', () => {
    // Older CLIs answer an empty success with no `still_queued` at all. Under-
    // claiming is the safe direction: a turn that does start raises the
    // spinner again through its own init frame.
    const fake = makeLiveQuery();
    fake.interrupt = vi.fn(async () => undefined);
    queryMock.mockReturnValue(fake);
    const manager = new SessionManager();
    manager.start('hi', '/tmp');

    return expect(manager.interrupt()).resolves.toBe(false);
  });

  it('does not let a refused interrupt escape as an unhandled rejection', () => {
    const fake = makeLiveQuery();
    fake.interrupt = vi.fn(async () => {
      throw new Error('no turn is running');
    });
    queryMock.mockReturnValue(fake);
    const manager = new SessionManager();
    manager.start('hi', '/tmp');

    return expect(manager.interrupt()).resolves.toBe(false);
  });

  it('is safe to change settings or interrupt with no session', async () => {
    const manager = new SessionManager();
    manager.setModel('opus');
    manager.setEffort('max');
    manager.setPermissionMode('plan');
    expect(await manager.interrupt()).toBe(false);
  });
});

describe('ultracode effort', () => {
  beforeEach(() => {
    queryMock.mockReset();
  });

  it('maps ultracode to xhigh plus workflow orchestration', () => {
    const fake = makeFakeQuery([]);
    queryMock.mockReturnValue(fake);
    const manager = new SessionManager();
    manager.start('hi', '/tmp');
    manager.setEffort('ultracode');

    expect(fake.applyFlagSettings).toHaveBeenCalledWith({
      effortLevel: 'xhigh',
      ultracode: true,
    });
  });

  it('keeps ultracode out of the persisted settings layer', () => {
    const fake = makeFakeQuery([]);
    queryMock.mockReturnValue(fake);
    const manager = new SessionManager();
    manager.setEffort('ultracode');
    manager.start('hi', '/tmp');

    // Documented as session-scoped: it never persists through settings.
    expect(queryMock.mock.calls[0][0].options.settings).not.toHaveProperty('effortLevel');
    expect(fake.applyFlagSettings).toHaveBeenCalledWith({
      effortLevel: 'xhigh',
      ultracode: true,
    });
  });
});

describe('SessionManager image attachments', () => {
  beforeEach(() => {
    queryMock.mockReset();
  });

  /** The first message the manager pushed onto the prompt queue. */
  async function firstPrompt(): Promise<{ role?: string; content?: unknown }> {
    const { prompt } = queryMock.mock.calls[0][0] as { prompt: AsyncIterable<unknown> };
    for await (const message of prompt) {
      return (message as { message: { role?: string; content?: unknown } }).message;
    }
    throw new Error('nothing was queued');
  }

  it('keeps a plain message a plain string', async () => {
    queryMock.mockReturnValue(makeFakeQuery([]));
    const manager = new SessionManager();
    manager.start('just words', '/tmp');
    expect((await firstPrompt()).content).toBe('just words');
  });

  it('sends images as blocks, ahead of the text', async () => {
    queryMock.mockReturnValue(makeFakeQuery([]));
    const manager = new SessionManager();
    manager.start('look at this', '/tmp');
    manager.sendMessage('and this', [{ mediaType: 'image/png', data: 'AAAB' }]);

    const { prompt } = queryMock.mock.calls[0][0] as { prompt: AsyncIterable<unknown> };
    const seen: unknown[] = [];
    for await (const message of prompt) {
      seen.push((message as { message: { content: unknown } }).message.content);
      if (seen.length === 2) {
        break;
      }
    }
    expect(seen[0]).toBe('look at this');
    // The image comes first: the model reads what it is looking at before the
    // question about it.
    expect(seen[1]).toEqual([
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAB' } },
      { type: 'text', text: 'and this' },
    ]);
  });

  it('sends an image with no words as blocks with no text block', async () => {
    queryMock.mockReturnValue(makeFakeQuery([]));
    const manager = new SessionManager();
    manager.start('', '/tmp');
    manager.sendMessage('', [{ mediaType: 'image/jpeg', data: 'BBBC' }]);

    const { prompt } = queryMock.mock.calls[0][0] as { prompt: AsyncIterable<unknown> };
    const seen: unknown[] = [];
    for await (const message of prompt) {
      seen.push((message as { message: { content: unknown } }).message.content);
      if (seen.length === 2) {
        break;
      }
    }
    // An empty text block is a 400 from the API, so it must not be added.
    expect(seen[1]).toEqual([
      { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'BBBC' } },
    ]);
  });

  it('refuses to send before a session exists', () => {
    const manager = new SessionManager();
    expect(() => manager.sendMessage('hi', [{ mediaType: 'image/png', data: 'AAAB' }])).toThrow();
  });

  it('keeps the picture and the id of a first message that starts the session', async () => {
    // The route a tab's first message takes when no warm session is waiting -
    // which flipping an experiment in an empty tab makes the usual one. It
    // took the text alone, so a pasted screenshot never reached Claude.
    queryMock.mockReturnValue(makeFakeQuery([]));
    const manager = new SessionManager();
    const uuid = '9b2f3c1e-0000-4000-8000-000000000001' as SendUuid;
    manager.start('what is wrong here?', '/tmp', [{ mediaType: 'image/png', data: 'AAAB' }], undefined, uuid);

    const { prompt } = queryMock.mock.calls[0][0] as { prompt: AsyncIterable<unknown> };
    for await (const message of prompt) {
      const sent = message as { uuid?: string; message: { content: unknown } };
      expect(sent.message.content).toEqual([
        { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAB' } },
        { type: 'text', text: 'what is wrong here?' },
      ]);
      expect(sent.uuid).toBe(uuid);
      break;
    }
  });
});

describe('what the host tells a session', () => {
  beforeEach(() => {
    queryMock.mockReset();
    resolveClaudeExecutableMock.mockReset();
    resolveClaudeExecutableMock.mockReturnValue('/fake/claude');
  });

  // SDK 0.3.332: in auto mode a send that arrives mid-turn counts as the
  // user's unless it is marked, and a late end carries a terminal's output.
  it('is marked as not the user\'s', async () => {
    const open = Object.assign(makeFakeQuery([]), {
      [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => {}) }),
    });
    queryMock.mockReturnValue(open);
    const manager = new SessionManager();
    manager.start('hi', '/tmp');
    const [{ prompt }] = queryMock.mock.calls[0] as [{ prompt: AsyncIterable<Record<string, unknown>> }];
    const sent = prompt[Symbol.asyncIterator]();
    expect((await sent.next()).value).not.toHaveProperty('isSynthetic');

    (manager as unknown as { notify(text: string): void }).notify('<vscode-terminal-finished>x');
    expect((await sent.next()).value).toMatchObject({ type: 'user', isSynthetic: true });
  });

  // SDK 0.3.337 / 0.3.346: a host wrapping keyboard input stamps a human
  // origin, and only on what a person sent.
  it('stamps a human origin only on a send a person made', async () => {
    const open = Object.assign(makeFakeQuery([]), {
      [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => {}) }),
    });
    queryMock.mockReturnValue(open);
    const manager = new SessionManager();
    manager.start('typed first', '/tmp', [], undefined, undefined, true);
    const [{ prompt }] = queryMock.mock.calls[0] as [{ prompt: AsyncIterable<Record<string, unknown>> }];
    const sent = prompt[Symbol.asyncIterator]();
    expect((await sent.next()).value).toMatchObject({ origin: { kind: 'human' } });

    manager.sendMessage('typed again', [], undefined, undefined, true);
    expect((await sent.next()).value).toMatchObject({ origin: { kind: 'human' } });

    manager.sendMessage('/compact');
    expect((await sent.next()).value).not.toHaveProperty('origin');

    (manager as unknown as { notify(text: string): void }).notify('<vscode-terminal-finished>x');
    expect((await sent.next()).value).not.toHaveProperty('origin');
  });
});

describe('sending into a turn that is already running', () => {
  beforeEach(() => {
    queryMock.mockReset();
  });

  async function promptsFrom(count: number): Promise<Record<string, unknown>[]> {
    const { prompt } = queryMock.mock.calls[0][0] as { prompt: AsyncIterable<unknown> };
    const seen: Record<string, unknown>[] = [];
    for await (const message of prompt) {
      seen.push(message as Record<string, unknown>);
      if (seen.length === count) {
        break;
      }
    }
    return seen;
  }

  it('carries no priority by default, which is what steers', async () => {
    // Measured 2026-08-24: with no priority the CLI folds the message into the
    // running turn at its next tool boundary. It is not a queue.
    queryMock.mockReturnValue(makeFakeQuery([]));
    const manager = new SessionManager();
    manager.start('first', '/tmp');
    manager.sendMessage('second');
    const [, second] = await promptsFrom(2);
    expect(second).not.toHaveProperty('priority');
  });

  it("marks a message 'now' when the turn should be dropped for it", async () => {
    queryMock.mockReturnValue(makeFakeQuery([]));
    const manager = new SessionManager();
    manager.start('first', '/tmp');
    manager.sendMessage('stop, do this instead', [], 'now');
    const [, second] = await promptsFrom(2);
    expect(second.priority).toBe('now');
  });

  it("never sends 'later', the one that waits the whole turn out", async () => {
    // The type does not allow it, so this pins the intent rather than the code:
    // widening the parameter would have to break this test first.
    queryMock.mockReturnValue(makeFakeQuery([]));
    const manager = new SessionManager();
    manager.start('first', '/tmp');
    manager.sendMessage('second', [], 'now');
    manager.sendMessage('third');
    const sent = await promptsFrom(3);
    expect(sent.map((message) => message.priority)).toEqual([undefined, 'now', undefined]);
  });

  it('keeps images alongside a now-priority message', async () => {
    queryMock.mockReturnValue(makeFakeQuery([]));
    const manager = new SessionManager();
    manager.start('first', '/tmp');
    manager.sendMessage('look instead', [{ mediaType: 'image/png', data: 'AAAB' }], 'now');
    const [, second] = await promptsFrom(2);
    expect(second.priority).toBe('now');
    expect((second.message as { content: unknown[] }).content).toHaveLength(2);
  });
});

describe('asking before a tool runs', () => {
  beforeEach(() => {
    queryMock.mockReset();
  });

  /**
   * A session that stays open. `makeFakeQuery([])` finishes the moment it is
   * iterated, which correctly releases every waiting permission as undecided -
   * so a test using it would be measuring the teardown, not the answer.
   */
  function makeOpenQuery() {
    return {
      async *[Symbol.asyncIterator]() {
        await new Promise(() => {});
      },
      close: vi.fn(),
      interrupt: vi.fn(),
      setModel: vi.fn(),
      setPermissionMode: vi.fn().mockResolvedValue(undefined),
      applyFlagSettings: vi.fn(),
    };
  }

  /** Start a session and hand back the canUseTool the SDK was given. */
  function withHandler() {
    queryMock.mockReturnValue(makeOpenQuery());
    const manager = new SessionManager();
    const asked: unknown[] = [];
    const withdrawn: string[] = [];
    manager.on('permission', (request) => asked.push(request));
    manager.on('permissionWithdrawn', (id) => withdrawn.push(id));
    manager.start('go', '/tmp');
    const { options } = queryMock.mock.calls[0][0] as { options: { canUseTool: Function } };
    return { manager, asked, withdrawn, canUseTool: options.canUseTool };
  }

  const ask = (canUseTool: Function, controller = new AbortController(), requestId = 'r1') =>
    canUseTool(
      'Bash',
      { command: 'npm test' },
      {
        signal: controller.signal,
        toolUseID: 't1',
        requestId,
        suggestions: [{ type: 'addRules', rules: [{ toolName: 'Bash' }], behavior: 'allow', destination: 'userSettings' }],
      }
    );

  it('is wired into the session at all', () => {
    // Without this the panel is back to all-or-nothing and the dialog is dead
    // code that never renders.
    const { canUseTool } = withHandler();
    expect(typeof canUseTool).toBe('function');
  });

  it('raises the question and blocks until it is answered', async () => {
    const { manager, asked, canUseTool } = withHandler();
    const decision = ask(canUseTool);
    let settled = false;
    void decision.then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(asked).toHaveLength(1);
    expect(settled).toBe(false);

    manager.resolvePermission('r1', 'once');
    expect(await decision).toEqual({ behavior: 'allow' });
  });

  it('sends the suggested rules only when asked to remember', async () => {
    const { manager, canUseTool } = withHandler();
    const decision = ask(canUseTool);
    manager.resolvePermission('r1', 'session');
    const result = await decision;
    expect(result.behavior).toBe('allow');
    // Rewritten to session scope: a click here is not consent to write a rule
    // into a settings file on disk.
    expect(result.updatedPermissions).toEqual([
      { type: 'addRules', rules: [{ toolName: 'Bash' }], behavior: 'allow', destination: 'session' },
    ]);
  });

  it('denies with something the model can act on, and does not interrupt', async () => {
    const { manager, canUseTool } = withHandler();
    const decision = ask(canUseTool);
    manager.resolvePermission('r1', 'deny');
    const result = await decision;
    expect(result.behavior).toBe('deny');
    expect(result.message).toContain('Do not retry');
    // The model should be free to try another way rather than have the whole
    // turn torn down over one refused call.
    expect(result.interrupt).toBeUndefined();
  });

  it('settles as undecided when the SDK abandons the request', async () => {
    // Which is what an interrupted turn does. Nobody refused anything.
    const { asked, withdrawn, canUseTool } = withHandler();
    const controller = new AbortController();
    const decision = ask(canUseTool, controller);
    await Promise.resolve();
    expect(asked).toHaveLength(1);
    controller.abort();
    expect(await decision).toBeNull();
    expect(withdrawn).toEqual(['r1']);
  });

  it('answers each waiting call separately', async () => {
    // Subagents ask on their own behalf, so a fan-out raises several at once.
    const { manager, canUseTool } = withHandler();
    const first = ask(canUseTool, new AbortController(), 'r1');
    const second = ask(canUseTool, new AbortController(), 'r2');
    manager.resolvePermission('r2', 'deny');
    expect((await second).behavior).toBe('deny');
    manager.resolvePermission('r1', 'once');
    expect((await first).behavior).toBe('allow');
  });

  it('ignores an answer to a request that is no longer waiting', () => {
    // The card can still be clicked after the request was withdrawn, because
    // it only disappears once the webview has been told.
    const { manager } = withHandler();
    expect(() => manager.resolvePermission('never-existed', 'once')).not.toThrow();
  });

  it('answers a request only once', async () => {
    const { manager, canUseTool } = withHandler();
    const decision = ask(canUseTool);
    manager.resolvePermission('r1', 'once');
    manager.resolvePermission('r1', 'deny');
    expect((await decision).behavior).toBe('allow');
  });

  it('releases everything still waiting when the session closes', async () => {
    // A promise nobody will ever settle keeps the CLI blocked forever.
    const { manager, withdrawn, canUseTool } = withHandler();
    const decision = ask(canUseTool);
    await Promise.resolve();
    manager.close();
    expect(await decision).toBeNull();
    expect(withdrawn).toEqual(['r1']);
  });

  it('withdraws a question as a question, and a plan as a plan, when the session closes', async () => {
    // The pending map holds questions and plan proposals alongside ordinary
    // permissions, and the panel draws each of the three as its own card. A
    // close that calls them all 'permissionWithdrawn' therefore withdraws
    // nothing the user can see: the previous session's question card stays on
    // screen above the next session's transcript, and answering it writes the
    // answer into the wrong transcript.
    const { manager, withdrawn, canUseTool } = withHandler();
    const questionsWithdrawn: string[] = [];
    const plansWithdrawn: string[] = [];
    manager.on('questionWithdrawn', (id) => questionsWithdrawn.push(id));
    manager.on('planProposalWithdrawn', (id) => plansWithdrawn.push(id));

    const question = canUseTool(
      'AskUserQuestion',
      { questions: [{ question: 'Which one?', options: [{ label: 'A' }, { label: 'B' }] }] },
      { signal: new AbortController().signal, toolUseID: 'tq', requestId: 'q1' }
    );
    const proposal = canUseTool(
      'ExitPlanMode',
      { plan: '1. Do the thing' },
      { signal: new AbortController().signal, toolUseID: 'tp', requestId: 'p1' }
    );
    await Promise.resolve();
    manager.close();

    expect(await question).toBeNull();
    expect(await proposal).toBeNull();
    expect(questionsWithdrawn).toEqual(['q1']);
    expect(plansWithdrawn).toEqual(['p1']);
    expect(withdrawn).toEqual([]);
  });

  it('asks about anything that is not read-only', () => {
    const { canUseTool } = withHandler();
    const { options } = queryMock.mock.calls[0][0] as {
      options: { permissionMode: string; settings: { permissions: { allow: string[] } } };
    };
    // 'dontAsk' refuses without asking, and 'bypassPermissions' never asks.
    expect(options.permissionMode).toBe('auto');
    // Read-only tools stay pre-approved: a prompt for every Grep is how the
    // prompt stops being read.
    expect(options.settings.permissions.allow).toContainEqual(
      expect.stringMatching(/^Read\(.*\*\*\)$/)
    );
    // And never the bare name, which is the whole of the fix.
    expect(options.settings.permissions.allow).not.toContain('Read');
    expect(options.settings.permissions.allow).not.toContain('Bash');
    expect(typeof canUseTool).toBe('function');
  });

  /**
   * What puts the waiting dot on the tab. Read off the pending maps rather than
   * counted by the panel from events: an answer settles an ask WITHOUT any
   * event, so a panel adding up asks and withdrawals would keep the dot after
   * every ordinary click.
   */
  describe('whether anything is waiting on the person', () => {
    it('is waiting from the ask until the answer, and says so each way', () => {
      const { manager, canUseTool } = withHandler();
      const changes: boolean[] = [];
      manager.on('waiting', (waiting) => changes.push(waiting));
      expect(manager.isWaitingOnUser).toBe(false);

      void ask(canUseTool);
      expect(manager.isWaitingOnUser).toBe(true);

      manager.resolvePermission('r1', 'once');
      expect(manager.isWaitingOnUser).toBe(false);
      expect(changes).toEqual([true, false]);
    });

    it('stays waiting until the last of several asks is answered', () => {
      // A fan-out of subagents raises several at once; answering one of them
      // does not mean the session has stopped needing the person.
      const { manager, canUseTool } = withHandler();
      const changes: boolean[] = [];
      manager.on('waiting', (waiting) => changes.push(waiting));
      void ask(canUseTool, new AbortController(), 'r1');
      void ask(canUseTool, new AbortController(), 'r2');

      manager.resolvePermission('r2', 'deny');
      expect(manager.isWaitingOnUser).toBe(true);
      manager.resolvePermission('r1', 'once');
      expect(manager.isWaitingOnUser).toBe(false);
      expect(changes).toEqual([true, false]);
    });

    it('stops waiting when the SDK withdraws the ask', async () => {
      const { manager, canUseTool } = withHandler();
      const controller = new AbortController();
      const decision = ask(canUseTool, controller);
      controller.abort();
      await decision;
      expect(manager.isWaitingOnUser).toBe(false);
    });

    it('stops waiting when the session closes', async () => {
      const { manager, canUseTool } = withHandler();
      const decision = ask(canUseTool);
      manager.close();
      await decision;
      expect(manager.isWaitingOnUser).toBe(false);
    });
  });

  /**
   * An MCP server asking the person something. Before this the option was
   * never passed, and the SDK's default is to decline on the user's behalf -
   * measured by `scripts/probe-elicitation.mjs`, which is also what says the
   * callback survives the panel's startup() hand-off.
   */
  describe('an MCP server asking', () => {
    type OnElicitation = (
      request: Record<string, unknown>,
      options: { signal: AbortSignal; requestId: string }
    ) => Promise<unknown>;

    function withElicitation() {
      queryMock.mockReturnValue(makeOpenQuery());
      const manager = new SessionManager();
      const asked: { requestId: string; mode: string }[] = [];
      const withdrawn: string[] = [];
      manager.on('elicitation', (request) => asked.push(request));
      manager.on('elicitationWithdrawn', (id) => withdrawn.push(id));
      manager.start('go', '/tmp');
      const { options } = queryMock.mock.calls[0][0] as {
        options: { onElicitation?: OnElicitation };
      };
      return { manager, asked, withdrawn, onElicitation: options.onElicitation };
    }

    const FORM = {
      serverName: 'tracker',
      message: 'Which project?',
      mode: 'form',
      requestedSchema: {
        type: 'object',
        properties: { project: { type: 'string', title: 'Project' } },
        required: ['project'],
      },
    };

    const elicit = (
      onElicitation: OnElicitation,
      controller = new AbortController(),
      requestId = 'e1',
      request: Record<string, unknown> = FORM
    ) => onElicitation(request, { signal: controller.signal, requestId });

    it('is wired into the session at all', () => {
      // Absent, the SDK declines every question and the panel never hears of it.
      const { onElicitation } = withElicitation();
      expect(typeof onElicitation).toBe('function');
    });

    it('raises the card and blocks until it is answered, content and all', async () => {
      const { manager, asked, onElicitation } = withElicitation();
      const answer = elicit(onElicitation!);
      let settled = false;
      void answer.then(() => {
        settled = true;
      });
      await Promise.resolve();
      expect(asked).toEqual([
        expect.objectContaining({ requestId: 'e1', mode: 'form', server: 'tracker' }),
      ]);
      expect(settled).toBe(false);

      manager.resolveElicitation('e1', { action: 'accept', content: { project: 'web' } });
      expect(await answer).toEqual({ action: 'accept', content: { project: 'web' } });
    });

    it('counts as waiting on the person until it is answered', () => {
      // Its own map, beside the permissions one - exactly the second map a
      // check naming only the first would miss.
      const { manager, onElicitation } = withElicitation();
      const changes: boolean[] = [];
      manager.on('waiting', (waiting) => changes.push(waiting));
      void elicit(onElicitation!);
      expect(manager.isWaitingOnUser).toBe(true);

      manager.resolveElicitation('e1', { action: 'decline' });
      expect(manager.isWaitingOnUser).toBe(false);
      expect(changes).toEqual([true, false]);
    });

    it('declines without content', async () => {
      const { manager, onElicitation } = withElicitation();
      const answer = elicit(onElicitation!);
      manager.resolveElicitation('e1', { action: 'decline' });
      expect(await answer).toEqual({ action: 'decline' });
    });

    it('cancels, never settles null, and withdraws the card when the SDK gives up', async () => {
      // `null` means "already answered another way" to the SDK, and leaves the
      // server waiting until its own timeout. An interrupt and a server timing
      // out both land here - measured, both abort the signal.
      const { withdrawn, onElicitation } = withElicitation();
      const controller = new AbortController();
      const answer = elicit(onElicitation!, controller);
      await Promise.resolve();
      controller.abort();
      expect(await answer).toEqual({ action: 'cancel' });
      expect(withdrawn).toEqual(['e1']);
    });

    it('cancels at once a question whose signal is already aborted', async () => {
      const { asked, onElicitation } = withElicitation();
      const controller = new AbortController();
      controller.abort();
      expect(await elicit(onElicitation!, controller)).toEqual({ action: 'cancel' });
      expect(asked).toEqual([]);
    });

    it('releases every waiting question when the session closes', async () => {
      const { manager, withdrawn, onElicitation } = withElicitation();
      const answer = elicit(onElicitation!);
      await Promise.resolve();
      manager.close();
      expect(await answer).toEqual({ action: 'cancel' });
      expect(withdrawn).toEqual(['e1']);
    });

    it('answers once, and ignores an id nobody asked about', async () => {
      const { manager, onElicitation } = withElicitation();
      const answer = elicit(onElicitation!);
      manager.resolveElicitation('e1', { action: 'decline' });
      manager.resolveElicitation('e1', { action: 'accept', content: { project: 'x' } });
      expect(await answer).toEqual({ action: 'decline' });
      expect(() => manager.resolveElicitation('nope', { action: 'decline' })).not.toThrow();
    });

    it('keeps the checked link of a URL ask for the host to open, and only while waiting', async () => {
      const { manager, asked, onElicitation } = withElicitation();
      void elicit(onElicitation!, new AbortController(), 'u1', {
        serverName: 'tracker',
        message: 'Sign in',
        mode: 'url',
        url: 'https://auth.example.com/login?x=1',
        elicitationId: 'abc',
      });
      await Promise.resolve();
      expect(asked[0]).toEqual(expect.objectContaining({ mode: 'url', host: 'auth.example.com' }));
      expect(manager.elicitationUrl('u1')).toBe('https://auth.example.com/login?x=1');
      manager.resolveElicitation('u1', { action: 'accept' });
      expect(manager.elicitationUrl('u1')).toBeUndefined();
    });

    it('never keeps a link that is not a web page', async () => {
      const { manager, asked, onElicitation } = withElicitation();
      void elicit(onElicitation!, new AbortController(), 'u2', {
        serverName: 'tracker',
        message: 'Open this',
        mode: 'url',
        url: 'vscode://command/workbench.action.terminal.new',
      });
      await Promise.resolve();
      expect(asked[0]).toEqual(expect.objectContaining({ mode: 'unsupported' }));
      expect(manager.elicitationUrl('u2')).toBeUndefined();
    });

    it('keeps questions and permissions apart when both are waiting', async () => {
      // Two maps, one release: closing must reach both.
      const { manager, withdrawn, onElicitation } = withElicitation();
      const permissionsWithdrawn: string[] = [];
      manager.on('permissionWithdrawn', (id) => permissionsWithdrawn.push(id));
      const { options } = queryMock.mock.calls[0][0] as { options: { canUseTool: Function } };
      const permission = ask(options.canUseTool, new AbortController(), 'r1');
      const question = elicit(onElicitation!);
      await Promise.resolve();
      manager.close();
      expect(await permission).toBeNull();
      expect(await question).toEqual({ action: 'cancel' });
      expect(permissionsWithdrawn).toEqual(['r1']);
      expect(withdrawn).toEqual(['e1']);
    });
  });
});

describe('opening a session', () => {
  beforeEach(() => {
    queryMock.mockReset();
  });

  it('starts one CLI when two callers ask at once', async () => {
    // startup() is awaited before activeQuery is assigned, so a second caller
    // arriving in that window used to see no session and start another - and
    // the first then overwrote it. Reopening a stored session does exactly
    // that: it lands while the pre-warm is still in flight, so the resumed CLI
    // was replaced by the empty one that had been starting.
    const started = vi.fn();
    startupMock.mockImplementation(async () => {
      started();
      await new Promise((resolve) => setTimeout(resolve, 10));
      return { query: () => makeFakeQuery([]) };
    });
    const manager = new SessionManager();
    await Promise.all([manager.prepare('/tmp'), manager.prepare('/tmp')]);
    expect(started).toHaveBeenCalledTimes(1);
  });

  it('is ready to open another once the first has finished', async () => {
    const started = vi.fn();
    startupMock.mockImplementation(async () => {
      started();
      return { query: () => makeFakeQuery([]) };
    });
    const manager = new SessionManager();
    await manager.prepare('/tmp');
    manager.close();
    await manager.prepare('/tmp');
    expect(started).toHaveBeenCalledTimes(2);
  });

  it('starts over when asked for a different folder', async () => {
    // The reported bug, 2026-09-02: moving a tab into a worktree calls
    // prepare() with the new folder, and the guard only asked whether A
    // session existed - so the pill said worktree and the CLI went on
    // answering from the main checkout. A query takes its cwd once.
    const folders: string[] = [];
    startupMock.mockImplementation(async ({ options }: { options: { cwd: string } }) => {
      folders.push(options.cwd);
      return { query: () => makeFakeQuery([]) };
    });
    const manager = new SessionManager();
    await manager.prepare('/repo');
    await manager.prepare('/repo-worktrees/master-1');
    expect(folders).toEqual(['/repo', '/repo-worktrees/master-1']);
  });

  it('does not hand back a startup already in flight for another folder', async () => {
    // The same defect one beat earlier, where it is easier to miss: the
    // `starting ??=` memo returns the promise without looking at `cwd`, so a
    // re-root landing inside the ~1.2s pre-warm got the old folder's session.
    const folders: string[] = [];
    startupMock.mockImplementation(async ({ options }: { options: { cwd: string } }) => {
      folders.push(options.cwd);
      await new Promise((resolve) => setTimeout(resolve, 10));
      return { query: () => makeFakeQuery([]) };
    });
    const manager = new SessionManager();
    const warming = manager.prepare('/repo');
    await manager.prepare('/repo-worktrees/master-1');
    await warming;
    expect(folders).toEqual(['/repo', '/repo-worktrees/master-1']);
  });

  it('tears down a session that was closed while it was still starting', async () => {
    // close() reads activeQuery synchronously, and while startup() is being
    // awaited there is not one yet - so a tab closed inside that window closed
    // nothing, and the CLI the pre-warm went on to start belonged to a manager
    // nobody owned, with no path back: consume()'s finally only runs when the
    // stream ends, and the input queue keeps it open. The panel warms up from
    // its own constructor and startup() takes about 1.2s, so this is the
    // ordinary case rather than a narrow race.
    const warm = warmQuery();
    startupMock.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      return { query: () => warm };
    });
    const manager = new SessionManager();
    const opening = manager.prepare('/tmp');
    manager.close();
    await opening;

    expect(warm.close).toHaveBeenCalledTimes(1);
    expect(manager.hasActiveSession()).toBe(false);
    // And its input queue with it: a session nobody owns must not still be
    // reachable to feed.
    expect(() => manager.sendMessage('anyone there?')).toThrow();
  });

  it('closes and settles without starting a session of its own', async () => {
    // What a reopen runs before it starts the resumed session. It used to be
    // prepare() then close(), and with nothing open that STARTED a CLI for
    // the next line to close: two processes for every reopened tab.
    startupMock.mockReset();
    const manager = new SessionManager();
    await manager.closeAndSettle();
    expect(startupMock).not.toHaveBeenCalled();
    expect(manager.hasActiveSession()).toBe(false);
  });

  it('keeps the session a first message started while the pre-warm was still coming up', async () => {
    // Typed within a second of the tab opening, or of a sign-in starting it
    // over. The pre-warm landed second and took the session's place, so the
    // answer came from a CLI nobody was listening to any more.
    let up: () => void = () => undefined;
    const warm = warmQuery();
    startupMock.mockReset();
    startupMock.mockImplementation(
      () => new Promise((resolve) => (up = () => resolve({ query: () => warm })))
    );
    queryMock.mockReturnValue(makeLiveQuery());
    const manager = new SessionManager();
    const received: unknown[] = [];
    manager.on('ended', () => received.push('ended'));
    const preparing = manager.prepare('/tmp');
    manager.start('hi', '/tmp');
    up();
    await preparing;

    expect(warm.close).toHaveBeenCalledTimes(1);
    expect(manager.hasActiveSession()).toBe(true);
    expect(received).toEqual([]);
    expect((await firstSentMessage()).uuid).toBeDefined();
  });

  it('lets a start in flight tear itself down, so the next start is the only session', async () => {
    // The wait is the point: prepare() memoises the start in flight, so
    // without it the resumed start would join the one being torn down and
    // the tab would be left with no session at all.
    const first = warmQuery();
    const second = warmQuery();
    const handed = [first, second];
    startupMock.mockReset();
    startupMock.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      return { query: () => handed.shift() };
    });
    const manager = new SessionManager();
    void manager.prepare('/tmp');
    await manager.closeAndSettle();
    expect(first.close).toHaveBeenCalledTimes(1);
    expect(manager.hasActiveSession()).toBe(false);

    await manager.prepare('/tmp');
    expect(startupMock).toHaveBeenCalledTimes(2);
    expect(manager.hasActiveSession()).toBe(true);
    expect(second.close).not.toHaveBeenCalled();
  });
});

/**
 * The plan's rate-limit windows, and the reason they are asked for at
 * warm-up rather than only after a turn.
 *
 * They are an ACCOUNT fact, not a session one - measured 2026-08-26 by
 * `scripts/probe-plan-limits-warm.mjs`, which asked on a session that had
 * been warmed and never used: it answered in 2.2s with
 * `rate_limits_available: true` and both windows, and the same two figures
 * came back unchanged after a turn. So a turn reveals
 * nothing here, and waiting for one only keeps a filled-in number off the
 * screen.
 */
const USAGE_METHOD = 'usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET';

/**
 * A warmed query whose stream stays OPEN, which is the state this feature is
 * about: `prepare()` starts the CLI and sends nothing, so nothing arrives
 * until the user types.
 *
 * It matters that the iterator never returns. `makeFakeQuery([])` ends
 * immediately, and `consume()` then tears the session down in its `finally`
 * and clears `activeQuery` - so every control request answers undefined, for
 * a reason no live session ever has.
 */
function warmQuery(extra: Record<string | symbol, unknown> = {}) {
  return {
    async *[Symbol.asyncIterator]() {
      await new Promise(() => {});
    },
    close: vi.fn(),
    interrupt: vi.fn(),
    setModel: vi.fn(),
    setPermissionMode: vi.fn().mockResolvedValue(undefined),
    applyFlagSettings: vi.fn(),
    ...extra,
  };
}

/** That, answering the usage control request however the test says. */
function queryAnsweringUsage(answer: unknown) {
  return warmQuery({
    [USAGE_METHOD]: vi.fn(async () => {
      if (answer instanceof Error) {
        throw answer;
      }
      return answer;
    }),
  });
}

describe('the plan rate-limit windows', () => {
  beforeEach(() => {
    startupMock.mockReset();
    resolveClaudeExecutableMock.mockReturnValue('/fake/claude');
  });

  /** Warm a manager whose live query answers with `answer`. */
  async function warmed(answer: unknown) {
    startupMock.mockImplementation(async () => ({ query: () => queryAnsweringUsage(answer) }));
    const manager = new SessionManager();
    await manager.prepare('/tmp');
    return manager;
  }

  it('narrows the two windows the panel shows, before any turn has run', async () => {
    // The shape the CLI answers in, with made-up values.
    const manager = await warmed({
      subscription_type: 'max',
      rate_limits_available: true,
      rate_limits: {
        five_hour: { utilization: 10, resets_at: '2026-01-01T12:00:00.000000+00:00' },
        seven_day: { utilization: 40, resets_at: '2026-01-05T12:00:00.000000+00:00' },
        seven_day_opus: null,
        model_scoped: [{ display_name: 'Fable', utilization: 2, resets_at: null }],
      },
    });

    expect(await manager.readPlanLimits()).toEqual({
      available: true,
      fiveHour: { utilization: 10, resetsAt: '2026-01-01T12:00:00.000000+00:00' },
      sevenDay: { utilization: 40, resetsAt: '2026-01-05T12:00:00.000000+00:00' },
    });
  });

  it('reports a session plan limits do not apply to, rather than zeros', async () => {
    // API key, Bedrock, Vertex. A 0% window would read as "plenty left",
    // which is a wrong answer rather than a missing one.
    const manager = await warmed({
      subscription_type: null,
      rate_limits_available: false,
      rate_limits: null,
    });

    expect(await manager.readPlanLimits()).toEqual({
      available: false,
      fiveHour: null,
      sevenDay: null,
    });
  });

  it('answers null for a window the CLI did not send at all', async () => {
    const manager = await warmed({
      rate_limits_available: true,
      rate_limits: { five_hour: { utilization: 40, resets_at: null } },
    });

    const limits = await manager.readPlanLimits();
    expect(limits?.fiveHour).toEqual({ utilization: 40, resetsAt: null });
    expect(limits?.sevenDay).toBeNull();
  });

  it('says nothing rather than guessing when there is no session yet', async () => {
    const manager = new SessionManager();
    expect(await manager.readPlanLimits()).toBeUndefined();
  });

  it('says nothing when the CLI is too old to answer', async () => {
    const manager = await warmed(new Error('unknown control request: get_usage'));
    expect(await manager.readPlanLimits()).toBeUndefined();
  });

  it('says nothing when the SDK build has no such method', async () => {
    // The name promises it will be renamed when the API stabilises, so the
    // method going missing is a real future case rather than a hypothetical.
    // A live session that simply lacks it, so this cannot pass by way of
    // there being no session at all.
    startupMock.mockImplementation(async () => ({ query: () => warmQuery() }));
    const manager = new SessionManager();
    await manager.prepare('/tmp');
    expect(manager.hasActiveSession()).toBe(true);
    expect(await manager.readPlanLimits()).toBeUndefined();
  });

  it('is asked for when the tab opens, not only after a turn', async () => {
    // `warmUp()` needs a real VS Code window, so the wiring is read from
    // source - the same guard shape settingsSwitches.test.ts uses for what it
    // cannot render. The point of the whole change is that this call sits
    // beside the other two warm-up control requests.
    const panel = readFileSync(
      path.join(__dirname, '..', 'src', 'sessionPanel', 'index.ts'),
      'utf8'
    );
    const warmUp = panel.slice(panel.indexOf('private async warmUp('));
    expect(warmUp.slice(0, warmUp.indexOf('\n  }'))).toContain('publishPlanLimits()');
    // And no context reading: a fresh session's window is not settled before
    // its first turn, so it drew 1M and then jumped (see the comment there).
    expect(warmUp.slice(0, warmUp.indexOf('\n  }'))).not.toContain('publishContextUsage(');
  });
});

/**
 * Remote Control, hosted by the CLI under its own login.
 *
 * The manager owns it because only the manager knows when a CLI comes and
 * goes - a window reload, a tab moved to another conversation and a crashed
 * process each replace it, and the claude.ai session has to follow. See
 * `remoteControl.ts` for the measurement behind all of it.
 */
describe('Remote Control, hosted by the CLI', () => {
  beforeEach(() => {
    queryMock.mockReset();
    resolveClaudeExecutableMock.mockReset();
    resolveClaudeExecutableMock.mockReturnValue('/fake/claude');
  });

  const hosting = (sessionId = 'cse_1') =>
    Object.assign(makeLiveQuery(), {
      enableRemoteControl: vi.fn().mockResolvedValue({ bridge_session_id: sessionId }),
    });

  it('asks the CLI to echo what it is sent, so a phone prompt can be drawn', () => {
    queryMock.mockReturnValue(makeFakeQuery([]));
    new SessionManager().start('hi', '/tmp');
    expect(queryMock.mock.calls[0][0].options.extraArgs).toMatchObject({
      'replay-user-messages': null,
    });
  });

  /**
   * A query whose frames the test hands over one at a time, AFTER whatever it
   * needed to set up - the remote switch, a send whose uuid an echo must carry.
   */
  function streaming(sessionId = 'cse_1') {
    const frames = new AsyncMessageQueue<unknown>();
    const fake = Object.assign(makeFakeQuery([]), {
      enableRemoteControl: vi.fn().mockResolvedValue({ bridge_session_id: sessionId }),
      [Symbol.asyncIterator]: () => frames[Symbol.asyncIterator](),
    });
    return {
      fake,
      push: (...more: unknown[]) => more.forEach((frame) => frames.push(frame)),
      end: () => frames.close(),
    };
  }

  const phone = {
    type: 'user',
    message: { role: 'user', content: 'скажи привет' },
    parent_tool_use_id: null,
    uuid: 'from-phone',
    isReplay: true,
    origin: { kind: 'human' },
  };

  it('draws a message typed on the phone, and never the echo of its own', async () => {
    const { fake, push, end } = streaming();
    queryMock.mockReturnValue(fake);
    const manager = new SessionManager();
    const received: unknown[] = [];
    const prompts: unknown[] = [];
    manager.on('message', (message) => received.push(message));
    manager.on('remotePrompt', (prompt) => prompts.push(prompt));
    const ended = new Promise<void>((resolve) => manager.on('ended', resolve));
    manager.start('hi', '/tmp', [], undefined, undefined, true);
    const { uuid } = await firstSentMessage();
    // The panel's own send coming back: its uuid, and since SDK 0.3.346 the
    // human origin it was stamped with, so only the uuid can say it is ours.
    push({ ...phone, uuid, message: { role: 'user', content: 'hi' } }, phone, { type: 'result' });
    end();
    await ended;

    expect(prompts).toEqual([{ text: 'скажи привет', images: [] }]);
    expect(received).toEqual([{ type: 'result' }]);
  });

  // Measured 2026-10-13 WITHOUT the flag: `/compact` ends with this frame,
  // marked as a replay by the CLI itself. It was drawn before the flag and has
  // to stay drawn.
  it('passes on a notice the CLI marks as a replay of its own', async () => {
    const notice = {
      type: 'user',
      message: { role: 'user', content: '<local-command-stdout>Compacted </local-command-stdout>' },
      parent_tool_use_id: null,
      uuid: 'minted-by-the-cli',
      isReplay: true,
    };
    queryMock.mockReturnValue(makeFakeQuery([notice]));
    const manager = new SessionManager();
    const received: unknown[] = [];
    manager.on('message', (message) => received.push(message));
    const ended = new Promise<void>((resolve) => manager.on('ended', resolve));
    manager.start('/compact', '/tmp');
    await ended;

    expect(received).toEqual([notice]);
  });

  it('hosts it on the running CLI when switched on', async () => {
    const fake = hosting();
    queryMock.mockReturnValue(fake);
    const manager = new SessionManager();
    const statuses: unknown[] = [];
    manager.on('remote', (status) => statuses.push(status));
    manager.start('hi', '/tmp');
    await manager.setRemote(true, 'Fix the upload spike');

    expect(fake.enableRemoteControl).toHaveBeenCalledWith(true, 'Fix the upload spike');
    expect(statuses[statuses.length - 1]).toEqual({ state: 'connected', sessionId: 'cse_1' });
  });

  it('brings it back on the next CLI when the tab moves to another conversation', async () => {
    const first = hosting();
    const second = hosting();
    queryMock.mockReturnValueOnce(first).mockReturnValueOnce(second);
    const manager = new SessionManager();
    manager.start('hi', '/tmp');
    await manager.setRemote(true, 'Fix the upload spike');

    manager.close();
    manager.start('again', '/tmp');

    await vi.waitFor(() =>
      expect(second.enableRemoteControl).toHaveBeenCalledWith(true, 'Fix the upload spike', {
        reattachSessionId: 'cse_1',
      })
    );
  });

  /** A session with Remote on, and a way to hand it frames. */
  async function remoteSession() {
    const stream = streaming();
    queryMock.mockReturnValue(stream.fake);
    const manager = new SessionManager();
    manager.applySettings({ permissionMode: 'acceptEdits' });
    manager.start('hi', '/tmp');
    await manager.setRemote(true, 'Fix the upload spike');
    return { manager, ...stream };
  }

  // `scripts/probe-auto-mode-start.mjs`, 2026-12-29: where auto mode is not to
  // be had a session asked for it reports `default`, the CLI's strictest mode.
  describe('a session that is not given auto mode', () => {
    const settled = () => new Promise((resolve) => setTimeout(resolve, 5));
    async function autoSession(remote = false) {
      const stream = streaming();
      queryMock.mockReturnValue(stream.fake);
      const manager = new SessionManager();
      manager.start('hi', '/tmp');
      if (remote) {
        await manager.setRemote(true, 'Fix the upload spike');
      }
      const refused = vi.fn();
      manager.on('settingRefused', refused);
      return { manager, refused, ...stream };
    }
    const unavailable = new Error('Cannot set permission mode to auto: auto mode unavailable for this model');
    const init = (permissionMode: string) => ({ type: 'system', subtype: 'init', permissionMode });

    it.each([
      ['refuses it', () => Promise.reject(unavailable)],
      ['answers with its own mode', () => Promise.resolve({ mode: 'default' })],
    ])('asks for commands when the CLI %s, shows that, and says nothing', async (_, answer) => {
      const { manager, fake, push, refused } = await autoSession();
      fake.setPermissionMode.mockImplementation((mode: string) => (mode === 'auto' ? answer() : Promise.resolve({ mode })));
      push(init('default'));

      await vi.waitFor(() => expect(manager.getSettings().permissionMode).toBe('acceptEdits'));
      expect(fake.setPermissionMode.mock.calls.map(([mode]: [string]) => mode)).toEqual(['auto', 'acceptEdits']);
      expect(refused).not.toHaveBeenCalled();
      // The next session tries again: it may be on another model.
      expect(manager.getRememberedSettings().permissionMode).toBe('auto');
      // And this one is not asked over and over.
      push(init('default'), init('acceptEdits'));
      await settled();
      expect(fake.setPermissionMode).toHaveBeenCalledTimes(2);
    });

    it('is put back into it when it can be, as after a plan was agreed', async () => {
      const { manager, fake, push } = await autoSession();
      fake.setPermissionMode.mockResolvedValue({ mode: 'auto' });
      push(init('auto'), { type: 'system', subtype: 'status', status: null, permissionMode: 'default' });

      await vi.waitFor(() => expect(fake.setPermissionMode).toHaveBeenCalledWith('auto'));
      await settled();
      expect(fake.setPermissionMode).toHaveBeenCalledTimes(1);
      expect(manager.getSettings().permissionMode).toBe('auto');
    });

    // Found by the security review of 581ddd7: turning Remote off put the
    // session back into auto on its next frame.
    it('is left where the phone put it, also once Remote is off again', async () => {
      const { manager, fake, push } = await autoSession(true);
      push(init('auto'), init('default'));
      await vi.waitFor(() => expect(manager.getSettings().permissionMode).toBe('acceptEdits'));
      await manager.setRemote(false);
      push(init('default'));
      await settled();
      expect(fake.setPermissionMode).not.toHaveBeenCalled();
      expect(manager.getRememberedSettings().permissionMode).toBe('auto');

      fake.setPermissionMode.mockResolvedValue({ mode: 'auto' });
      manager.setPermissionMode('auto');
      expect(fake.setPermissionMode).toHaveBeenCalledWith('auto');
    });

    // Found by the review of 0.8.21: nothing had said a mode yet, so this was
    // read as "auto was not given" and asked for again.
    it('is left where the phone put it before the first message', async () => {
      const { manager, fake, push } = await autoSession(true);
      push(init('default'), init('default'));
      await vi.waitFor(() => expect(manager.getSettings().permissionMode).toBe('acceptEdits'));
      await settled();
      expect(fake.setPermissionMode).not.toHaveBeenCalled();
      expect(manager.getRememberedSettings().permissionMode).toBe('auto');
    });

    it('goes back to the phone’s Manual when "Allow everything" from there is undone', async () => {
      const { manager, fake, push, refused } = await autoSession(true);
      fake.setPermissionMode.mockImplementation((mode: string) => Promise.resolve({ mode }));
      push(init('auto'), init('default'), init('bypassPermissions'));
      await vi.waitFor(() => expect(refused).toHaveBeenCalledTimes(1));
      expect(fake.setPermissionMode.mock.calls).toEqual([['default']]);
      push(init('default'));
      await settled();
      expect(fake.setPermissionMode).toHaveBeenCalledTimes(1);
      expect(manager.getSettings().permissionMode).toBe('acceptEdits');
    });

    it('knows auto from the answer to a switch too, before any frame says so', async () => {
      const { manager, fake, push } = await autoSession(true);
      fake.setPermissionMode.mockImplementation((mode: string) => Promise.resolve({ mode }));
      manager.setPermissionMode('dontAsk');
      manager.setPermissionMode('auto');
      await settled();
      fake.setPermissionMode.mockClear();
      push(init('default'));
      await settled();
      expect(fake.setPermissionMode).not.toHaveBeenCalled();
      expect(manager.getSettings().permissionMode).toBe('acceptEdits');
    });

    it('is told so when Auto was picked by hand, and stays in the mode it was in', async () => {
      const { manager, fake, refused } = await autoSession();
      fake.setPermissionMode.mockImplementation((mode: string) => (mode === 'auto' ? Promise.reject(unavailable) : Promise.resolve({ mode })));
      manager.setPermissionMode('acceptEdits');
      manager.setPermissionMode('auto');

      await vi.waitFor(() => expect(refused).toHaveBeenCalledTimes(1));
      expect(refused.mock.calls[0][0].message).toBe(NO_AUTO_MESSAGE);
      expect(manager.getSettings().permissionMode).toBe('acceptEdits');
    });
  });

  // Measured 2026-12-29: agreed, a plan leaves the CLI in its own `default`,
  // and "Allow everything" asked about every command from there on.
  describe('after a plan was agreed', () => {
    const inManual = { type: 'system', subtype: 'status', status: null, permissionMode: 'default' };
    async function planned(permissionMode: 'acceptEdits' | 'dontAsk' | 'auto' | 'bypassPermissions') {
      const { fake, push } = streaming();
      queryMock.mockReturnValue(fake);
      fake.setPermissionMode.mockImplementation((mode: string) => Promise.resolve({ mode }));
      const manager = new SessionManager();
      manager.applySettings({ permissionMode, planFirst: true });
      const proposed = new Promise<{ requestId: string }>((resolve) => manager.on('planProposal', resolve as never));
      manager.start('hi', '/tmp');
      const { options } = queryMock.mock.calls[queryMock.mock.calls.length - 1][0];
      void options.canUseTool('ExitPlanMode', { plan: 'Do it.' }, { signal: new AbortController().signal, toolUseID: 'p', requestId: 'p' });
      manager.resolvePlanProposal((await proposed).requestId, true);
      return { manager, fake, push };
    }

    it.each(['acceptEdits', 'dontAsk', 'auto', 'bypassPermissions'] as const)('is put back into %s', async (mode) => {
      const { manager, fake, push } = await planned(mode);
      push(inManual);
      await vi.waitFor(() => expect(fake.setPermissionMode).toHaveBeenCalledWith(mode));
      expect(manager.getSettings()).toMatchObject({ permissionMode: mode, planFirst: false });
    });

    // The same report later on is the phone's choice of Manual, the narrower mode.
    it('is put back once, and not whenever that mode is seen', async () => {
      const { fake, push } = await planned('bypassPermissions');
      push(inManual);
      await vi.waitFor(() => expect(fake.setPermissionMode).toHaveBeenCalledTimes(1));
      await new Promise((resolve) => setTimeout(resolve, 5));
      push(inManual);
      await new Promise((resolve) => setTimeout(resolve, 5));
      expect(fake.setPermissionMode).toHaveBeenCalledTimes(1);
    });
  });

  // Found by the security review of 968a409: Claude can enter plan mode by
  // itself, and agreeing that plan gave back a wider mode than the phone chose.
  it.each(['acceptEdits', 'bypassPermissions'] as const)('keeps the phone’s Manual over %s, through a plan too, until a mode is picked here', async (mode) => {
    const { manager, fake, push } = await remoteSession();
    fake.setPermissionMode.mockImplementation((asked: string) => Promise.resolve({ mode: asked }));
    manager.setPermissionMode(mode);
    await new Promise((resolve) => setTimeout(resolve, 5));
    fake.setPermissionMode.mockClear();
    const init = (permissionMode: string) => ({ type: 'system', subtype: 'init', permissionMode });
    push(init(mode), init('default'));
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(manager.getSettings().permissionMode).toBe('acceptEdits');

    push(init('plan'));
    const proposed = new Promise<{ requestId: string }>((resolve) => manager.on('planProposal', resolve as never));
    const { options } = queryMock.mock.calls[queryMock.mock.calls.length - 1][0];
    await new Promise((resolve) => setTimeout(resolve, 5));
    void options.canUseTool('ExitPlanMode', { plan: 'Do it.' }, { signal: new AbortController().signal, toolUseID: 'p', requestId: 'p' });
    manager.resolvePlanProposal((await proposed).requestId, true);
    push(init('default'));
    await manager.setRemote(false);
    push(init('default'));
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(fake.setPermissionMode).not.toHaveBeenCalled();

    // The one the menu already shows counts as a pick as well.
    manager.setPermissionMode('acceptEdits');
    expect(fake.setPermissionMode).toHaveBeenCalledWith('acceptEdits');
  });

  // And of c0e8340: the same choice made while Plan was on was not kept at all.
  it.each(['acceptEdits', 'auto', 'bypassPermissions'] as const)('keeps the phone’s Manual chosen under a plan over %s', async (mode) => {
    const { manager, fake, push } = await remoteSession();
    fake.setPermissionMode.mockImplementation((asked: string) => Promise.resolve({ mode: asked }));
    const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
    manager.applySettings({ permissionMode: mode, planFirst: true });
    await settle();
    fake.setPermissionMode.mockClear();
    const init = (permissionMode: string) => ({ type: 'system', subtype: 'init', permissionMode });
    push(init('plan'), init('default'), init('default'));
    await settle();
    expect(manager.getSettings()).toMatchObject({ permissionMode: 'acceptEdits', planFirst: false });
    expect(manager.getRememberedSettings()).toMatchObject({ permissionMode: mode, planFirst: false });

    // A plan of Claude's own, agreed here, does not widen it either.
    push(init('plan'));
    const proposed = new Promise<{ requestId: string }>((resolve) => manager.on('planProposal', resolve as never));
    const { options } = queryMock.mock.calls[queryMock.mock.calls.length - 1][0];
    await settle();
    void options.canUseTool('ExitPlanMode', { plan: 'Do it.' }, { signal: new AbortController().signal, toolUseID: 'p', requestId: 'p' });
    manager.resolvePlanProposal((await proposed).requestId, true);
    push(init('default'));
    await settle();
    expect(fake.setPermissionMode).not.toHaveBeenCalled();
  });

  it('is left in the plan while there is one', async () => {
    const { fake, push } = streaming();
    queryMock.mockReturnValue(fake);
    const manager = new SessionManager();
    manager.applySettings({ planFirst: true });
    manager.start('hi', '/tmp');
    push({ type: 'system', subtype: 'status', status: null, permissionMode: 'default' });
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(fake.setPermissionMode).not.toHaveBeenCalled();
  });

  it('follows a mode chosen on the phone, and says so', async () => {
    const { manager, push } = await remoteSession();
    const shown = vi.fn();
    manager.on('modeInForce', shown);
    push({ type: 'system', subtype: 'init', permissionMode: 'dontAsk' });

    await vi.waitFor(() => expect(manager.getSettings().permissionMode).toBe('dontAsk'));
    expect(shown).toHaveBeenCalled();
  });

  // A plan approved on the phone is answered by the CLI, so the panel's own
  // card is withdrawn rather than answered and the side effect that used to
  // run on approval never does. The mode the CLI reports next is the evidence.
  it('takes plan-first off when the plan was approved on the phone', async () => {
    const { manager, push } = await remoteSession();
    manager.applySettings({ planFirst: true });
    // The switch into plan mode is answered long before a plan is approved.
    await new Promise((resolve) => setTimeout(resolve, 0));
    push({ type: 'system', subtype: 'init', permissionMode: 'acceptEdits' });

    await vi.waitFor(() => expect(manager.getSettings().planFirst).toBe(false));
  });

  // Found by /code-review 2026-10-13: leaving plan-first emitted `settings`,
  // which stores everything - so the phone's mode was remembered with it.
  it('remembers leaving plan-first, but not the mode the phone left it for', async () => {
    const { manager, push } = await remoteSession();
    manager.applySettings({ permissionMode: 'dontAsk', planFirst: true });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const stored: unknown[] = [];
    manager.on('settings', () => stored.push({ ...manager.getSettings() }));
    push({ type: 'system', subtype: 'init', permissionMode: 'acceptEdits' });

    await vi.waitFor(() => expect(manager.getSettings().permissionMode).toBe('acceptEdits'));
    expect(stored).toEqual([expect.objectContaining({ permissionMode: 'dontAsk', planFirst: false })]);
  });

  it('saves the panel\'s own mode, not the one chosen on the phone', async () => {
    const { manager, push } = await remoteSession();
    push({ type: 'system', subtype: 'init', permissionMode: 'dontAsk' });

    await vi.waitFor(() => expect(manager.getSettings().permissionMode).toBe('dontAsk'));
    expect(manager.getRememberedSettings().permissionMode).toBe('acceptEdits');
  });

  it('puts bypass back when it was turned on from the phone, and says why', async () => {
    const { manager, push, fake } = await remoteSession();
    const refused = vi.fn();
    manager.on('settingRefused', refused);
    push({ type: 'system', subtype: 'status', status: null, permissionMode: 'bypassPermissions' });

    await vi.waitFor(() => expect(fake.setPermissionMode).toHaveBeenCalledWith('acceptEdits'));
    expect(manager.getSettings().permissionMode).toBe('acceptEdits');
    expect(refused).toHaveBeenCalled();
  });

  it('does not follow the CLI while a switch made here is still on its way', async () => {
    const { manager, push, fake } = await remoteSession();
    fake.setPermissionMode.mockReturnValue(new Promise(() => {}));
    manager.setPermissionMode('dontAsk');
    // A turn that started before the switch reports the mode it started in.
    push({ type: 'system', subtype: 'init', permissionMode: 'acceptEdits' }, { type: 'result' });

    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(manager.getSettings().permissionMode).toBe('dontAsk');
  });

  // Found by /code-review 2026-10-13: the wait above used to cover bypass too,
  // so the phone turning it on during a switch made here left it on.
  it('puts bypass back even while a switch made here is on its way', async () => {
    const { manager, push, fake } = await remoteSession();
    fake.setPermissionMode.mockReturnValue(new Promise(() => {}));
    manager.setPermissionMode('dontAsk');
    push({ type: 'system', subtype: 'status', status: null, permissionMode: 'bypassPermissions' });

    await vi.waitFor(() => expect(fake.setPermissionMode).toHaveBeenCalledTimes(2));
    expect(fake.setPermissionMode).toHaveBeenLastCalledWith('dontAsk');
  });

  // SDK 0.3.332: a switch resolves with the mode now in force, "not always the
  // mode asked for". Followed with Remote off too: it is the CLI answering the
  // panel, not the phone.
  async function answeredSession(answer: unknown) {
    const stream = streaming();
    queryMock.mockReturnValue(stream.fake);
    const manager = new SessionManager();
    manager.start('hi', '/tmp');
    await new Promise((resolve) => setTimeout(resolve, 0));
    stream.fake.setPermissionMode.mockResolvedValue(answer);
    return manager;
  }

  it('follows the mode a switch is answered with when it is not the one asked for', async () => {
    const manager = await answeredSession({ mode: 'acceptEdits' });
    const shown = vi.fn();
    const stored = vi.fn();
    manager.on('modeInForce', shown);
    manager.on('settings', stored);
    manager.setPermissionMode('dontAsk');

    await vi.waitFor(() => expect(manager.getSettings().permissionMode).toBe('acceptEdits'));
    expect(shown).toHaveBeenCalled();
    expect(stored).not.toHaveBeenCalled();
  });

  it('keeps the mode asked for when the answer names none, or names it', async () => {
    for (const answer of [undefined, {}, { mode: 'dontAsk' }]) {
      const manager = await answeredSession(answer);
      const shown = vi.fn();
      manager.on('modeInForce', shown);
      manager.setPermissionMode('dontAsk');
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(manager.getSettings().permissionMode).toBe('dontAsk');
      expect(shown).not.toHaveBeenCalled();
    }
  });

  // Found by the security review of the bump: this used to log and leave the
  // picker on the mode asked for, narrower than the one in force.
  it('shows bypass, and says so, when a switch away from it is answered with bypass', async () => {
    const manager = await answeredSession({ mode: 'bypassPermissions' });
    const refused = vi.fn();
    manager.on('settingRefused', refused);
    manager.setPermissionMode('dontAsk');

    await vi.waitFor(() => expect(manager.getSettings().permissionMode).toBe('bypassPermissions'));
    expect(refused).toHaveBeenCalled();
  });

  // setCompactWindow arrives from the webview uncast.
  it('takes no compaction window off its own list', () => {
    const manager = new SessionManager();
    manager.setCompactWindow('400k');
    for (const bad of [400, '50k', '99999999k', undefined]) {
      manager.setCompactWindow(bad as never);
      expect(manager.getSettings().compactWindow, String(bad)).toBe('400k');
    }
  });

  // Found by the review of 6098ac5..HEAD: the held bypass went into the
  // settings that are saved and that start the next CLI.
  it('saves, and starts the next session in, the mode picked rather than a held bypass', async () => {
    const manager = await answeredSession({ mode: 'bypassPermissions' });
    manager.setPermissionMode('dontAsk');
    await vi.waitFor(() => expect(manager.getSettings().permissionMode).toBe('bypassPermissions'));

    expect(manager.getRememberedSettings().permissionMode).toBe('dontAsk');
    manager.close();
    queryMock.mockClear();
    queryMock.mockReturnValue(streaming().fake);
    manager.start('again', '/tmp');
    expect(queryMock.mock.calls[0][0].options.permissionMode).toBe('dontAsk');
    expect(manager.getSettings().permissionMode).toBe('dontAsk');
  });

  it('keeps Plan as the pick a held bypass stands in for', async () => {
    const manager = await answeredSession({ mode: 'bypassPermissions' });
    manager.applySettings({ permissionMode: 'dontAsk', planFirst: true });
    await vi.waitFor(() => expect(manager.getSettings().permissionMode).toBe('bypassPermissions'));

    expect(manager.getRememberedSettings()).toMatchObject({ permissionMode: 'dontAsk', planFirst: true });
  });

  it('saves the mode picked, not another one the CLI answered with', async () => {
    const manager = await answeredSession({ mode: 'acceptEdits' });
    manager.setPermissionMode('dontAsk');
    await vi.waitFor(() => expect(manager.getSettings().permissionMode).toBe('acceptEdits'));

    expect(manager.getRememberedSettings().permissionMode).toBe('dontAsk');
  });

  it('remembers a refused pick for the next session, as the banner says', async () => {
    const stream = streaming();
    queryMock.mockReturnValue(stream.fake);
    const manager = new SessionManager();
    manager.start('hi', '/tmp');
    await new Promise((resolve) => setTimeout(resolve, 0));
    stream.fake.setPermissionMode.mockResolvedValue({ mode: 'bypassPermissions' });
    manager.setPermissionMode('dontAsk');
    await vi.waitFor(() => expect(manager.getSettings().permissionMode).toBe('bypassPermissions'));

    stream.fake.setPermissionMode.mockRejectedValue(new Error('closing'));
    manager.on('settingRefused', () => undefined);
    manager.setPermissionMode('acceptEdits');
    await vi.waitFor(() => expect(manager.getSettings().permissionMode).toBe('bypassPermissions'));
    expect(manager.getRememberedSettings().permissionMode).toBe('acceptEdits');
  });

  it('keeps the pick when Plan is chosen while a mode is held', async () => {
    const manager = await answeredSession({ mode: 'bypassPermissions' });
    manager.setPermissionMode('default');
    await vi.waitFor(() => expect(manager.getSettings().permissionMode).toBe('bypassPermissions'));

    manager.applySettings({ planFirst: true });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(manager.getRememberedSettings()).toMatchObject({ permissionMode: 'default', planFirst: true });
  });

  it('lets a refusal of an older pick leave a newer one alone', async () => {
    const stream = streaming();
    queryMock.mockReturnValue(stream.fake);
    const manager = new SessionManager();
    manager.start('hi', '/tmp');
    await new Promise((resolve) => setTimeout(resolve, 0));
    let refuse: (reason: unknown) => void = () => undefined;
    stream.fake.setPermissionMode
      .mockReturnValueOnce(new Promise((_, reject) => (refuse = reject)))
      .mockResolvedValueOnce({ mode: 'dontAsk' });
    manager.on('settingRefused', () => undefined);
    manager.setPermissionMode('default');
    manager.setPermissionMode('dontAsk');
    refuse(new Error('no'));
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(manager.getSettings().permissionMode).toBe('dontAsk');
  });

  it('follows no answer from a CLI it has already replaced', async () => {
    const first = streaming();
    const second = streaming();
    queryMock.mockReturnValueOnce(first.fake).mockReturnValueOnce(second.fake);
    const manager = new SessionManager();
    manager.start('hi', '/tmp');
    await new Promise((resolve) => setTimeout(resolve, 0));
    let answer: (value: unknown) => void = () => undefined;
    first.fake.setPermissionMode.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    manager.setPermissionMode('dontAsk');
    manager.close();
    manager.start('again', '/tmp');
    await new Promise((resolve) => setTimeout(resolve, 0));
    answer({ mode: 'acceptEdits' });
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(manager.getSettings().permissionMode).toBe('dontAsk');
  });

  it('follows nothing while Remote is off', async () => {
    const { fake, push, end } = streaming();
    queryMock.mockReturnValue(fake);
    const manager = new SessionManager();
    manager.applySettings({ planFirst: true, permissionMode: 'acceptEdits' });
    const ended = new Promise<void>((resolve) => manager.on('ended', resolve));
    manager.start('hi', '/tmp');
    push({ type: 'system', subtype: 'init', permissionMode: 'dontAsk' });
    end();
    await ended;

    expect(manager.getSettings()).toMatchObject({ permissionMode: 'acceptEdits', planFirst: true });
  });

  it('ignores what a CLI it has already replaced still says about the bridge', async () => {
    const first = streaming();
    const second = streaming();
    queryMock.mockReturnValueOnce(first.fake).mockReturnValueOnce(second.fake);
    const manager = new SessionManager();
    const statuses: { state: string }[] = [];
    manager.on('remote', (status) => statuses.push(status));
    manager.start('hi', '/tmp');
    await manager.setRemote(true, 'Fix the upload spike');
    manager.close();
    manager.start('again', '/tmp');
    await vi.waitFor(() => expect(statuses[statuses.length - 1].state).toBe('connected'));
    expect(second.fake.enableRemoteControl).toHaveBeenCalled();

    first.push({ type: 'system', subtype: 'bridge_state', state: 'failed', detail: 'old CLI going away' });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(statuses[statuses.length - 1].state).toBe('connected');
  });

  // A switch made while the pre-warm CLI is still starting reached nothing:
  // the options were already built, and there was no query yet to tell.
  it('hands a mode chosen during the pre-warm to the CLI once it is up', async () => {
    let started: () => void = () => undefined;
    const warm = warmQuery();
    startupMock.mockImplementation(
      () => new Promise((resolve) => (started = () => resolve({ query: () => warm })))
    );
    const manager = new SessionManager();
    const preparing = manager.prepare('/tmp');
    manager.setPermissionMode('dontAsk');
    started();
    await preparing;

    expect(warm.setPermissionMode).toHaveBeenCalledWith('dontAsk');
  });

  // The same gap for the two other things a picker sets, found by /simplify
  // beside the one above: the options had already read them, and the first
  // init's model reconcile then wrote the old model back over the pick.
  it('hands a model and an effort chosen during the pre-warm to the CLI once it is up', async () => {
    let started: () => void = () => undefined;
    const warm = warmQuery();
    startupMock.mockImplementation(
      () => new Promise((resolve) => (started = () => resolve({ query: () => warm })))
    );
    const manager = new SessionManager();
    const preparing = manager.prepare('/tmp');
    manager.setModel('opus');
    manager.setEffort('low');
    started();
    await preparing;

    expect(warm.setModel).toHaveBeenCalledWith('opus');
    expect(warm.applyFlagSettings).toHaveBeenCalledWith(expect.objectContaining({ effortLevel: 'low' }));
  });

  it('says whether anybody was signed in when it started, and no when it cannot tell', async () => {
    const manager = new SessionManager();
    expect(await manager.startedSignedOut()).toBe(false);

    const warm = { ...warmQuery(), accountInfo: vi.fn() };
    startupMock.mockImplementation(async () => ({ query: () => warm }));
    await manager.prepare('/tmp');
    warm.accountInfo.mockResolvedValue({ tokenSource: 'none', apiProvider: 'firstParty' });
    expect(await manager.startedSignedOut()).toBe(true);
    warm.accountInfo.mockRejectedValue(new Error('closed'));
    expect(await manager.startedSignedOut()).toBe(false);
  });

  it('sends nothing after the pre-warm when nothing changed during it', async () => {
    const warm = warmQuery();
    startupMock.mockImplementation(async () => ({ query: () => warm }));
    const manager = new SessionManager();
    await manager.prepare('/tmp');

    expect(warm.setModel).not.toHaveBeenCalled();
    expect(warm.applyFlagSettings).not.toHaveBeenCalled();
    expect(warm.setPermissionMode).not.toHaveBeenCalled();
  });
});

describe('the guide behind "What can Chatty do?"', () => {
  beforeEach(() => {
    queryMock.mockReset();
    resolveClaudeExecutableMock.mockReset();
    resolveClaudeExecutableMock.mockReturnValue('/fake/claude');
  });

  function appendOf(call: number): string | undefined {
    const { options } = queryMock.mock.calls[call][0] as {
      options: { systemPrompt?: { append?: string } };
    };
    return options.systemPrompt?.append;
  }

  it('reaches the system prompt of the session started after it is set', () => {
    queryMock.mockReturnValue(makeFakeQuery([]));
    const manager = new SessionManager('', undefined, () => ({
      loadMemory: false,
      memoryBudget: 0,
      excludeInstructions: [],
    }));
    manager.applySettings(serverSwitches(false));
    manager.restartWithGuide('THE GUIDE');
    manager.start('What can Chatty do?', '/tmp');
    expect(appendOf(0)).toBe('THE GUIDE');
  });

  it('is gone after close, so it cannot leak into the next session', () => {
    // `restartWithGuide` closes first, then sets it: close is what empties it.
    queryMock.mockReturnValue(makeFakeQuery([]));
    const manager = new SessionManager('', undefined, () => ({
      loadMemory: false,
      memoryBudget: 0,
      excludeInstructions: [],
    }));
    manager.applySettings(serverSwitches(false));
    manager.restartWithGuide('THE GUIDE');
    manager.start('What can Chatty do?', '/tmp');
    manager.close();
    manager.start('hi', '/tmp');
    expect(appendOf(1)).toBeUndefined();
  });
});

describe('the /mcp card', () => {
  beforeEach(() => {
    startupMock.mockReset();
    resolveClaudeExecutableMock.mockReturnValue('/fake/claude');
  });

  const SERVERS = [
    {
      name: 'docs',
      status: 'connected',
      source: 'user',
      config: { type: 'http', url: 'https://example.test', headers: { Authorization: 'Bearer secret' } },
      tools: [{ name: 'search' }],
    },
    { name: 'reports', status: 'failed', source: 'project', error: 'Connection closed' },
  ];

  it('reads the servers off the warm session before anything is typed, config left behind', async () => {
    const live = warmQuery({ mcpServerStatus: vi.fn(async () => SERVERS) });
    startupMock.mockImplementation(async () => ({ query: () => live }));
    const manager = new SessionManager();
    await manager.prepare('/tmp');

    const reading = await manager.mcpServers();

    expect(reading.servers?.map((row) => [row.name, row.status])).toEqual([
      ['docs', 'connected'],
      ['reports', 'failed'],
    ]);
    expect(JSON.stringify(reading)).not.toContain('secret');
  });

  it('waits for a session that is still starting rather than answering nothing', async () => {
    const live = warmQuery({ mcpServerStatus: vi.fn(async () => SERVERS) });
    let finishStartup: () => void = () => {};
    startupMock.mockImplementation(
      () => new Promise((resolve) => (finishStartup = () => resolve({ query: () => live })))
    );
    const manager = new SessionManager();
    void manager.prepare('/tmp');

    const asked = manager.mcpServers();
    finishStartup();

    expect((await asked).servers).toHaveLength(2);
  });

  it('says so on the card when there is no session to ask', async () => {
    const reading = await new SessionManager().mcpServers();
    expect(reading.servers).toBeUndefined();
    expect(reading.error).toBeTruthy();
  });

  it('carries the reason when the session cannot answer', async () => {
    const live = warmQuery({
      mcpServerStatus: vi.fn(async () => {
        throw new Error('control request timed out');
      }),
    });
    startupMock.mockImplementation(async () => ({ query: () => live }));
    const manager = new SessionManager();
    await manager.prepare('/tmp');

    expect((await manager.mcpServers()).error).toContain('control request timed out');
  });

  it('reconnects and toggles a server by name through the live session', async () => {
    const reconnectMcpServer = vi.fn(async () => {});
    const toggleMcpServer = vi.fn(async () => {});
    const live = warmQuery({ reconnectMcpServer, toggleMcpServer });
    startupMock.mockImplementation(async () => ({ query: () => live }));
    const manager = new SessionManager();
    await manager.prepare('/tmp');

    await manager.reconnectMcp('reports');
    await manager.toggleMcp('docs', false);

    expect(reconnectMcpServer).toHaveBeenCalledWith('reports');
    expect(toggleMcpServer).toHaveBeenCalledWith('docs', false);
  });

  /**
   * The card shows no buttons on them, and the host does not rely on that:
   * turning one off is saved for the folder, and would take a feature of the
   * panel away in every later session there.
   */
  it('refuses to reconnect or turn off one of the panel own servers', async () => {
    const toggleMcpServer = vi.fn(async () => {});
    const reconnectMcpServer = vi.fn(async () => {});
    const live = warmQuery({ toggleMcpServer, reconnectMcpServer });
    startupMock.mockImplementation(async () => ({ query: () => live }));
    const manager = new SessionManager();
    await manager.prepare('/tmp');

    // Two the session registered. Not `terminals`: with no VS Code window
    // behind this test it is not built, so a server by that name is not ours.
    await expect(manager.toggleMcp('companion', false)).rejects.toThrow();
    await expect(manager.reconnectMcp('preview')).rejects.toThrow();
    expect(toggleMcpServer).not.toHaveBeenCalled();
    expect(reconnectMcpServer).not.toHaveBeenCalled();
  });

  it('leaves a project server alone that shares a name with a panel server switched off', async () => {
    // The names are ordinary words. With File previews off there is no
    // in-process `preview`, so a project's own `preview` is the user's to
    // reconnect, and on a CLI that predates `source` it is not marked ours.
    const reconnectMcpServer = vi.fn(async () => {});
    const mcpServerStatus = vi.fn(async () => [
      { name: 'preview', status: 'failed', scope: 'project' },
      { name: 'companion', status: 'connected', scope: 'dynamic' },
    ]);
    const live = warmQuery({ reconnectMcpServer, mcpServerStatus });
    startupMock.mockImplementation(async () => ({ query: () => live }));
    const manager = new SessionManager();
    manager.applySettings({ filePreviews: false });
    await manager.prepare('/tmp');

    await manager.reconnectMcp('preview');
    expect(reconnectMcpServer).toHaveBeenCalledWith('preview');
    const rows = (await manager.mcpServers()).servers ?? [];
    expect(rows.find((row) => row.name === 'preview')?.source).toBe('project');
    expect(rows.find((row) => row.name === 'companion')?.source).toBe('sdk');
  });

  it('refuses a button press with no session, rather than doing nothing silently', async () => {
    await expect(new SessionManager().reconnectMcp('reports')).rejects.toThrow();
    await expect(new SessionManager().toggleMcp('docs', true)).rejects.toThrow();
  });
});

describe('fast mode', () => {
  beforeEach(() => {
    queryMock.mockReset();
    startupMock.mockReset();
    resolveClaudeExecutableMock.mockReset();
    resolveClaudeExecutableMock.mockReturnValue('/fake/claude');
  });

  /** A session that reports fast mode on its init frame and then stays open. */
  function reporting(frame: Record<string, unknown>) {
    const fake = makeFakeQuery([]);
    fake[Symbol.asyncIterator] = async function* () {
      yield { type: 'system', subtype: 'init', session_id: 's1', ...frame };
      await new Promise(() => {});
    };
    return fake;
  }

  it('starts a session with the SDK opt-in only while the switch is on', () => {
    queryMock.mockReturnValue(makeLiveQuery());
    new SessionManager().start('hi', '/tmp');
    expect(queryMock.mock.calls[0][0].options.settings).not.toHaveProperty('fastMode');

    const on = new SessionManager();
    on.applySettings({ fastMode: true });
    on.start('hi', '/tmp');
    expect(queryMock.mock.calls[1][0].options.settings.fastMode).toBe(true);
  });

  it('is pushed to a running session both ways, and only when it moves', () => {
    const fake = makeLiveQuery();
    queryMock.mockReturnValue(fake);
    const manager = new SessionManager();
    manager.start('hi', '/tmp');

    manager.applySettings({ fastMode: false });
    expect(fake.applyFlagSettings).not.toHaveBeenCalled();
    manager.applySettings({ fastMode: true });
    expect(fake.applyFlagSettings).toHaveBeenLastCalledWith({ fastMode: true });
    manager.applySettings({ fastMode: false });
    expect(fake.applyFlagSettings).toHaveBeenLastCalledWith({ fastMode: false });
  });

  it('keeps what the CLI said, and forgets it the moment the switch moves', async () => {
    queryMock.mockReturnValue(
      reporting({ fast_mode_state: 'off', fast_mode_disabled_reason: 'extra_usage_disabled' })
    );
    const manager = new SessionManager();
    const heard: unknown[] = [];
    manager.on('fastModeState', (report) => heard.push(report));
    manager.applySettings({ fastMode: true });
    manager.start('hi', '/tmp');

    await vi.waitFor(() =>
      expect(manager.fastModeReport()).toEqual({ state: 'off', reason: 'extra_usage_disabled' })
    );
    manager.applySettings({ fastMode: false });

    expect(manager.fastModeReport()).toBeUndefined();
    expect(heard).toEqual([{ state: 'off', reason: 'extra_usage_disabled' }, undefined]);
  });

  it('ignores what a turn already running says after the switch moved, until the next turn opens', async () => {
    const frames: unknown[] = [];
    let wake: (() => void) | undefined;
    const fake = makeFakeQuery([]);
    fake[Symbol.asyncIterator] = async function* () {
      while (true) {
        while (frames.length > 0) {
          yield frames.shift();
        }
        await new Promise<void>((resolve) => (wake = resolve));
      }
    };
    const send = (frame: Record<string, unknown>) => {
      frames.push(frame);
      wake?.();
    };
    queryMock.mockReturnValue(fake);
    const manager = new SessionManager();
    manager.start('hi', '/tmp');

    manager.applySettings({ fastMode: true });
    // The result of the turn that began before the switch moved.
    send({ type: 'result', subtype: 'success', session_id: 's1', fast_mode_state: 'off', fast_mode_disabled_reason: 'sdk_opt_in_required' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(manager.fastModeReport()).toBeUndefined();

    send({ type: 'system', subtype: 'init', session_id: 's1', fast_mode_state: 'on' });
    await vi.waitFor(() => expect(manager.fastModeReport()).toEqual({ state: 'on' }));
  });

  it('says the opt-in did not take when the CLI refuses the change', async () => {
    const fake = makeLiveQuery();
    fake.applyFlagSettings = vi.fn().mockRejectedValue(new Error('refused'));
    queryMock.mockReturnValue(fake);
    const manager = new SessionManager();
    manager.start('hi', '/tmp');

    manager.applySettings({ fastMode: true });
    await vi.waitFor(() =>
      expect(manager.fastModeReport()).toEqual({ state: 'off', reason: 'sdk_opt_in_required' })
    );
  });

  it('hands a switch flicked during the pre-warm to the CLI once it is up', async () => {
    let started: () => void = () => undefined;
    const warm = warmQuery();
    startupMock.mockImplementation(
      () => new Promise((resolve) => (started = () => resolve({ query: () => warm })))
    );
    const manager = new SessionManager();
    const preparing = manager.prepare('/tmp');
    manager.applySettings({ fastMode: true });
    started();
    await preparing;

    expect(warm.applyFlagSettings).toHaveBeenCalledWith({ fastMode: true });
  });
});
