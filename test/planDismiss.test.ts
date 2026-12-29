import { describe, it, expect, vi, beforeEach } from 'vitest';
import { emptyPlan, foldPlan } from '../src/sessionManager/planFold';
import { PLAN_SERVER, PLAN_TOOL, ADVANCE_TOOL } from '../src/planNames';
import type { PlanItem } from '../src/planTool';
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';

/**
 * Dismissing a plan, asked for on 2026-08-27.
 *
 * The pin had exactly one way to go - every step completed - so a plan the
 * conversation walked away from stayed above the composer with a spinner on a
 * step nobody was doing.
 *
 * The button is the small part. The plan is held in THREE places and a
 * dismissal has to answer for all of them, which is what this file is about:
 * the host's copy (what the next `advance_plan` moves), the drift reminder
 * hook (which injects the open steps into every prompt the reader sends), and
 * the finished-plan card (which a cancelled plan must NOT file).
 *
 * The decision inside it, settled 2026-08-28: the model IS told. Not telling
 * it is not the cheap option it looks like - `advance_plan` over an empty list
 * already answers "no plan recorded yet, call set_plan first", which reads as
 * an oversight and is answered by recording the same plan again. The pin comes
 * straight back inside a turn and nothing anywhere says why.
 */

const captured = new Map<string, { handler: (args: unknown) => Promise<{ content: { text: string }[] }> }>();

vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  createSdkMcpServer: (options: { tools: unknown[] }) => ({ type: 'sdk', ...options }),
  tool: (
    name: string,
    description: string,
    schema: unknown,
    handler: (args: unknown) => Promise<{ content: { text: string }[] }>,
    options: unknown
  ) => {
    captured.set(name, { handler });
    return { name, description, schema, options };
  },
}));

const { createPlanServer } = await import('../src/planTool');

const plan = (...rows: [string, PlanItem['status']][]): PlanItem[] =>
  rows.map(([title, status]) => ({ title, status }));

/** An assistant message carrying a plan tool call, as the stream delivers it. */
const setPlan = (items: PlanItem[]): SDKMessage =>
  ({
    type: 'assistant',
    parent_tool_use_id: null,
    message: {
      content: [{ type: 'tool_use', name: `mcp__${PLAN_SERVER}__${PLAN_TOOL}`, input: { items } }],
    },
  }) as unknown as SDKMessage;

const advance = (): SDKMessage =>
  ({
    type: 'assistant',
    parent_tool_use_id: null,
    message: {
      content: [{ type: 'tool_use', name: `mcp__${PLAN_SERVER}__${ADVANCE_TOOL}`, input: {} }],
    },
  }) as unknown as SDKMessage;

beforeEach(() => {
  captured.clear();
});

describe('what advance_plan says after a dismissal', () => {
  const answer = async (dismissed: boolean) => {
    createPlanServer(
      () => [],
      () => dismissed
    );
    const result = await captured.get(ADVANCE_TOOL)!.handler({});
    return result.content[0].text;
  };

  it('reports the dismissal rather than an empty session', async () => {
    const text = await answer(true);
    expect(text).toContain('dismissed');
    // The two causes of an empty plan want opposite answers, and this is the
    // half that was missing. "Not recorded yet" is an invitation.
    expect(text).not.toContain('No plan recorded yet');
  });

  it('names the tool, so re-recording is offered rather than implied', async () => {
    // Offered and not implied: the model may well still need a plan, it just
    // must not restore the one that was thrown away.
    const text = await answer(true);
    expect(text).toContain(PLAN_TOOL);
    expect(text).toContain('Do not restore it');
  });

  it('still says the ordinary thing on a session that never had a plan', async () => {
    expect(await answer(false)).toContain('No plan recorded yet');
  });

  it('defaults to the ordinary thing when no reader is passed at all', async () => {
    // Every existing caller and the whole unit suite build the server with one
    // argument. A default that reported a dismissal would be wrong everywhere.
    createPlanServer(() => []);
    const result = await captured.get(ADVANCE_TOOL)!.handler({});
    expect(result.content[0].text).toContain('No plan recorded yet');
  });
});

