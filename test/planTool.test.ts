import { describe, it, expect, vi } from 'vitest';
import { ADVANCE_TOOL } from '../src/planNames';

/**
 * The tools are built by the SDK's factories, so they are stood in for here and
 * the handlers are captured. Nothing else about the SDK is involved: a handler
 * is a plain async function taking the model's arguments.
 */
type Handler = (args: unknown) => Promise<{ content: { type: string; text: string }[] }>;

const captured = new Map<
  string,
  { description: string; handler: Handler; options?: Record<string, unknown> }
>();

vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  createSdkMcpServer: (config: unknown) => ({ type: 'sdk', ...(config as object) }),
  tool: (
    name: string,
    description: string,
    _schema: unknown,
    handler: Handler,
    options: Record<string, unknown>
  ) => {
    captured.set(name, { description, handler, options });
    return { name };
  },
}));

import {
  closeFinalStep,
  ADVANCE_TOOL_PERMISSION,
  advanceItems,
  createPlanServer,
  planFromHistory,
  planFromMessage,
  PLAN_SERVER,
  PLAN_TOOL,
  PLAN_TOOL_PERMISSION,
  planReminder,
} from '../src/planTool';
import type { PlanItem } from '../src/planTool';

const plan = (...rows: [string, PlanItem['status']][]): PlanItem[] =>
  rows.map(([title, status]) => ({ title, status }));

/** Build the server, then call one of its tools the way the model would. */
async function call(name: string, args: unknown, current: PlanItem[] = []) {
  createPlanServer(() => current);
  const result = await captured.get(name)!.handler(args);
  return result.content[0].text;
}

/** One assistant message carrying a tool call, as the stream delivers it. */
const said = (parent: string | null, ...content: unknown[]) => ({
  type: 'assistant',
  parent_tool_use_id: parent,
  message: { content },
});

const setCall = (items: PlanItem[]) => ({
  type: 'tool_use',
  id: 't1',
  name: PLAN_TOOL_PERMISSION,
  input: { items },
});

/**
 * The three other shapes a STORED transcript holds, as `getSessionMessages()`
 * hands them back - measured by `scripts/probe-plan-resume.mjs`, which is also
 * where the shape of the assistant messages above was confirmed to survive the
 * round trip to disk unchanged.
 */
const asked = (text: string) => ({
  type: 'user',
  parent_tool_use_id: null,
  message: { role: 'user', content: text },
});

const answered = () => ({
  type: 'user',
  parent_tool_use_id: null,
  message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] },
});

const advanceCall = () => ({
  type: 'tool_use',
  id: 't2',
  name: ADVANCE_TOOL_PERMISSION,
  input: {},
});

describe('the plan tools the CLI does not provide', () => {
  it('names them so the permission rules can reach them', () => {
    // Under a deny-by-default mode an unlisted tool is simply unreachable, and
    // the rules are built from the names rather than typed out twice.
    expect(PLAN_TOOL_PERMISSION).toBe(`mcp__${PLAN_SERVER}__${PLAN_TOOL}`);
    expect(ADVANCE_TOOL_PERMISSION).toBe(`mcp__${PLAN_SERVER}__${ADVANCE_TOOL}`);
  });

  it('always loads both, rather than hiding them behind tool search', () => {
    createPlanServer(() => []);
    // A plan tool the model has to go looking for is one that never gets called.
    expect(captured.get(PLAN_TOOL)!.options).toMatchObject({ alwaysLoad: true });
    expect(captured.get(ADVANCE_TOOL)!.options).toMatchObject({ alwaysLoad: true });
  });

  it('points the expensive tool at the cheap one', () => {
    createPlanServer(() => []);
    // Repeating every step to mark one of them done is why plans were updated
    // in batches. The description has to say there is another way.
    expect(captured.get(PLAN_TOOL)!.description).toContain(ADVANCE_TOOL);
    expect(captured.get(ADVANCE_TOOL)!.description).toContain('THE MOMENT a step is finished');
  });

  it('asks for neither call in a message of its own, and for none after the last step', () => {
    createPlanServer(() => []);
    // A message holding one tool call is a whole request at conversation
    // size. The last step closes at the turn's end (`closeFinalStep`), and
    // the description used to ask for a call there anyway: most of the lone
    // `advance_plan` replies measured were that one.
    const advance = captured.get(ADVANCE_TOOL)!.description;
    expect(advance).toContain('same message as the first tool call of the next step');
    expect(advance).toContain('Do NOT call it after the last step');
    expect(advance).not.toMatch(/after the LAST step too/);
    expect(captured.get(PLAN_TOOL)!.description).toContain('not\nin a message of its own');
  });

  it('counts only completed steps as done', async () => {
    // in_progress is not done. Counting it would have the pin claim progress
    // the work has not made.
    const text = await call(PLAN_TOOL, {
      items: plan(['One', 'completed'], ['Two', 'in_progress'], ['Three', 'pending']),
    });
    expect(text.startsWith('Plan: 1/3 done.')).toBe(true);
  });

  it('names the current step and asks for the next call', async () => {
    // The result is read after every call, which makes it a better place to
    // ask than the description - that is read once.
    const text = await call(PLAN_TOOL, {
      items: plan(['Fix the transport', 'in_progress'], ['Land it', 'pending']),
    });
    expect(text).toContain('Now on "Fix the transport"');
    expect(text).toContain(ADVANCE_TOOL);
  });

  it('says so when the whole plan is done', async () => {
    const text = await call(PLAN_TOOL, {
      items: plan(['One', 'completed'], ['Two', 'completed']),
    });
    expect(text).toBe('Plan: 2/2 done. All steps complete.');
  });

  it('asks for a current step when the model marked none', async () => {
    // The state that stalls the pin: work is under way and nothing says where.
    const text = await call(PLAN_TOOL, {
      items: plan(['One', 'completed'], ['Two', 'pending']),
    });
    expect(text).toContain('No step is marked in_progress');
  });

  it('survives an empty plan instead of dividing by nothing', async () => {
    expect(await call(PLAN_TOOL, { items: [] })).toContain('0/0');
  });
});

