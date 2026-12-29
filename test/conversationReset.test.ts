import { describe, it, expect } from 'vitest';
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { emptyPlan, foldPlan } from '../src/sessionManager/planFold';
import { afterReset, clearedTitle } from '../webview-ui/src/session/conversationReset';
import { withArrival } from '../webview-ui/src/session/arrival';
import { buildSessionView } from '../webview-ui/src/session/reducer';
import { INITIAL_PANEL_STATE, reducePanelState } from '../webview-ui/src/session/panelState';
import type { PanelAction } from '../webview-ui/src/session/panelState';
import type { HostToWebviewMessage } from '../src/types';
import type { RawMessage } from '../webview-ui/src/session/types';

/**
 * `/clear` in the panel, which the CLI announces with `conversation_reset`.
 *
 * The frame's shape is measured, not read off the typings:
 * `scripts/probe-conversation-reset.mjs` against 2.1.288 (2026-10-03) got
 * `trigger: 'clear'`, the client's own send uuid back as
 * `user_message_uuid`, a `timestamp`, and then a NEW session id on every
 * frame after it, starting with an init and a `num_turns: 0` result whose
 * cost had dropped to 0. An ordinary turn before it produced no such frame.
 */

const CLEAR_UUID = '00000000-0000-4000-8000-000000000004';

function reset(extra: Record<string, unknown> = {}): RawMessage {
  return {
    type: 'conversation_reset',
    new_conversation_id: '00000000-0000-4000-8000-000000000005',
    trigger: 'clear',
    user_message_uuid: CLEAR_UUID,
    timestamp: '2026-10-04T00:56:04.240Z',
    uuid: '00000000-0000-4000-8000-000000000006',
    session_id: '00000000-0000-4000-8000-000000000007',
    ...extra,
  } as RawMessage;
}

/** A bubble this panel invented on send, the shape `App.tsx`'s `send` builds. */
function sent(text: string, sendUuid: string): RawMessage {
  return { type: 'user', parent_tool_use_id: null, message: { content: text }, sendUuid };
}

const REPLY: RawMessage = {
  type: 'assistant',
  parent_tool_use_id: null,
  message: { id: 'm1', content: [{ type: 'text', text: 'ok' }] },
};
const DONE: RawMessage = { type: 'result', subtype: 'success', duration_ms: 1200, num_turns: 1 };
/** What the CLI answers the `/clear` itself with, under the new session id. */
const CLEAR_RECEIPT: RawMessage = {
  type: 'result',
  subtype: 'success',
  duration_ms: 3,
  num_turns: 0,
  result: '',
  total_cost_usd: 0,
};