describe('the dismissed flag on the plan state', () => {
  it('starts false, because an unstarted session is not a dismissal', () => {
    expect(emptyPlan().dismissed).toBe(false);
  });

  it('clears the moment the model records a real plan', () => {
    // A plan on screen again means the reader got one they did want, rather
    // than the dismissed one returning - so the flag is spent.
    const state = emptyPlan();
    state.dismissed = true;
    foldPlan(state, setPlan(plan(['Read the code', 'in_progress'])), () => {});
    expect(state.dismissed).toBe(false);
    expect(state.items).toHaveLength(1);
  });

  it('survives an advance_plan that records nothing', () => {
    // `advanceItems` over an empty list is also a "plan" as far as the fold is
    // concerned. Clearing on that would let a stray advance after a dismissal
    // undo it with nothing recorded - and the model would then be told the
    // plan was merely missing, which is the wrong answer again.
    const state = emptyPlan();
    state.dismissed = true;
    foldPlan(state, advance(), () => {});
    expect(state.dismissed).toBe(true);
    expect(state.items).toEqual([]);
  });
});

describe('the drift reminder after a dismissal', () => {
  it('says nothing, because the hook already says nothing about an empty list', async () => {
    // Worth pinning rather than assuming: this is the place a dismissal goes
    // wrong INVISIBLY. The pin being gone is obvious; a hook still injecting
    // the old steps into every prompt is not, and it would keep steering the
    // model with nothing on screen to explain it.
    const { planReminder } = await import('../src/planTool');
    expect(planReminder([])).toBeUndefined();
  });
});

/**
 * The manager's own method, which is the only place the three copies move
 * together. Its own describe because it needs the SDK mocked as a query
 * rather than as a tool server, and the mock above is the tool one.
 */
describe('SessionManager.dismissPlan', () => {
  it('empties the list, sets the flag, and tells the panel', async () => {
    const { SessionManager } = await import('../src/sessionManager');
    const manager = new SessionManager();
    manager.restorePlan(plan(['Read the code', 'completed'], ['Write the fix', 'in_progress']));

    const seen: PlanItem[][] = [];
    manager.on('plan', (items) => seen.push(items));
    manager.dismissPlan();

    // The panel is told, so the pin goes at once rather than on the next turn.
    expect(seen).toEqual([[]]);
    // And the empty list is what stops a finished-plan card being filed: the
    // panel only files one for a plan WITH steps, all completed. A dismissal
    // that left the steps in place and marked them done would drop a receipt
    // for work nobody did.
    expect(seen[0]).toHaveLength(0);
  });

  it('makes the next advance_plan report a dismissal rather than an empty session', async () => {
    // End to end through the real manager: the flag it sets is the one the
    // tool reads. Asserted through what the MODEL is told, because that is the
    // half that decides whether the pin comes back.
    const { SessionManager } = await import('../src/sessionManager');
    const manager = new SessionManager();
    manager.restorePlan(plan(['Write the fix', 'in_progress']));
    manager.dismissPlan();

    createPlanServer(
      () => manager.planItems(),
      () => manager.planWasDismissed()
    );
    const result = await captured.get(ADVANCE_TOOL)!.handler({});
    expect(result.content[0].text).toContain('dismissed');
  });
});

/**
 * The line the reader gets back, added 2026-08-28 after the dismissal shipped
 * and was reported as "I dismissed the plan and the model wrote nothing".
 *
 * That was true and by design - dismissing runs no turn, so nothing is sent
 * and nothing comes back - but "by design" is not what it looks like from the
 * seat: the pin vanishes and nothing anywhere says anyone meant it. So the
 * panel writes its own line, the same `note` kind the CLI's reports use for a
 * model switch.
 */
describe('the line a dismissal leaves behind', () => {
  it('is a note rather than a turn', async () => {
    const { buildSessionView } = await import('../webview-ui/src/session/reducer');
    const view = buildSessionView([
      { type: 'companion_note', parent_tool_use_id: null, text: 'Plan dismissed' },
    ] as never);
    expect(view.main).toEqual([{ kind: 'note', id: 'i0', text: 'Plan dismissed' }]);
    // Not counted as a turn: a note is something that HAPPENED, not something
    // anyone said, and the turn count scopes the live strip and the rewind
    // points.
    expect(view.turns).toBe(0);
  });

  it('is ignored when it carries no words', async () => {
    const { buildSessionView } = await import('../webview-ui/src/session/reducer');
    expect(
      buildSessionView([{ type: 'companion_note', parent_tool_use_id: null } as never]).main
    ).toEqual([]);
    expect(
      buildSessionView([
        { type: 'companion_note', parent_tool_use_id: null, text: '' } as never,
      ]).main
    ).toEqual([]);
  });
});