describe('advancing a plan without repeating it', () => {
  it('completes the step in progress and starts the next', () => {
    expect(
      advanceItems(plan(['One', 'completed'], ['Two', 'in_progress'], ['Three', 'pending']))
    ).toEqual(plan(['One', 'completed'], ['Two', 'completed'], ['Three', 'in_progress']));
  });

  it('starts the first step when none was in progress', () => {
    // A model that recorded a plan and forgot to open a step still advances
    // into it rather than being told off.
    expect(advanceItems(plan(['One', 'pending'], ['Two', 'pending']))).toEqual(
      plan(['One', 'in_progress'], ['Two', 'pending'])
    );
  });

  it('leaves a finished plan finished', () => {
    // The last advance has nothing after it, and must not reopen anything.
    expect(advanceItems(plan(['One', 'completed'], ['Two', 'in_progress']))).toEqual(
      plan(['One', 'completed'], ['Two', 'completed'])
    );
  });

  it('does not mutate the list it was given', () => {
    const before = plan(['One', 'in_progress'], ['Two', 'pending']);
    advanceItems(before);
    expect(before).toEqual(plan(['One', 'in_progress'], ['Two', 'pending']));
  });

  it('reports the plan as it stands, because the stream already moved it', async () => {
    // The stream is the single writer: `planFromMessage` applies
    // `advanceItems` when the message carrying the call goes past, so by the
    // time this handler runs the list it is handed is already the moved one.
    //
    // Advancing again here moved nothing on screen and told the MODEL the plan
    // was a step further along than it was, so it skipped a step and acted on
    // the wrong one. Measured 2026-08-25 against a five-step plan: the panel
    // showed "1/5, now on step 2" while this answered "2/5, now on step 3".
    const moved = plan(['One', 'completed'], ['Two', 'in_progress']);
    const text = await call(ADVANCE_TOOL, {}, moved);
    expect(text).toContain('1/2 done');
    expect(text).toContain('Now on "Two"');
  });

  it('does not move the list a second time', async () => {
    const text = await call(ADVANCE_TOOL, {}, plan(['One', 'in_progress'], ['Two', 'pending']));
    expect(text).toContain('0/2 done');
    expect(text).toContain('Now on "One"');
  });

  it('closes the plan when the stream has left the last step done', async () => {
    const text = await call(ADVANCE_TOOL, {}, plan(['One', 'completed'], ['Two', 'completed']));
    expect(text).toContain('2/2 done');
    expect(text).toContain('All steps complete');
  });

  it('says what to call first when no plan was recorded', async () => {
    expect(await call(ADVANCE_TOOL, {}, [])).toContain(PLAN_TOOL);
  });
});

