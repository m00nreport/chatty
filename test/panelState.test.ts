import { describe, it, expect } from 'vitest';
import {
  INITIAL_PANEL_STATE,
  reducePanelState,
} from '../webview-ui/src/session/panelState';
import type { PanelAction, SessionUiState } from '../webview-ui/src/session/panelState';
import type {
  ElicitationAsk,
  HostToWebviewMessage,
  PermissionRequest,
  PlanProposal,
  QuestionRequest,
} from '../src/types';

/**
 * The panel's dispatcher, run rather than read.
 *
 * `test/protocolExhaustive.test.ts` reads `App.tsx` as text and can only say
 * that a message type has a branch. These tests say what the branch DOES, and
 * several of the rules below exist because the obvious implementation of them
 * shipped as a bug first: the empty model catalogue, the redelivered request
 * that stacked two cards, the dictation label that vanished on the first stop.
 */

/** One dispatch, from the initial state, so a test reads as one fact. */
function after(...actions: PanelAction[]): SessionUiState {
  return actions.reduce(reducePanelState, INITIAL_PANEL_STATE);
}

/** A host message as an action, which is most of what happens to the panel. */
function host(message: HostToWebviewMessage): PanelAction {
  return { kind: 'host', message };
}

function ask(requestId: string): PermissionRequest {
  return {
    requestId,
    toolUseId: `tu-${requestId}`,
    toolName: 'Bash',
    title: 'Run ls',
    canRemember: true,
  };
}

function question(requestId: string): QuestionRequest {
  return {
    requestId,
    questions: [
      { question: 'Which one?', options: [{ label: 'This' }], multiSelect: false },
    ],
  };
}

function proposal(requestId: string): PlanProposal {
  return { requestId, plan: 'Do the thing' };
}

function elicitation(requestId: string): ElicitationAsk {
  return { requestId, server: 'tracker', message: 'Which project?', mode: 'form', fields: [] };
}

/**
 * A `system`/`init` frame - the one and only thing that starts a turn.
 *
 * Cast rather than built as an `SDKMessage`: the real one carries a dozen
 * fields the reducer never reads, and the point of the test is which two it
 * does.
 */
const INIT = { type: 'system', subtype: 'init' } as never;

describe('the reducer as a whole', () => {
  it('returns the identical object when a message changes nothing', () => {
    // Not toEqual: a new object here re-renders the whole transcript, and the
    // stream delivers hundreds of these per turn.
    const state = after();
    expect(reducePanelState(state, host({ type: 'sdkMessage', payload: INIT }))).not.toBe(
      state
    );
    const busy = reducePanelState(state, host({ type: 'sdkMessage', payload: INIT }));
    expect(reducePanelState(busy, host({ type: 'sdkMessage', payload: INIT }))).toBe(busy);
  });

  it('ignores a stream frame that is not a turn start, by reference', () => {
    const state = after();
    const delta = {
      type: 'stream_event',
      event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'hi' } },
    };
    expect(reducePanelState(state, host({ type: 'sdkMessage', payload: delta as never }))).toBe(
      state
    );
  });

  it('never mutates the state it was given', () => {
    // Frozen input plus strict mode - a reducer that assigned into `state`
    // would throw here rather than quietly working until React stopped
    // re-rendering.
    const state = Object.freeze({
      ...INITIAL_PANEL_STATE,
      asks: Object.freeze([ask('a')]) as unknown as PermissionRequest[],
    }) as SessionUiState;
    const messages: HostToWebviewMessage[] = [
      { type: 'sessionError', message: 'boom' },
      { type: 'focus' },
      { type: 'permissionRequest', request: ask('b') },
      { type: 'permissionWithdrawn', requestId: 'a' },
      { type: 'attachPaths', paths: ['x.ts'] },
      { type: 'editRange', editId: 'e1', from: 1, to: 2 },
      { type: 'pathsExist', paths: ['y.ts'] },
      { type: 'memoryFileContent', path: 'm.md', content: 'body' },
      { type: 'editDiscarded', editId: 'e1' },
      { type: 'dictation', state: 'listening', language: 'en' },
      { type: 'dictationText', text: 'hello', final: false },
    ];
    for (const message of messages) {
      expect(() => reducePanelState(state, host(message))).not.toThrow();
    }
    expect(state.asks).toHaveLength(1);
    expect(state.busy).toBe(false);
  });
});