/**
 * The FOURTH place a plan lives, and the one the first version of this missed.
 *
 * Reported 2026-08-28, straight after it shipped: dismiss the plan, the note
 * appears, reload the window - and the pin is back. The panel had cleared its
 * own copy, the host's and the drift hook's, and none of that reaches the
 * TRANSCRIPT, which is what `planFromHistory` rebuilds the plan from on every
 * reopen. `set_plan` is in there; a dismissal never can be, because nothing the
 * panel invents is written to it.
 *
 * The same shape as the workflow rows fixed earlier the same day, and it
 * should have been caught by it: anything the panel decides for itself has to
 * be kept beside the session or it does not survive a reload.
 */
describe('a dismissal that has to survive a reload', () => {
  it('identifies a plan by its titles, not its statuses', async () => {
    const { planSignature } = await import('../src/planTool');
    // Why it matters: `advance_plan` calls the model made AFTER the dismissal
    // are still in the transcript, so the rebuilt list can carry the same
    // steps at different statuses. Keying on status would let the dismissed
    // plan back in under a signature that no longer matched.
    expect(planSignature(plan(['Read', 'in_progress'], ['Write', 'pending']))).toBe(
      planSignature(plan(['Read', 'completed'], ['Write', 'in_progress']))
    );
    // A different plan is a different signature.
    expect(planSignature(plan(['Read', 'pending']))).not.toBe(
      planSignature(plan(['Something else', 'pending']))
    );
    // And an empty plan is not the same as any plan.
    expect(planSignature([])).not.toBe(planSignature(plan(['Read', 'pending'])));
  });

  it('restores a session with the plan already dismissed', async () => {
    const { SessionManager } = await import('../src/sessionManager');
    const manager = new SessionManager();
    // What the panel does on resume when the stored signature matches: hand
    // over an EMPTY plan, and say it was dismissed rather than never recorded.
    manager.restorePlan([], true);

    expect(manager.planItems()).toEqual([]);
    expect(manager.planWasDismissed()).toBe(true);
  });

  it('restores an ordinary session as not dismissed', async () => {
    // The default, and every existing caller: `restorePlan(items)` with one
    // argument must not silently mark a live plan as thrown away.
    const { SessionManager } = await import('../src/sessionManager');
    const manager = new SessionManager();
    manager.restorePlan(plan(['Read the code', 'in_progress']));
    expect(manager.planWasDismissed()).toBe(false);
    expect(manager.planItems()).toHaveLength(1);
  });

  it('clears the flag when a resumed session records a plan again', async () => {
    const { SessionManager } = await import('../src/sessionManager');
    const manager = new SessionManager();
    manager.restorePlan([], true);
    // The model records a real plan on the resumed session. The dismissal is
    // spent - and the panel drops the stored signature on the same event, so
    // the same steps recorded again are NOT suppressed by the next reload.
    manager.restorePlan(plan(['A new plan', 'in_progress']));
    expect(manager.planWasDismissed()).toBe(false);
  });
});

describe('the per-session record the dismissal is kept in', () => {
  it('remembers and forgets one session without touching another', async () => {
    const { rememberForSession, forgetForSession, dismissedPlanFor } = await import(
      '../src/sessionState'
    );
    let stored = rememberForSession<string>(undefined, 'tab-a', 'sig-a');
    stored = rememberForSession<string>(stored, 'tab-b', 'sig-b');
    expect(dismissedPlanFor(stored, 'tab-a')).toBe('sig-a');

    stored = forgetForSession(stored, 'tab-a');
    expect(dismissedPlanFor(stored, 'tab-a')).toBeUndefined();
    expect(dismissedPlanFor(stored, 'tab-b')).toBe('sig-b');
  });

  it('reads nothing out of a stored value of the wrong shape', async () => {
    // globalState outlives the code that wrote it, and this key holds a plain
    // string where its neighbour holds an object.
    const { dismissedPlanFor } = await import('../src/sessionState');
    expect(dismissedPlanFor({ tab: 42 } as never, 'tab')).toBeUndefined();
    expect(dismissedPlanFor({ tab: '' }, 'tab')).toBeUndefined();
    expect(dismissedPlanFor(undefined, 'tab')).toBeUndefined();
  });
});