describe('reading the plan off the stream', () => {
  it('takes the items straight from the call', () => {
    const items = plan(['One', 'in_progress'], ['Two', 'pending']);
    expect(planFromMessage(said(null, setCall(items)), [])).toEqual(items);
  });

  it('IGNORES a subagent replacing the plan', () => {
    // The bug this whole path exists for: subagents inherit the parent's tools,
    // so any of them can call set_plan - and the main thread's steps vanishing
    // into a subagent's three is indistinguishable from steps being skipped.
    const mine = plan(['One', 'in_progress'], ['Two', 'pending'], ['Three', 'pending']);
    const theirs = plan(['Search', 'in_progress']);
    expect(planFromMessage(said('agent-1', setCall(theirs)), mine)).toBeUndefined();
  });

  it('ignores a subagent advancing the plan too', () => {
    const mine = plan(['One', 'in_progress'], ['Two', 'pending']);
    expect(planFromMessage(said('agent-1', advanceCall()), mine)).toBeUndefined();
  });

  it('advances the list the panel already holds', () => {
    // The call carries no arguments, so the current plan is the only input.
    const mine = plan(['One', 'in_progress'], ['Two', 'pending']);
    expect(planFromMessage(said(null, advanceCall()), mine)).toEqual(
      plan(['One', 'completed'], ['Two', 'in_progress'])
    );
  });

  it('applies a set and an advance in the order they were made', () => {
    // Both can land in one assistant message, and the second must see the first.
    const items = plan(['One', 'in_progress'], ['Two', 'pending']);
    expect(planFromMessage(said(null, setCall(items), advanceCall()), [])).toEqual(
      plan(['One', 'completed'], ['Two', 'in_progress'])
    );
  });

  it('says nothing about a message that touched no plan', () => {
    // Undefined rather than the current list: the caller uses the difference to
    // decide whether anything happened at all.
    expect(planFromMessage(said(null, { type: 'text', text: 'hello' }), [])).toBeUndefined();
    expect(planFromMessage({ type: 'result', subtype: 'success' }, [])).toBeUndefined();
  });

  it('ignores a call with no items rather than emptying the plan', () => {
    // A malformed call must not wipe a plan that is being watched.
    const mine = plan(['One', 'in_progress']);
    const broken = { type: 'tool_use', id: 't1', name: PLAN_TOOL_PERMISSION, input: {} };
    expect(planFromMessage(said(null, broken), mine)).toBeUndefined();
  });
});

describe('closing the last step the model left open', () => {
  it('completes a final step still marked in progress', () => {
    // The reported bug: the plan sat at "3 of 4" with the last step marked
    // running, under a reply saying the work was done. The model closes each
    // step with advance_plan as it goes and then does not call it for the last
    // one - there is no next step to start, so the call looks like a no-op.
    expect(
      closeFinalStep(plan(['One', 'completed'], ['Two', 'completed'], ['Three', 'in_progress']))
    ).toEqual(plan(['One', 'completed'], ['Two', 'completed'], ['Three', 'completed']));
  });

  it('leaves a step alone when work is planned after it', () => {
    // Stopping on step two does not finish step two, and marking it done
    // would be a worse answer than leaving the plan where the model left it.
    expect(
      closeFinalStep(plan(['One', 'completed'], ['Two', 'in_progress'], ['Three', 'pending']))
    ).toBeUndefined();
  });

  it('says nothing about a plan that is already finished', () => {
    expect(closeFinalStep(plan(['One', 'completed']))).toBeUndefined();
  });

  it('says nothing when no step was ever started', () => {
    expect(closeFinalStep(plan(['One', 'pending'], ['Two', 'pending']))).toBeUndefined();
  });

  it('says nothing about a session with no plan', () => {
    expect(closeFinalStep([])).toBeUndefined();
  });

  it('does not mutate the list it was given', () => {
    const before = plan(['One', 'in_progress']);
    closeFinalStep(before);
    expect(before).toEqual(plan(['One', 'in_progress']));
  });
});

/**
 * The reported bug: reload VS Code mid-plan and the plan is gone, and reopening
 * that session afterwards shows no step at all - even though the transcript
 * still holds every `set_plan` and `advance_plan` call.
 *
 * `scripts/probe-plan-resume.mjs` settled how it has to be fixed. A resumed
 * query replays NOTHING through the stream - 20 seconds on a resumed session
 * produced only hook frames and zero plan tool calls - while
 * `getSessionMessages()` hands back both calls with their inputs intact. So the
 * plan is rebuilt from the transcript the panel already reads, not waited for.
 */