describe('the run state', () => {
  it('goes busy on a turn start and clears on the session ending', () => {
    const busy = after(host({ type: 'sdkMessage', payload: INIT }));
    expect(busy.busy).toBe(true);
    expect(reducePanelState(busy, host({ type: 'sessionEnded' })).busy).toBe(false);
  });

  it('records an error and clears BOTH busy and restoring', () => {
    // The failure may be the reopen itself, so leaving `restoring` set holds
    // the panel on "restoring" with the reason invisible underneath.
    const working = after(host({ type: 'restoring' }), host({ type: 'sdkMessage', payload: INIT }));
    expect(working.restoring).toBe(true);
    expect(working.busy).toBe(true);
    const failed = reducePanelState(working, host({ type: 'sessionError', message: 'no CLI' }));
    expect(failed.error).toBe('no CLI');
    expect(failed.busy).toBe(false);
    expect(failed.restoring).toBe(false);
  });

  it('says it is restoring, and stops when the history lands', () => {
    const restoring = after(host({ type: 'restoring' }));
    expect(restoring.restoring).toBe(true);
    const done = reducePanelState(restoring, host({ type: 'history', messages: [] }));
    expect(done.restoring).toBe(false);
  });

  it('clears the last conversation off the screen when another one is opened', () => {
    // `history` replaces the transcript, and everything pinned ABOVE it used to
    // survive: the plan pin still read the old conversation's steps over the
    // new one, and a permission or question card from the old session was
    // still on screen and still answerable - which wrote the answer into the
    // wrong transcript.
    //
    // Cleared here rather than by making the host post an empty plan, which
    // was the obvious fix and is wrong: `plan` also drops a finished-plan card
    // into the conversation, so posting one on resume would file that card at
    // the bottom of a transcript it had finished several turns above.
    let state = reducePanelState(
      INITIAL_PANEL_STATE,
      host({ type: 'plan', items: [{ title: 'one', status: 'in_progress' }] })
    );
    state = reducePanelState(state, host({ type: 'permissionRequest', request: ask('r1') }));
    state = reducePanelState(state, host({ type: 'questionRequest', request: question('q1') }));
    state = reducePanelState(state, host({ type: 'planProposal', proposal: proposal('p1') }));
    state = reducePanelState(
      state,
      host({ type: 'elicitationRequest', request: elicitation('e1') })
    );
    expect(state.plan).toHaveLength(1);

    const opened = reducePanelState(state, host({ type: 'history', messages: [] }));
    expect(opened.plan).toEqual([]);
    expect(opened.asks).toEqual([]);
    expect(opened.questions).toEqual([]);
    expect(opened.proposals).toEqual([]);
    expect(opened.elicitations).toEqual([]);
    expect(opened.restoring).toBe(false);
  });

  it('does not allocate a new state when there was nothing to clear', () => {
    // A reload restores a transcript into a panel that has no pin and no cards,
    // which is the common case; it must not look like a change.
    const idle = reducePanelState(INITIAL_PANEL_STATE, host({ type: 'restoring' }));
    const opened = reducePanelState(idle, host({ type: 'history', messages: [] }));
    const again = reducePanelState(opened, host({ type: 'history', messages: [] }));
    expect(again).toBe(opened);
  });

  it('puts the spinner away when a turn simply ends', () => {
    // Its own action rather than reusing `interrupted`, which does the same
    // thing to `busy`. Nothing was interrupted when a turn finishes, and the
    // results watcher that dispatches this should not have to say otherwise.
    const busy = reducePanelState(INITIAL_PANEL_STATE, { kind: 'sending' });
    expect(busy.busy).toBe(true);
    expect(reducePanelState(busy, { kind: 'turnFinished' }).busy).toBe(false);
  });

  it('does nothing when a turn ends and the panel was already idle', () => {
    // The watcher fires on a result count, and a restored transcript brings
    // results with it - so this runs on a panel that never went busy.
    const idle = reducePanelState(INITIAL_PANEL_STATE, { kind: 'turnFinished' });
    expect(idle).toBe(INITIAL_PANEL_STATE);
  });

  it('goes busy on a message typed on the phone', () => {
    const state = after(host({ type: 'remoteUserMessage', text: 'hello from the train' }));
    expect(state.busy).toBe(true);
  });
});

describe('the model catalogue', () => {
  const one = [{ value: 'opus', displayName: 'Opus' }];

  it('takes a real list', () => {
    expect(after(host({ type: 'models', models: one, settled: true })).models).toEqual(one);
  });

  it('accepts the FIRST empty answer - that is how "there is nothing" is learned', () => {
    const state = after(host({ type: 'models', models: [], settled: false }));
    expect(state.models).toEqual([]);
  });

  it('never replaces a good list with an empty one', () => {
    const listed = after(host({ type: 'models', models: one, settled: true }));
    const after_ = reducePanelState(listed, host({ type: 'models', models: [], settled: false }));
    expect(after_.models).toEqual(one);
    // And it is not a change at all, so nothing re-renders.
    expect(after_).toBe(listed);
  });

  it('keeps the array it has when the same catalogue is posted again', () => {
    // Every post is a freshly deserialised list, and this value is a React
    // context: a new array re-rendered every agent box for no change.
    const listed = after(host({ type: 'models', models: one, settled: true }));
    const again = reducePanelState(listed, host({ type: 'models', models: structuredClone(one), settled: true }));
    expect(again).toBe(listed);
    const changed = reducePanelState(
      listed,
      host({ type: 'models', models: [{ value: 'sonnet', displayName: 'Sonnet' }], settled: true })
    );
    expect(changed.models).not.toBe(listed.models);
  });
});

describe('cards that are waiting on an answer', () => {
  it('adds a permission request, and refuses a redelivered duplicate', () => {
    const first = after(host({ type: 'permissionRequest', request: ask('r1') }));
    expect(first.asks).toHaveLength(1);
    // The SDK redelivers a request whose answer was lost in a transport gap.
    const again = reducePanelState(first, host({ type: 'permissionRequest', request: ask('r1') }));
    expect(again.asks).toHaveLength(1);
    expect(again).toBe(first);
    const second = reducePanelState(first, host({ type: 'permissionRequest', request: ask('r2') }));
    expect(second.asks.map((entry) => entry.requestId)).toEqual(['r1', 'r2']);
  });

  it('withdraws a permission request by id, and ignores an id that is not there', () => {
    const listed = after(host({ type: 'permissionRequest', request: ask('r1') }));
    expect(
      reducePanelState(listed, host({ type: 'permissionWithdrawn', requestId: 'r1' })).asks
    ).toEqual([]);
    expect(reducePanelState(listed, host({ type: 'permissionWithdrawn', requestId: 'nope' }))).toBe(
      listed
    );
  });

  it('adds a question request once, and withdraws it by id', () => {
    const first = after(host({ type: 'questionRequest', request: question('q1') }));
    expect(
      reducePanelState(first, host({ type: 'questionRequest', request: question('q1') }))
    ).toBe(first);
    expect(
      reducePanelState(first, host({ type: 'questionWithdrawn', requestId: 'q1' })).questions
    ).toEqual([]);
    expect(reducePanelState(first, host({ type: 'questionWithdrawn', requestId: 'nope' }))).toBe(
      first
    );
  });

  it('adds a plan proposal once, and withdraws it by id', () => {
    const first = after(host({ type: 'planProposal', proposal: proposal('p1') }));
    expect(
      reducePanelState(first, host({ type: 'planProposal', proposal: proposal('p1') }))
    ).toBe(first);
    expect(
      reducePanelState(first, host({ type: 'planProposalWithdrawn', requestId: 'p1' })).proposals
    ).toEqual([]);
    expect(
      reducePanelState(first, host({ type: 'planProposalWithdrawn', requestId: 'nope' }))
    ).toBe(first);
  });

  it('adds an MCP question once, withdraws it by id, and drops it when answered', () => {
    const first = after(host({ type: 'elicitationRequest', request: elicitation('e1') }));
    expect(first.elicitations).toHaveLength(1);
    expect(
      reducePanelState(first, host({ type: 'elicitationRequest', request: elicitation('e1') }))
    ).toBe(first);
    expect(
      reducePanelState(first, host({ type: 'elicitationWithdrawn', requestId: 'e1' })).elicitations
    ).toEqual([]);
    expect(
      reducePanelState(first, host({ type: 'elicitationWithdrawn', requestId: 'nope' }))
    ).toBe(first);
    expect(
      reducePanelState(first, { kind: 'elicitationAnswered', requestId: 'e1' }).elicitations
    ).toEqual([]);
  });
});