describe('the transcript after /clear', () => {
  it('keeps the /clear bubble, then the reset, and drops the conversation before it', () => {
    const before = [sent('fix the parser', 'u1'), REPLY, DONE, sent('/clear', CLEAR_UUID)];
    const frame = reset();
    expect(afterReset(before, frame)).toEqual([before[3], frame]);
  });

  it('drops the running turn a queued /clear waited behind', () => {
    // A /clear typed during a turn is queued by the CLI and runs after it, so
    // the frames between the bubble and the reset are the OLD conversation's.
    const before = [sent('fix the parser', 'u1'), sent('/clear', CLEAR_UUID), REPLY, DONE];
    const frame = reset();
    expect(afterReset(before, frame)).toEqual([before[1], frame]);
  });

  it('keeps a message typed after the /clear, which is the next conversation', () => {
    const later = sent('now the lexer', 'u3');
    const before = [sent('fix the parser', 'u1'), sent('/clear', CLEAR_UUID), REPLY, later];
    const frame = reset();
    expect(afterReset(before, frame)).toEqual([before[1], frame, later]);
  });

  it('starts from the reset alone when no bubble of ours asked for it', () => {
    // Typed on the phone, a plan approved with a fresh context, or an older
    // CLI that sends no uuid: the SDK says to reset on every frame whatever
    // its trigger, and without the anchor nothing before it can be placed.
    const before = [sent('fix the parser', 'u1'), REPLY, DONE];
    const frame = reset({ trigger: 'plan_mode_exit', user_message_uuid: undefined });
    expect(afterReset(before, frame)).toEqual([frame]);
  });

  it('keeps a background command still running, which /clear does not stop', () => {
    // Measured, scripts/probe-background-edges.mjs: the command's output went
    // on growing after the reset, and its notification came later naming the
    // same call. Only the call comes with it, not the rest of its message.
    const call: RawMessage = {
      type: 'assistant',
      parent_tool_use_id: null,
      message: {
        id: 'm-dev',
        content: [
          { type: 'text', text: 'Starting the server.' },
          { type: 'tool_use', id: 'tu-dev', name: 'Bash', input: { command: 'npm run dev', run_in_background: true } },
        ],
      },
    };
    const started: RawMessage = {
      type: 'system',
      subtype: 'task_started',
      task_id: 'b1',
      tool_use_id: 'tu-dev',
      is_backgrounded: true,
      task_type: 'local_bash',
    };
    const finishedCall: RawMessage = {
      type: 'assistant',
      parent_tool_use_id: null,
      message: { id: 'm-old', content: [{ type: 'tool_use', id: 'tu-old', name: 'Bash', input: { command: 'ls' } }] },
    };
    const finishedStart: RawMessage = { ...started, task_id: 'b0', tool_use_id: 'tu-old' };
    const finishedEnd: RawMessage = { type: 'system', subtype: 'task_notification', tool_use_id: 'tu-old', status: 'completed' };
    const clear = sent('/clear', CLEAR_UUID);
    const frame = reset();
    const kept = afterReset([finishedCall, finishedStart, finishedEnd, call, started, DONE, clear], frame);
    expect(kept).toEqual([
      clear,
      frame,
      { ...call, message: { ...call.message, content: [(call.message!.content as unknown[])[1]] } },
      started,
    ]);
    const view = buildSessionView(kept);
    expect(view.main.map((item) => item.kind)).toEqual(['user', 'cleared', 'tool']);
    expect(view.main[2]).toMatchObject({ status: 'running', taskId: 'b1' });
  });

  it('keeps a command that was moved to the background while it ran', () => {
    // It started in the foreground, so its own `task_started` says so and the
    // move is a later frame that names only the task.
    const call: RawMessage = {
      type: 'assistant',
      parent_tool_use_id: null,
      message: { id: 'm-test', content: [{ type: 'tool_use', id: 'tu-test', name: 'Bash', input: { command: 'npm test' } }] },
    };
    const started: RawMessage = {
      type: 'system',
      subtype: 'task_started',
      task_id: 'b2',
      tool_use_id: 'tu-test',
      is_backgrounded: false,
      task_type: 'local_bash',
    };
    const moved: RawMessage = { type: 'system', subtype: 'task_updated', task_id: 'b2', patch: { is_backgrounded: true } };
    const clear = sent('/clear', CLEAR_UUID);
    const running = (frames: RawMessage[]) =>
      buildSessionView(afterReset([...frames, DONE, clear], reset())).main.filter((item) => item.kind === 'tool');
    expect(running([call, started, moved])).toMatchObject([{ status: 'running', taskId: 'b2' }]);
    // One nobody moved belongs to the turn, and goes with it.
    expect(running([call, started])).toEqual([]);
  });

  it('keeps the time it arrived on a frame from an emitter that sends none', () => {
    const frame = withArrival(reset({ timestamp: undefined }), '2026-10-04T01:00:00.000Z');
    const [kept] = afterReset([], frame);
    expect(kept.timestamp).toBe('2026-10-04T01:00:00.000Z');
    // And an emitter's own time wins over the arrival.
    expect(withArrival(reset(), '2026-10-04T01:00:00.000Z').timestamp).toBe('2026-10-04T00:56:04.240Z');
  });
});