describe('rebuilding the plan from a stored transcript', () => {
  it('brings back a plan a reload interrupted mid-flight', () => {
    const history = [
      asked('do the thing'),
      said(null, setCall(plan(['One', 'in_progress'], ['Two', 'pending'], ['Three', 'pending']))),
      answered(),
      said(null, advanceCall()),
      answered(),
      // Cut off here, exactly as a killed window leaves it: a tool call issued
      // and nothing that answered it.
      said(null, { type: 'tool_use', id: 'r1', name: 'Read', input: {} }),
    ];
    expect(planFromHistory(history)).toEqual(
      plan(['One', 'completed'], ['Two', 'in_progress'], ['Three', 'pending'])
    );
  });

  it('is empty for a transcript that never planned anything', () => {
    expect(planFromHistory([asked('hi'), said(null, { type: 'text', text: 'hello' })])).toEqual([]);
  });

  it('takes the plan the model last recorded, not the first', () => {
    const history = [
      asked('do it'),
      said(null, setCall(plan(['Old', 'in_progress']))),
      answered(),
      said(null, setCall(plan(['New one', 'in_progress'], ['New two', 'pending']))),
      answered(),
    ];
    expect(planFromHistory(history)).toEqual(plan(['New one', 'in_progress'], ['New two', 'pending']));
  });

  it('IGNORES a subagent plan stored in the transcript', () => {
    // The same guard `planFromMessage` carries live, which the fold would lose
    // if it read the blocks itself rather than going through it.
    const history = [
      asked('do it'),
      said(null, setCall(plan(['One', 'in_progress'], ['Two', 'pending']))),
      answered(),
      said('agent-1', setCall(plan(['Search', 'in_progress']))),
      answered(),
    ];
    expect(planFromHistory(history)).toEqual(plan(['One', 'in_progress'], ['Two', 'pending']));
  });

  it('closes the last step when the transcript ends on a finished reply', () => {
    // `closeFinalStep` runs live off a `result` frame, and a transcript stores
    // no result frames at all (measured: getSessionMessages returns only
    // user/assistant/system). Without this, every session whose model forgot
    // the final advance_plan - which it routinely does - would reopen showing a
    // pin that says work is still running under a reply saying it is done.
    const history = [
      asked('do it'),
      said(null, setCall(plan(['One', 'in_progress'], ['Two', 'pending']))),
      answered(),
      said(null, advanceCall()),
      answered(),
      said(null, { type: 'text', text: 'DONE' }),
    ];
    expect(planFromHistory(history)).toEqual(plan(['One', 'completed'], ['Two', 'completed']));
  });

  it('closes it when the user has since spoken again', () => {
    // A turn the user answered is a turn that ended, whatever it ended on.
    const history = [
      asked('first'),
      said(null, setCall(plan(['One', 'in_progress']))),
      answered(),
      said(null, { type: 'text', text: 'done' }),
      asked('second'),
    ];
    expect(planFromHistory(history)).toEqual(plan(['One', 'completed']));
  });

  it('closes it at a finished turn even when a LATER turn was cut off', () => {
    // Since 2026-11-21 the model is told not to call advance_plan for the
    // last step, so its close is only ever live. A reload during the next
    // turn leaves a transcript that ends mid-turn, and the finished plan came
    // back as still running (found in review).
    const history = [
      asked('first'),
      said(null, setCall(plan(['One', 'completed'], ['Two', 'in_progress']))),
      answered(),
      said(null, { type: 'text', text: 'done' }),
      asked('something else'),
      said(null, { type: 'tool_use', id: 'b1', name: 'Bash', input: { command: 'ls' } }),
    ];
    expect(planFromHistory(history)).toEqual(plan(['One', 'completed'], ['Two', 'completed']));
  });

  it('does not close it after a turn the user stopped', () => {
    // Live, a stopped turn ends on an error result and the step stays open.
    const history = [
      asked('first'),
      said(null, setCall(plan(['One', 'completed'], ['Two', 'in_progress']))),
      answered(),
      said(null, { type: 'text', text: 'Halfway through the' }),
      asked('[Request interrupted by user]'),
      asked('try it another way'),
      said(null, { type: 'tool_use', id: 'b1', name: 'Bash', input: { command: 'ls' } }),
    ];
    expect(planFromHistory(history)).toEqual(plan(['One', 'completed'], ['Two', 'in_progress']));
  });

  it("does not close it at the CLI's own line for a turn a reload cut off", () => {
    const history = [
      asked('first'),
      said(null, setCall(plan(['One', 'completed'], ['Two', 'in_progress']))),
      answered(),
      { type: 'assistant', parent_tool_use_id: null, message: { model: '<synthetic>', content: [{ type: 'text', text: 'No response requested.' }] } },
      asked('carry on'),
      said(null, { type: 'tool_use', id: 'b1', name: 'Bash', input: { command: 'ls' } }),
    ];
    expect(planFromHistory(history)).toEqual(plan(['One', 'completed'], ['Two', 'in_progress']));
  });

  it('does not close it at the end of a transcript the user stopped', () => {
    const history = [
      asked('first'),
      said(null, setCall(plan(['One', 'completed'], ['Two', 'in_progress']))),
      answered(),
      said(null, { type: 'text', text: 'Halfway through the' }),
      asked('[Request interrupted by user]'),
    ];
    expect(planFromHistory(history)).toEqual(plan(['One', 'completed'], ['Two', 'in_progress']));
  });

  it('does not close it at a tool result in the middle of a turn', () => {
    const history = [
      asked('first'),
      said(null, setCall(plan(['One', 'completed'], ['Two', 'in_progress']))),
      answered(),
      said(null, { type: 'tool_use', id: 'b1', name: 'Bash', input: { command: 'ls' } }),
      answered(),
      said(null, { type: 'tool_use', id: 'b2', name: 'Bash', input: { command: 'pwd' } }),
    ];
    expect(planFromHistory(history)).toEqual(plan(['One', 'completed'], ['Two', 'in_progress']));
  });

  it('leaves the last step running when the transcript stops mid-turn', () => {
    // The turn was cut off with a tool result the model never got to read, so
    // nothing says that step finished - and claiming it did is the worse of the
    // two wrong answers, per `closeFinalStep`'s own rule.
    const history = [
      asked('do it'),
      said(null, setCall(plan(['One', 'in_progress'], ['Two', 'pending']))),
      answered(),
      said(null, advanceCall()),
      answered(),
    ];
    expect(planFromHistory(history)).toEqual(plan(['One', 'completed'], ['Two', 'in_progress']));
  });

  it('reads an empty transcript without falling over', () => {
    expect(planFromHistory([])).toEqual([]);
  });
});