describe('what the host simply states', () => {
  it('takes the settings whole', () => {
    const settings = { ...INITIAL_PANEL_STATE.settings, model: 'haiku' as const, planning: false };
    expect(after(host({ type: 'settings', settings })).settings).toBe(settings);
  });

  it('takes the plan pin, and only the pin', () => {
    const items = [{ title: 'Step one', status: 'completed' as const }];
    const state = after(host({ type: 'plan', items }));
    expect(state.plan).toBe(items);
  });

  it('takes the workspace root, the context usage and the plan limits', () => {
    const usage = { used: 10, max: 100, percentage: 10, categories: [] };
    const limits = { available: true, fiveHour: null, sevenDay: null };
    const state = after(
      host({ type: 'workspace', root: 'c:/repo' }),
      host({ type: 'contextUsage', usage }),
      host({ type: 'planLimits', limits })
    );
    expect(state.workspaceRoot).toBe('c:/repo');
    expect(state.contextUsage).toBe(usage);
    expect(state.planLimits).toBe(limits);
  });

  it('takes what the CLI said about fast mode, and forgets it when told nothing is known', () => {
    const report = { state: 'cooldown' };
    expect(after(host({ type: 'fastModeState', report })).fastMode).toBe(report);
    expect(after(host({ type: 'fastModeState', report }), host({ type: 'fastModeState' })).fastMode).toBeUndefined();
  });

  it('takes the checkout, and a later one replaces it', () => {
    // Its own arm rather than a field on `workspace` because it arrives more
    // than once: the strip on the composer's border is wrong the moment a
    // branch is checked out under an open tab.
    const state = after(
      host({ type: 'checkout', checkout: { branch: 'master' } }),
      host({ type: 'checkout', checkout: { branch: 'release', worktree: true } })
    );
    expect(state.checkout).toEqual({ branch: 'release', worktree: true });
  });

  it('takes the commands and the session list', () => {
    const commands = [{ name: 'plan', description: '', group: 'Commands' as const }];
    const sessions = [{ sessionId: 's1', summary: 'Yesterday', lastModified: 1 }];
    const state = after(host({ type: 'commands', commands }), host({ type: 'sessions', sessions }));
    expect(state.commands).toBe(commands);
    expect(state.sessions).toBe(sessions);
  });

  it('takes the archived sessions beside the recent ones', () => {
    const sessions = [{ sessionId: 's1', summary: 'Yesterday', lastModified: 2 }];
    const archived = [{ sessionId: 's0', summary: 'Last week', lastModified: 1 }];
    const state = after(host({ type: 'sessions', sessions, archived }));
    expect(state.sessions).toBe(sessions);
    expect(state.archivedSessions).toBe(archived);
  });

  it('keeps what the /mcp card reads, the newest reading winning', () => {
    const first = { servers: [{ name: 'docs', status: 'pending', tools: [] }] };
    const second = { servers: [{ name: 'docs', status: 'connected', tools: [] }] };
    const state = after(
      host({ type: 'mcpServers', reading: first }),
      host({ type: 'mcpServers', reading: second })
    );
    expect(state.mcp).toBe(second);
  });

  /**
   * Which rows are mid-press is the webview's, not a reading's: two presses
   * in a row each clear only themselves, and a reading that lands between
   * them leaves both alone. Found by a review of 588e6f9, where one shared
   * `working` field let the first answer bring back the second row's buttons.
   */
  it('holds each pressed row until its own answer comes back', () => {
    const state = after(
      { kind: 'mcpPress', name: 'a' },
      { kind: 'mcpPress', name: 'b' },
      host({ type: 'mcpServers', reading: { servers: [] } }),
      host({ type: 'mcpPressed', name: 'a' })
    );
    expect(state.mcpWorking).toEqual(['b']);
  });

  it('keeps a refused press on the card past the reading that follows it', () => {
    const state = after(
      { kind: 'mcpPress', name: 'a' },
      host({ type: 'mcpPressed', name: 'a', error: 'Could not reconnect a: gone' }),
      host({ type: 'mcpServers', reading: { servers: [] } })
    );
    expect(state.mcpPressError).toBe('Could not reconnect a: gone');
  });

  it('keeps one row refusal when another row press succeeds after it', () => {
    // Overlapping presses: the success carries no error, and writing that
    // over the refusal took it off the card before it could be read. Found
    // by the review of 588e6f9..c73fe05.
    const state = after(
      { kind: 'mcpPress', name: 'x' },
      { kind: 'mcpPress', name: 'y' },
      host({ type: 'mcpPressed', name: 'y', error: 'Could not reconnect y: gone' }),
      host({ type: 'mcpPressed', name: 'x' })
    );
    expect(state.mcpPressError).toBe('Could not reconnect y: gone');
    expect(state.mcpWorking).toEqual([]);
  });

  /**
   * Asking again shows "Reading…" until the host answers, rather than the
   * last reading - statuses and an old error that may be minutes stale.
   */
  it('forgets the last reading and the last refusal when /mcp is asked again', () => {
    const state = after(
      host({ type: 'mcpServers', reading: { servers: [] } }),
      host({ type: 'mcpPressed', name: 'a', error: 'Could not reconnect a: gone' }),
      { kind: 'mcpAsked' }
    );
    expect(state.mcp).toBeUndefined();
    expect(state.mcpPressError).toBeUndefined();
  });

  it('empties the archive when a list arrives without one', () => {
    const archived = [{ sessionId: 's0', summary: 'Last week', lastModified: 1 }];
    const state = after(
      host({ type: 'sessions', sessions: [], archived }),
      host({ type: 'sessions', sessions: [] })
    );
    expect(state.archivedSessions).toEqual([]);
  });

  it('takes the mention matches with the token that asked for them', () => {
    const state = after(
      host({ type: 'fileMatches', token: 7, paths: ['a.ts'], recent: ['b.ts'] })
    );
    expect(state.matches).toEqual({ token: 7, paths: ['a.ts'], recent: ['b.ts'] });
    // -1 is the "nothing asked yet" token and must not match a real one.
    expect(INITIAL_PANEL_STATE.matches.token).toBe(-1);
  });

  it('takes the active file, including its going away', () => {
    const file = { path: 'c:/repo/a.ts' } as SessionUiState['activeFile'];
    const open = after(host({ type: 'activeFile', file }));
    expect(open.activeFile).toBe(file);
    const closed = reducePanelState(open, host({ type: 'activeFile', file: undefined }));
    expect(closed.activeFile).toBeUndefined();
    // Nothing open, told again that nothing is open.
    expect(reducePanelState(closed, host({ type: 'activeFile', file: undefined }))).toBe(closed);
  });

  it('takes the remote status, and keeps the remembering to the caller', () => {
    const status = { state: 'connected', sessionId: 'abc' } as SessionUiState['remote'];
    expect(after(host({ type: 'remote', status })).remote).toBe(status);
  });

  it('bumps the focus tick rather than setting a flag', () => {
    // A flag cannot ask twice, and the host asks on every return to the tab.
    const once = after(host({ type: 'focus' }));
    const twice = reducePanelState(once, host({ type: 'focus' }));
    expect(once.focusTick).toBe(1);
    expect(twice.focusTick).toBe(2);
  });

  it('does nothing on sessionId - every part of that branch is an effect', () => {
    const state = after();
    expect(reducePanelState(state, host({ type: 'sessionId', sessionId: 's1' }))).toBe(state);
    expect(
      reducePanelState(state, host({ type: 'sessionId', sessionId: 's2', startsFresh: true }))
    ).toBe(state);
  });
});