describe('the line /clear leaves in the transcript', () => {
  it('draws the bubble and a cleared line, and no "Done" for the command itself', () => {
    const view = buildSessionView([sent('/clear', CLEAR_UUID), reset(), CLEAR_RECEIPT]);
    expect(view.main.map((item) => item.kind)).toEqual(['user', 'cleared']);
    expect(view.main[1]).toMatchObject({
      kind: 'cleared',
      at: '2026-10-04T00:56:04.240Z',
      trigger: 'clear',
    });
  });

  it('draws no "Done" under a message typed after the /clear and still waiting', () => {
    // A /clear queued behind a turn, and a message queued behind it: the reset
    // keeps that message below the cleared line, and the receipt lands under it.
    const view = buildSessionView([
      sent('/clear', CLEAR_UUID),
      reset(),
      sent('now the lexer', 'u3'),
      CLEAR_RECEIPT,
    ]);
    expect(view.main.map((item) => item.kind)).toEqual(['user', 'cleared', 'user']);
  });

  it('still marks the end of the first real turn after it', () => {
    const view = buildSessionView([
      sent('/clear', CLEAR_UUID),
      reset(),
      CLEAR_RECEIPT,
      sent('now the lexer', 'u3'),
      REPLY,
      DONE,
    ]);
    expect(view.main.at(-1)).toMatchObject({ kind: 'note', text: 'Done in 1s' });
  });
});

describe('the hover on the cleared line', () => {
  const clock = (at: Date) => at.toISOString().slice(11, 16);

  it('says when, and where the earlier conversation went', () => {
    expect(clearedTitle({ at: '2026-10-04T00:56:04.240Z', trigger: 'clear' }, clock)).toBe(
      'Cleared at 00:56. The earlier conversation is still in Recent sessions.'
    );
  });

  it('names a plan approved with a fresh context', () => {
    expect(clearedTitle({ at: '2026-10-04T00:56:04.240Z', trigger: 'plan_mode_exit' }, clock)).toMatch(
      /^Cleared when the plan was approved at 00:56\./
    );
  });

  it('drops the time it cannot read rather than printing Invalid Date', () => {
    expect(clearedTitle({ at: 'yesterday', trigger: 'something-new' }, clock)).toBe(
      'Cleared. The earlier conversation is still in Recent sessions.'
    );
  });
});

describe('what /clear leaves above the transcript', () => {
  const host = (message: HostToWebviewMessage): PanelAction => ({ kind: 'host', message });

  it('keeps an unanswered card, which a background subagent can still be waiting on', () => {
    // The reset closes no process. The host still holds the ask, so taking
    // the card away would leave it answerable from nowhere. (The plan pin goes
    // by the host's own empty `plan`, posted before the reset - see below.)
    const state = reducePanelState(
      INITIAL_PANEL_STATE,
      host({
        type: 'permissionRequest',
        request: { requestId: 'r1', toolUseId: 'tu-r1', toolName: 'Bash', title: 'Run ls', canRemember: true },
      })
    );
    const after = reducePanelState(state, host({ type: 'sdkMessage', payload: reset() }));
    expect(after.asks.map((ask) => ask.requestId)).toEqual(['r1']);
  });

  it('allocates nothing', () => {
    expect(reducePanelState(INITIAL_PANEL_STATE, host({ type: 'sdkMessage', payload: reset() }))).toBe(
      INITIAL_PANEL_STATE
    );
  });
});

describe('the plan the host holds across /clear', () => {
  it('is emptied and announced, so advance_plan cannot move the old one', () => {
    // The plan tool's answers and its drift reminder read this state. Left
    // standing, the next conversation's `advance_plan` advanced a plan from a
    // conversation the model no longer has.
    const state = emptyPlan();
    state.items = [{ title: 'Read the code', status: 'in_progress' }];
    const shown: unknown[] = [];
    foldPlan(state, reset() as unknown as SDKMessage, (items) => shown.push(items));
    expect(state.items).toEqual([]);
    expect(shown).toEqual([[]]);
  });

  it('forgets a dismissal, which belonged to the conversation that is gone', () => {
    const state = emptyPlan();
    state.dismissed = true;
    foldPlan(state, reset() as unknown as SDKMessage, () => {});
    expect(state.dismissed).toBe(false);
  });

  it('closes no step on the /clear receipt that follows', () => {
    // The receipt is a `success` result, which is what closes a plan's last
    // open step. By then there is no plan, and there must not be one again.
    const state = emptyPlan();
    state.items = [{ title: 'Read the code', status: 'in_progress' }];
    const shown: unknown[] = [];
    foldPlan(state, reset() as unknown as SDKMessage, (items) => shown.push(items));
    foldPlan(state, CLEAR_RECEIPT as unknown as SDKMessage, (items) => shown.push(items));
    expect(state.items).toEqual([]);
    expect(shown).toEqual([[]]);
  });
});