describe('the reminder that reaches a model which forgot', () => {
  // nudge() is the RETURN VALUE of the two tools, so it only ever answers a
  // model that has already remembered. This is the same line for a turn where
  // neither tool was called - it rides in on the user's own message, which is
  // the one path the model cannot skip.
  const open = [
    { title: 'First', status: 'completed' as const },
    { title: 'Second', status: 'in_progress' as const },
    { title: 'Third', status: 'pending' as const },
  ];

  it('says where the plan stands and what to call next', () => {
    // The bare tool name, not the mcp__ permission spelling: this is read by
    // the model, which calls the tool by the name it is offered under.
    expect(planReminder(open)).toBe(
      `Plan: 1/3 done. Now on "Second" - call ${ADVANCE_TOOL} the moment it is done.`
    );
  });

  it('says nothing when there is no plan', () => {
    // Most sessions never set one. A reminder about a plan that does not exist
    // is noise on every turn of every one of them.
    expect(planReminder([])).toBeUndefined();
  });

  it('says nothing when every step is closed', () => {
    // The work is over. Repeating the plan then is the crying-wolf case: it
    // fires when nothing is wrong, which is how a reader learns to skip it.
    expect(
      planReminder([
        { title: 'First', status: 'completed' },
        { title: 'Second', status: 'completed' },
      ])
    ).toBeUndefined();
  });

  it('speaks up when a plan exists but nothing is marked as running', () => {
    // The other half of the drift: a plan set and then never entered.
    expect(planReminder([{ title: 'First', status: 'pending' }])).toContain(
      'No step is marked in_progress'
    );
  });

  it('names the last step as the last one, and asks for no call to close it', () => {
    // The turn's end closes it. Asking for the call here would spend a
    // request on a step the panel is about to close by itself.
    const said = planReminder([
      { title: 'First', status: 'completed' },
      { title: 'Last', status: 'in_progress' },
    ]);
    expect(said).toContain('the last step');
    expect(said).toContain('closes by itself when your turn ends');
    expect(said).toContain(`do not call ${ADVANCE_TOOL}`);
  });
});