describe('the ticked fields', () => {
  it('counts attachments up rather than resetting, so a repeat drop still lands', () => {
    const one = after(host({ type: 'attachPaths', paths: ['a.ts'] }));
    const two = reducePanelState(one, host({ type: 'attachPaths', paths: ['a.ts'] }));
    expect(one.attach).toEqual({ paths: ['a.ts'], tick: 1 });
    expect(two.attach).toEqual({ paths: ['a.ts'], tick: 2 });
  });

  it('counts prefills up, so asking twice about the same lines lands twice', () => {
    // The composer applies this on `tick`, so an identical second right click
    // that left the tick alone would be a menu entry that did nothing.
    const one = after(host({ type: 'prefill', text: 'src/a.ts:12-40' }));
    const two = reducePanelState(one, host({ type: 'prefill', text: 'src/a.ts:12-40' }));
    expect(one.prefill).toEqual({ text: 'src/a.ts:12-40', tick: 1 });
    expect(two.prefill).toEqual({ text: 'src/a.ts:12-40', tick: 2 });
  });

  it('counts attach failures up, so the same message shows twice', () => {
    const one = after(host({ type: 'attachError', message: 'disk full' }));
    const two = reducePanelState(one, host({ type: 'attachError', message: 'disk full' }));
    expect(one.attachFailure).toEqual({ message: 'disk full', tick: 1 });
    expect(two.attachFailure).toEqual({ message: 'disk full', tick: 2 });
  });

  it('counts dictation text up even when the words repeat', () => {
    const one = after(host({ type: 'dictationText', text: 'hello', final: false }));
    const two = reducePanelState(one, host({ type: 'dictationText', text: 'hello', final: true }));
    expect(one.dictationText).toEqual({ text: 'hello', tick: 1 });
    expect(two.dictationText).toEqual({ text: 'hello', tick: 2 });
  });
});

describe('the collections the host fills in', () => {
  it('merges edit ranges by id, and ignores a range it already knows', () => {
    const one = after(host({ type: 'editRange', editId: 'e1', from: 3, to: 9 }));
    expect(one.editRanges.get('e1')).toEqual({ from: 3, to: 9 });
    const two = reducePanelState(one, host({ type: 'editRange', editId: 'e2', from: 1, to: 2 }));
    expect([...two.editRanges.keys()]).toEqual(['e1', 'e2']);
    expect(reducePanelState(two, host({ type: 'editRange', editId: 'e1', from: 3, to: 9 }))).toBe(
      two
    );
    // A moved range is a change.
    const moved = reducePanelState(two, host({ type: 'editRange', editId: 'e1', from: 4, to: 9 }));
    expect(moved.editRanges.get('e1')).toEqual({ from: 4, to: 9 });
  });

  it('UNIONS verified paths, because each answer is only the subset that resolved', () => {
    const one = after(host({ type: 'pathsExist', paths: ['a.ts', 'b.ts'] }));
    const two = reducePanelState(one, host({ type: 'pathsExist', paths: ['c.ts'] }));
    expect([...two.verifiedPaths].sort()).toEqual(['a.ts', 'b.ts', 'c.ts']);
    expect(reducePanelState(two, host({ type: 'pathsExist', paths: ['a.ts'] }))).toBe(two);
    expect(reducePanelState(two, host({ type: 'pathsExist', paths: [] }))).toBe(two);
  });

  it('merges memory bodies by path, and ignores an identical re-read', () => {
    const one = after(host({ type: 'memoryFileContent', path: 'm.md', content: 'body' }));
    expect(one.memoryContents.get('m.md')).toBe('body');
    expect(
      reducePanelState(one, host({ type: 'memoryFileContent', path: 'm.md', content: 'body' }))
    ).toBe(one);
    const changed = reducePanelState(
      one,
      host({ type: 'memoryFileContent', path: 'm.md', content: 'other' })
    );
    expect(changed.memoryContents.get('m.md')).toBe('other');
  });

  it('adds a discarded edit once', () => {
    const one = after(host({ type: 'editDiscarded', editId: 'e1' }));
    expect(one.discardedEdits.has('e1')).toBe(true);
    expect(reducePanelState(one, host({ type: 'editDiscarded', editId: 'e1' }))).toBe(one);
    const two = reducePanelState(one, host({ type: 'editDiscarded', editId: 'e2' }));
    expect([...two.discardedEdits].sort()).toEqual(['e1', 'e2']);
  });
});

describe('the microphone', () => {
  it('REPLACES the whole reading rather than merging it', () => {
    // Merging is what made the language survive a post that omitted it, and
    // hid the fact that three of the six posts did omit it.
    const listening = after(host({ type: 'dictation', state: 'listening', language: 'en-GB' }));
    expect(listening.dictation).toEqual({
      state: 'listening',
      error: undefined,
      language: 'en-GB',
    });
    const failed = reducePanelState(
      listening,
      host({ type: 'dictation', state: 'idle', error: 'no device', language: 'en-GB' })
    );
    expect(failed.dictation).toEqual({ state: 'idle', error: 'no device', language: 'en-GB' });
  });

  it('clears the words when it STARTS listening, not when it stops', () => {
    // The words have to survive the stop that produced them - that is the
    // whole draft the composer is about to be handed.
    const said = after(
      host({ type: 'dictation', state: 'listening', language: 'en' }),
      host({ type: 'dictationText', text: 'write a test', final: true, epoch: 0 })
    );
    expect(said.dictationText).toEqual({ text: 'write a test', tick: 1, epoch: 0 });
    const stopped = reducePanelState(
      said,
      host({ type: 'dictation', state: 'idle', language: 'en' })
    );
    expect(stopped.dictationText).toEqual({ text: 'write a test', tick: 1, epoch: 0 });
    const restarted = reducePanelState(
      stopped,
      host({ type: 'dictation', state: 'listening', language: 'en' })
    );
    expect(restarted.dictationText).toEqual({ text: '', tick: 0, epoch: 0 });
  });

  it('carries the run the words were spoken into', () => {
    // The composer drops a frame from a run whose words it has already sent or
    // edited away, so the number has to reach it rather than being counted
    // again here.
    const said = after(
      host({ type: 'dictation', state: 'listening', language: 'en' }),
      host({ type: 'dictationText', text: 'the first message', final: true, epoch: 0 }),
      host({ type: 'dictationText', text: 'the second message', final: false, epoch: 1 })
    );
    expect(said.dictationText).toEqual({ text: 'the second message', tick: 2, epoch: 1 });
  });

  it('keeps the words when a listening microphone is announced again', () => {
    // A Send with the microphone on hands it to a fresh stream, and that
    // stream announces itself as `listening` while the composer is still
    // holding the previous run's Send. Clearing on every `listening` rather
    // than on the way INTO it would reset the words that Send is waiting on.
    const said = after(
      host({ type: 'dictation', state: 'listening', language: 'en' }),
      host({ type: 'dictationText', text: 'write a test', final: false, epoch: 0 })
    );
    const again = reducePanelState(
      said,
      host({ type: 'dictation', state: 'listening', language: 'en' })
    );
    expect(again.dictationText).toEqual({ text: 'write a test', tick: 1, epoch: 0 });
  });

  it('says which run will send no more words and what it said, ticked so the same run can be said twice', () => {
    const once = after(host({ type: 'dictationFinal', epoch: 2, text: 'hello world' }));
    expect(once.dictationFinal).toEqual({ epoch: 2, text: 'hello world', tick: 1 });
    const twice = reducePanelState(once, host({ type: 'dictationFinal', epoch: 2, text: 'hello world' }));
    expect(twice.dictationFinal).toEqual({ epoch: 2, text: 'hello world', tick: 2 });
  });

  it('carries the run a live microphone is on', () => {
    // A webview reloaded under a live microphone has to open on the host's
    // run, not on zero.
    const live = after(host({ type: 'dictation', state: 'listening', language: 'en', run: 3 }));
    expect(live.dictation.run).toBe(3);
  });

  it('is not a change when it says the same thing twice', () => {
    const idle = after(host({ type: 'dictation', state: 'idle', language: 'en' }));
    expect(reducePanelState(idle, host({ type: 'dictation', state: 'idle', language: 'en' }))).toBe(
      idle
    );
  });
});

describe('what the panel does to itself', () => {
  it('clears the error and the plan on a fresh turn, and goes busy', () => {
    const before = after(
      host({ type: 'sessionError', message: 'boom' }),
      host({ type: 'plan', items: [{ title: 'Old step', status: 'completed' }] })
    );
    const sent = reducePanelState(before, { kind: 'sending' });
    expect(sent.error).toBeUndefined();
    expect(sent.busy).toBe(true);
  });

  it('keeps an UNFINISHED plan when a fresh turn starts', () => {
    // Reported after a window reload: the plan came back with the tab, and
    // vanished the moment the next message was sent.
    //
    // Clearing it here is either invisible or wrong, and there is no third
    // case. A finished plan draws no pin at all - PlanPin hides itself once
    // `done === items.length` - so clearing that one changes nothing on
    // screen. An unfinished one is still being worked to, and the HOST still
    // holds it: `restorePlan` put it into the SessionManager, which goes on
    // reporting progress against it. So clearing the panel's copy only made
    // the two disagree, and left the pin gone until the model happened to
    // touch the plan again.
    const items = [
      { title: 'Done step', status: 'completed' as const },
      { title: 'Open step', status: 'pending' as const },
    ];
    const before = after(host({ type: 'plan', items }));
    const sent = reducePanelState(before, { kind: 'sending' });
    expect(sent.plan).toBe(items);
    expect(sent.busy).toBe(true);
    expect(sent.error).toBeUndefined();
  });

  it('keeps a finished plan too, because nothing draws it anyway', () => {
    // Kept rather than cleared so that "what the panel holds" and "what the
    // host holds" stay the same list. The next set_plan replaces it.
    const items = [{ title: 'Old step', status: 'completed' as const }];
    const before = after(host({ type: 'plan', items }));
    expect(reducePanelState(before, { kind: 'sending' }).plan).toBe(items);
  });

  it('keeps the plan of a turn already running when the message is queued behind it', () => {
    const items = [{ title: 'Running step', status: 'in_progress' as const }];
    const before = after(
      host({ type: 'sdkMessage', payload: INIT }),
      host({ type: 'plan', items })
    );
    const queued = reducePanelState(before, { kind: 'sending' });
    expect(queued.plan).toBe(items);
    expect(queued.busy).toBe(true);
    expect(queued.error).toBeUndefined();
  });

  it('does not allocate to clear a plan that is already empty', () => {
    const busy = after(host({ type: 'sdkMessage', payload: INIT }));
    expect(reducePanelState(busy, { kind: 'sending' })).toBe(busy);
  });

  it('takes an answered permission card off its list, and shrugs at an unknown id', () => {
    const listed = after(host({ type: 'permissionRequest', request: ask('r1') }));
    expect(
      reducePanelState(listed, { kind: 'permissionDecided', requestId: 'r1' }).asks
    ).toEqual([]);
    expect(reducePanelState(listed, { kind: 'permissionDecided', requestId: 'nope' })).toBe(listed);
  });

  it('takes an answered question card off its list', () => {
    const listed = after(host({ type: 'questionRequest', request: question('q1') }));
    expect(
      reducePanelState(listed, { kind: 'questionAnswered', requestId: 'q1' }).questions
    ).toEqual([]);
    expect(reducePanelState(listed, { kind: 'questionAnswered', requestId: 'nope' })).toBe(listed);
  });

  it('takes a decided plan proposal off its list', () => {
    const listed = after(host({ type: 'planProposal', proposal: proposal('p1') }));
    expect(
      reducePanelState(listed, { kind: 'planDecided', requestId: 'p1' }).proposals
    ).toEqual([]);
    expect(reducePanelState(listed, { kind: 'planDecided', requestId: 'nope' })).toBe(listed);
  });

  it('stops when the interrupt receipt says nothing of ours survived', () => {
    // The ordinary Stop, and also the one that used to hang: a message sent
    // mid-turn is folded into the turn being aborted at its next tool
    // boundary, so from then on there is nothing queued and no turn follows
    // the abort. Measured by scripts/probe-stop-during-tool.mjs.
    const busy = after(host({ type: 'sdkMessage', payload: INIT }));
    expect(
      reducePanelState(busy, host({ type: 'interruptSettled', queuedSurvives: false })).busy
    ).toBe(false);
  });

  it('stays busy when the receipt lists a message that survived the abort', () => {
    // That message becomes its own turn a moment later, so saying the session
    // is idle here reads as it having been lost.
    const busy = after(host({ type: 'sdkMessage', payload: INIT }));
    expect(reducePanelState(busy, host({ type: 'interruptSettled', queuedSurvives: true }))).toBe(
      busy
    );
  });

  it('does nothing on Stop when nothing was running', () => {
    const idle = after();
    expect(reducePanelState(idle, host({ type: 'interruptSettled', queuedSurvives: false }))).toBe(
      idle
    );
  });

  it('applies a settings change optimistically, and merges rather than replaces', () => {
    const changed = after({ kind: 'settingsChanged', change: { sendMode: 'queue' } });
    expect(changed.settings.sendMode).toBe('queue');
    // Everything else survived.
    expect(changed.settings.model).toBe(INITIAL_PANEL_STATE.settings.model);
    expect(changed.settings.expandTools).toBe(INITIAL_PANEL_STATE.settings.expandTools);
  });

  it('is not a change when a switch is set to what it already was', () => {
    const state = after();
    expect(reducePanelState(state, { kind: 'settingsChanged', change: { sendMode: 'steer' } })).toBe(
      state
    );
    expect(reducePanelState(state, { kind: 'settingsChanged', change: {} })).toBe(state);
  });
});

describe('the dispatcher against the protocol', () => {
  /**
   * Every arm of `HostToWebviewMessage` reaches the reducer without throwing.
   *
   * The compiler already refuses a NEW arm that has no case - the `never` in
   * the default branch is the real guard, and it fails at `tsc` rather than
   * here. This is the runtime half: each one of them is actually executed
   * once, so a case that reads a field off the wrong shape is caught.
   */
  const everyMessage: HostToWebviewMessage[] = [
    { type: 'sdkMessage', payload: INIT },
    { type: 'sessionError', message: 'x' },
    { type: 'sessionEnded' },
    { type: 'settings', settings: INITIAL_PANEL_STATE.settings },
    { type: 'models', models: [], settled: false },
    { type: 'outputStyles', styles: ['default'], inForce: 'Concise' },
    { type: 'focus' },
    { type: 'hidden' },
    { type: 'plan', items: [] },
    { type: 'workspace', root: '/repo' },
    { type: 'contextUsage', usage: { used: 1, max: 2, percentage: 50, categories: [] } },
    { type: 'taskOutput', taskId: 'b1', reading: { output: 'line 1', truncated: false, totalBytes: 6 } },
    { type: 'workflowAgent', agentId: 'a1', from: 0, chunk: { frames: [], next: 0, reset: false } },
    { type: 'filePreview', id: 'fp1', preview: { state: 'missing' } },
    { type: 'planLimits', limits: { available: false, fiveHour: null, sevenDay: null } },
    { type: 'fastModeState', report: { state: 'off', reason: 'extra_usage_disabled' } },
    { type: 'checkout', checkout: { branch: 'master', worktree: true } },
    { type: 'rooted', root: 'c:/repo-worktrees/master-1' },
    { type: 'sessionUsage', usage: { costUsd: 1, modelUsage: {} } },
    { type: 'costBaseline', costUsd: 0.92 },
    { type: 'attachPaths', paths: [] },
    { type: 'prefill', text: 'src/a.ts:12-40' },
    { type: 'attachError', message: 'x' },
    { type: 'editRange', editId: 'e', from: 1, to: 1 },
    { type: 'pathsExist', paths: [] },
    { type: 'memoryFileContent', path: 'p', content: 'c' },
    { type: 'activeFile', file: undefined },
    { type: 'permissionRequest', request: ask('r') },
    { type: 'permissionWithdrawn', requestId: 'r' },
    { type: 'questionRequest', request: question('q') },
    { type: 'questionWithdrawn', requestId: 'q' },
    { type: 'planProposal', proposal: proposal('p') },
    { type: 'planProposalWithdrawn', requestId: 'p' },
    { type: 'elicitationRequest', request: elicitation('e') },
    { type: 'elicitationWithdrawn', requestId: 'e' },
    { type: 'fileMatches', token: 0, paths: [], recent: [] },
    { type: 'sessions', sessions: [] },
    { type: 'bookmarks', bookmarks: [] },
    { type: 'mcpServers', reading: {} },
    { type: 'mcpPressed', name: 'docs' },
    { type: 'commands', commands: [] },
    { type: 'sessionId', sessionId: 's' },
    { type: 'restoring' },
    { type: 'history', messages: [] },
    { type: 'editDiscarded', editId: 'e' },
    { type: 'remote', status: { state: 'off' } },
    { type: 'device', status: { state: 'off' } },
    { type: 'remoteUserMessage', text: 't' },
    { type: 'dictation', state: 'idle', language: 'en' },
    { type: 'dictationText', text: 't', final: false },
    { type: 'dictationFinal', epoch: 0, text: '' },
    { type: 'interruptSettled', queuedSurvives: false },
    { type: 'queuedSendCancelled', uuid: 'u-1', cancelled: true },
    { type: 'signedIn' },
    { type: 'signInFailed', message: 'x' },
    { type: 'signInEnding' },
    { type: 'claudeMissing' },
    { type: 'needsSignIn' },
    { type: 'dictationOptions', options: { device: '', language: 'auto', hold: false, holdKey: '' }, languages: [] },
    { type: 'microphones', names: [] },
    { type: 'memoryLoaded', memories: [{ path: '/m/a.md', content: 'body' }] },
    { type: 'instructionsExcluded', paths: ['/repo/CLAUDE.md'] },
    { type: 'radioState', radio: { on: true, playing: false, index: 0, count: 0, playsHere: false } },
  ];

  it('handles all 63 declared message types', () => {
    expect(new Set(everyMessage.map((message) => message.type)).size).toBe(63);
    for (const message of everyMessage) {
      expect(() => reducePanelState(INITIAL_PANEL_STATE, host(message))).not.toThrow();
    }
  });

  it('leaves an unknown message type alone rather than throwing', () => {
    // The compiler stops this arriving from our own code; a host running an
    // older or newer build is a different matter.
    const state = after();
    expect(
      reducePanelState(state, { kind: 'host', message: { type: 'invented' } as never })
    ).toBe(state);
  });
});

/** Claude Code not installed: what the opening screen and the banner offer. */
describe('Claude Code missing', () => {
  const ways = [{ label: 'PowerShell', command: 'install it' }];
  const missing = { type: 'claudeMissing', ways } as const;
  const failed = { type: 'sessionError', message: 'Claude Code is not installed.' } as const;

  it('is on screen until the host finds it', () => {
    expect(after(host(missing)).claudeMissing).toEqual(ways);
    expect(after(host(missing), host({ type: 'claudeMissing' })).claudeMissing).toBeUndefined();
  });

  it('takes the failure it caused away with it', () => {
    expect(after(host(missing), host(failed), host({ type: 'claudeMissing' })).error).toBeUndefined();
  });

  it('leaves a failure alone that has nothing to do with it', () => {
    expect(after(host(failed), host({ type: 'claudeMissing' })).error).toBe(failed.message);
  });
});

/**
 * The Sign in button's whole life.
 *
 * One property carries the feature: the button appears when, and only when,
 * the CLI has said the account is signed out - and it never outlives the
 * failure that raised it. Every case below is a way of leaving a button on
 * screen offering to fix something it cannot fix, which is strictly worse than
 * the plain error it would be sitting on top of.
 *
 * The same failure is posted TWICE by design. `sessionPanel` sends it plain
 * the moment it happens, then re-sends it flagged once `claude auth status
 * --json` has answered - because holding a failure off the screen for the
 * length of a process launch makes every ordinary error feel like a hang.
 */
describe('the sign-in offer', () => {
  const signedOut = { type: 'sessionError', message: 'Session ended.', signIn: true } as const;
  const plain = { type: 'sessionError', message: 'Session ended.' } as const;
  const refused = { type: 'signInFailed', message: 'The terminal was closed.' } as const;

  it('draws no button on an ordinary failure', () => {
    const state = after(host(plain));
    expect(state.error).toBe('Session ended.');
    expect(state.errorNeedsSignIn).toBe(false);
  });

  it('draws one once the host confirms the account is signed out', () => {
    expect(after(host(plain), host(signedOut)).errorNeedsSignIn).toBe(true);
  });

  it('takes the button away when the next failure is not an auth one', () => {
    // The absent flag has to mean false rather than "leave it as it was". If
    // the flagged post could only ever set it, a button raised by one failure
    // would sit under the next one, unrelated, still offering to sign in.
    const state = after(host(signedOut), host({ type: 'sessionError', message: 'Disk full.' }));
    expect(state.error).toBe('Disk full.');
    expect(state.errorNeedsSignIn).toBe(false);
  });

  it('holds the failure text while the browser is waited on', () => {
    // The button is the only thing on screen saying a sign-in is happening: a
    // browser tab opening behind the editor is not something the panel sees.
    // So the error it was offered from must stay put underneath it.
    const state = after(host(signedOut), { kind: 'signInStarted' });
    expect(state.signingIn).toBe(true);
    expect(state.error).toBe('Session ended.');
    expect(state.errorNeedsSignIn).toBe(true);
  });

  describe('on the opening screen, before anything has failed', () => {
    it('is there from the start, with no error beside it', () => {
      const state = after(host({ type: 'needsSignIn' }));
      expect(state.needsSignIn).toBe(true);
      expect(state.error).toBeUndefined();
    });

    it('goes with the sign-in, wherever that happened', () => {
      expect(after(host({ type: 'needsSignIn' }), host({ type: 'signedIn' })).needsSignIn).toBe(false);
    });

    it('stays when the terminal was closed without one', () => {
      const state = after(host({ type: 'needsSignIn' }), { kind: 'signInStarted' }, host(refused));
      expect(state.needsSignIn).toBe(true);
      expect(state.signingIn).toBe(false);
    });
  });

  describe('the warning that the sign-in is about to end', () => {
    const ending = {
      type: 'signInEnding',
      notice: { endsAt: '2026-11-30T05:00:00.000Z', text: 'Your Claude sign-in ends soon.' },
    } as const;

    it('is up once the host says so', () => {
      expect(after(host(ending)).signInEnding).toEqual(ending.notice);
    });

    it('goes when the host has nothing to say any more', () => {
      expect(after(host(ending), host({ type: 'signInEnding' })).signInEnding).toBeUndefined();
    });

    it('goes at once when it is dismissed, without waiting on the host', () => {
      expect(after(host(ending), { kind: 'signInEndingDismissed' }).signInEnding).toBeUndefined();
    });

    it('is not an error, so an unrelated failure leaves it where it is', () => {
      const state = after(host(ending), host(plain));
      expect(state.signInEnding).toEqual(ending.notice);
      expect(state.error).toBe(plain.message);
    });

    it('leaves a real failure up when it is raised', () => {
      expect(after(host(signedOut), host(ending)).error).toBe(signedOut.message);
    });

    it('goes for good once the sign-in has actually failed', () => {
      // "About to end" is out of date the moment it has ended. Sending clears
      // the red banner, and the amber one must not surface in its place.
      const state = after(host(ending), host(signedOut), { kind: 'sending' });
      expect(state.error).toBeUndefined();
      expect(state.signInEnding).toBeUndefined();
    });

    it('does not rise under a failed sign-in from the turn that failed on it', () => {
      // The result frame follows the tagged message that raised the banner, and
      // it can still carry a date.
      const state = after(host(signedOut), host(ending), { kind: 'sending' });
      expect(state.signInEnding).toBeUndefined();
    });

    it('survives a sign-in that did not finish, which changed nothing', () => {
      const state = after(host(ending), host(refused), { kind: 'sending' });
      expect(state.signInEnding).toEqual(ending.notice);
    });
  });

  it('clears the banner when the sign-in lands', () => {
    const state = after(host(signedOut), { kind: 'signInStarted' }, host({ type: 'signedIn' }));
    expect(state.error).toBeUndefined();
    expect(state.errorNeedsSignIn).toBe(false);
    expect(state.signingIn).toBe(false);
  });

  it('takes the warning off a tab when a sign-in lands anywhere', () => {
    const ending = {
      type: 'signInEnding',
      notice: { endsAt: '2026-11-30T05:00:00.000Z', text: 'Your Claude sign-in ends soon.' },
    } as const;
    expect(after(host(ending), host({ type: 'signedIn' })).signInEnding).toBeUndefined();
  });

  it('leaves a failure about something else up when a sign-in lands in another tab', () => {
    expect(after(host(plain), host({ type: 'signedIn' })).error).toBe(plain.message);
  });

  it('makes the button pressable again when the sign-in comes back refused', () => {
    // Missing this leaves a button reading "Finish in the terminal..." for the
    // rest of the session, with no terminal and no way to try again.
    const state = after(host(signedOut), { kind: 'signInStarted' }, host(refused));
    expect(state.signingIn).toBe(false);
    expect(state.errorNeedsSignIn).toBe(true);
    expect(state.error).toBe(refused.message);
  });

  it('makes the button pressable again when the sign-in could not even start', () => {
    const state = after(
      host(signedOut),
      { kind: 'signInStarted' },
      host({ type: 'sessionError', message: 'Claude Code was not found.' })
    );
    expect(state.signingIn).toBe(false);
  });

  it('leaves a running turn alone when the sign-in comes back refused', () => {
    // The button can be pressed while a turn runs, and a turn can start while
    // the terminal is open. Going idle here would make Stop send nothing and
    // treat the next message as a new turn, with the old one still working.
    const state = after(
      host({ type: 'sdkMessage', payload: INIT }),
      { kind: 'signInStarted' },
      host(refused)
    );
    expect(state.busy).toBe(true);
    expect(state.error).toBe(refused.message);
  });

  it('clears both when the user sends anyway', () => {
    // Sending is how the panel has always dismissed an error, and a sign-in
    // offer is an error like any other - a user who ignores it and types is
    // saying they do not want it.
    const state = after(host(signedOut), { kind: 'signInStarted' }, { kind: 'sending' });
    expect(state.error).toBeUndefined();
    expect(state.errorNeedsSignIn).toBe(false);
  });
});
