import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { ADVANCE_TOOL, PLAN_SERVER, PLAN_TOOL } from './planNames';
import { isStopLine } from './plumbingTurns';
import { said } from './toolResult';

export {
  ADVANCE_TOOL,
  ADVANCE_TOOL_PERMISSION,
  PLAN_SERVER,
  PLAN_TOOL,
  PLAN_TOOL_PERMISSION,
} from './planNames';

export type PlanItem = {
  title: string;
  status: 'pending' | 'in_progress' | 'completed';
};

const SET_DESCRIPTION = [
  'Record the plan for the current task so the user can watch progress live.',
  'Each call replaces the whole list, so always send every step.',
  '',
  'Call it when the work needs more than one step - every step pending, the',
  'first one in_progress - and again if the plan itself changes: a step turns',
  'out to be unnecessary, or a new one is needed.',
  '',
  'Send it in the same message as the first tool call of the first step, not',
  'in a message of its own.',
  '',
  'Make each step end at something you can CHECK - a test run, a file written,',
  'a question answered. A step that ends at nothing in particular has no moment',
  'to close it, which is how a plan ends up filled in all at once at the end.',
  '',
  `To simply finish a step and start the next one, call ${ADVANCE_TOOL} instead.`,
  'It takes no arguments and does not make you repeat the list.',
  '',
  'Exactly one step is in_progress at a time.',
].join('\n');

const ADVANCE_DESCRIPTION = [
  'Mark the step being worked on as completed and start the next one.',
  'Takes no arguments: it moves the plan already recorded.',
  '',
  'Call this THE MOMENT a step is finished, as the next one begins.',
  'Marking everything completed in one call at the end defeats the point -',
  'this is watched to know where the work has got to while it is still running.',
  '',
  'Send it in the same message as the first tool call of the next step. A',
  'message holding only this call is a whole extra request the user waits for.',
  '',
  'Do NOT call it after the last step. That step closes by itself when your',
  'turn ends, and a call there only puts a request in front of your reply.',
].join('\n');

/**
 * Close the step in progress and open the next.
 *
 * Pure, and shared: the tool call returns the new list to the model, and the
 * panel recomputes the same thing when it sees the call go past in the stream.
 * One implementation, so the two can never disagree.
 */
export function advanceItems(items: PlanItem[]): PlanItem[] {
  const moved = items.map((item) =>
    item.status === 'in_progress' ? { ...item, status: 'completed' as const } : item
  );
  const next = moved.findIndex((item) => item.status === 'pending');
  if (next === -1) {
    return moved;
  }
  return moved.map((item, index) =>
    index === next ? { ...item, status: 'in_progress' as const } : item
  );
}

/**
 * Close the step still marked in progress when a turn ends successfully.
 *
 * This is how the last step closes, and the only way: the tool's description
 * tells the model NOT to call `advance_plan` for it. A call there has nothing
 * to start, so it is a message holding one tool call - a whole request at
 * conversation size, in front of the reply the user is waiting for. Until
 * 2026-11-21 the description asked for that call anyway, and of 76 replies
 * that carried `advance_plan` alone on this machine, 58 were this one. Left
 * to the model it was also routinely forgotten, and the plan sat at "3 of 4"
 * with its final step marked running under a reply saying the work was done.
 *
 * Only the last step, and only on a turn that ended successfully. A step with
 * work planned after it was not finished just because the turn stopped, and
 * saying otherwise is a worse answer than leaving the plan where it was left.
 */
export function closeFinalStep(items: PlanItem[]): PlanItem[] | undefined {
  const running = items.findIndex((item) => item.status === 'in_progress');
  if (running === -1 || running !== items.length - 1) {
    return undefined;
  }
  return items.map((item, index) =>
    index === running ? { ...item, status: 'completed' as const } : item
  );
}

/** What the model is told after either call. Read every time, unlike a description. */
function nudge(items: PlanItem[]): string {
  const done = items.filter((item) => item.status === 'completed').length;
  const current = items.find((item) => item.status === 'in_progress');
  let tail = ' No step is marked in_progress - mark the one being worked on.';
  if (current) {
    const last = items[items.length - 1] === current;
    tail = last
      ? ` Now on "${current.title}", the last step - it closes by itself when your turn ends, so do not call ${ADVANCE_TOOL} for it.`
      : ` Now on "${current.title}" - call ${ADVANCE_TOOL} the moment it is done.`;
  } else if (items.length > 0 && done === items.length) {
    tail = ' All steps complete.';
  }
  return `Plan: ${done}/${items.length} done.${tail}`;
}

/**
 * The same line, for a turn where the model has NOT called either tool.
 *
 * `nudge` above is the return value of `set_plan` and `advance_plan`, so it
 * only ever reaches a model that has already remembered. The failure this
 * addresses is the opposite one, and it is real rather than theoretical: in a
 * long session on 2026-08-26 the assistant set a plan, advanced a few steps
 * and then simply stopped, while the pin sat at "7 of 11" for hours and the
 * work went three phases past it. A reminder has to sit on a path the model
 * cannot skip, and the user's own message is the only such path.
 *
 * `undefined` when there is nothing to say - no plan at all, or one whose
 * steps are all closed. A reminder that fires when nothing is wrong is worse
 * than none: it teaches the reader to skip it, and then it is not there when
 * it matters.
 */
export function planReminder(items: PlanItem[]): string | undefined {
  if (items.length === 0 || items.every((item) => item.status === 'completed')) {
    return undefined;
  }
  return nudge(items);
}

/**
 * The CLI this panel drives exposes no todo or task-list tool - verified against
 * a live session's tool list, in both normal and plan mode. Rather than infer a
 * plan by watching files being written, the panel supplies the tool itself: it
 * runs in this process, so what the model reports is structured and exact
 * instead of parsed out of prose.
 *
 * The handlers only answer the model. The panel's own copy of the plan is read
 * from the stream instead (see `planFromMessage`), because only the message
 * carrying the call says whether a SUBAGENT made it - and a subagent replacing
 * the main thread's plan with its own three steps looks exactly like steps
 * being skipped.
 */
export function createPlanServer(
  currentItems: () => PlanItem[],
  wasDismissed: () => boolean = () => false
) {
  return createSdkMcpServer({
    name: PLAN_SERVER,
    version: '1.0.0',
    tools: [
      tool(
        PLAN_TOOL,
        SET_DESCRIPTION,
        {
          items: z
            .array(
              z.object({
                title: z.string().describe('One short line, in the imperative.'),
                status: z
                  .enum(['pending', 'in_progress', 'completed'])
                  .describe('Where this step stands right now.'),
              })
            )
            .describe('Every step of the plan, in order.'),
        },
        async (args) => said(nudge(args.items as PlanItem[])),
        // Not hidden behind tool search: a plan tool the model has to go looking
        // for is a plan tool that never gets called.
        { alwaysLoad: true }
      ),
      tool(
        ADVANCE_TOOL,
        ADVANCE_DESCRIPTION,
        {},
        async () => {
          const items = currentItems();
          if (items.length === 0) {
            // An empty plan has two causes and they want opposite answers.
            // "Not recorded yet" invites the model to record one, which is
            // right on a fresh session and exactly wrong just after the reader
            // took a plan off the screen: it puts the same pin back, and
            // nothing anywhere says why. So a dismissal is reported as what it
            // was - a decision - and re-recording is offered rather than
            // implied.
            return said(
              wasDismissed()
                ? `The user dismissed the plan. Do not restore it. Call ${PLAN_TOOL} only if the work still needs a plan the user has not seen.`
                : `No plan recorded yet - call ${PLAN_TOOL} first.`
            );
          }
          // REPORTS the list, it does not move it. The move already happened:
          // the stream is the single writer, and `planFromMessage` applied
          // `advanceItems` when the message carrying THIS call went past.
          // Advancing again here moved nothing on screen but told the model the
          // plan was a step further along than it was - so it skipped a step,
          // acted on the wrong one, and had to re-record the plan to recover.
          // Measured 2026-08-25 against a five-step plan: the panel showed
          // "1/5, now on step 2" while this answered "2/5, now on step 3".
          return said(nudge(items));
        },
        { alwaysLoad: true }
      ),
    ],
  });
}

type Block = { type?: string; name?: string; input?: unknown };

/**
 * The plan after a message, or undefined if that message did not touch it.
 *
 * Read from the stream rather than from the tool handler, for one reason: the
 * handler cannot tell who called it. Subagents inherit the parent's tools, so
 * any of them can call `set_plan` and replace the whole list with its own
 * steps - which from the outside is indistinguishable from the main thread
 * dropping several. The message carries `parent_tool_use_id`, so here the two
 * can be told apart, and a subagent's plan is ignored.
 *
 * The tool_use block also arrives BEFORE the tool runs, so this is never late.
 */
export function planFromMessage(message: unknown, current: PlanItem[]): PlanItem[] | undefined {
  const record = message as {
    type?: string;
    parent_tool_use_id?: string | null;
    message?: { content?: unknown };
  };
  if (record?.type !== 'assistant' || (record.parent_tool_use_id ?? null) !== null) {
    return undefined;
  }
  const blocks: Block[] = Array.isArray(record.message?.content)
    ? (record.message?.content as Block[])
    : [];

  let items = current;
  let touched = false;
  for (const block of blocks) {
    if (block?.type !== 'tool_use') {
      continue;
    }
    if (block.name === `mcp__${PLAN_SERVER}__${PLAN_TOOL}`) {
      const given = (block.input as { items?: unknown })?.items;
      if (Array.isArray(given)) {
        items = given as PlanItem[];
        touched = true;
      }
    } else if (block.name === `mcp__${PLAN_SERVER}__${ADVANCE_TOOL}`) {
      items = advanceItems(items);
      touched = true;
    }
  }
  return touched ? items : undefined;
}

/** One transcript row, as far as deciding where a turn ended needs it. */
type Row = { type?: string; message?: { content?: unknown; model?: unknown } } | null;

function blocksOf(row: Row): Block[] {
  const content = row?.message?.content;
  return Array.isArray(content) ? (content as Block[]) : [];
}

/**
 * A reply that ends a turn the way the live fold's `success` result does: the
 * model's own answer with no tool call in it. Not the CLI's `<synthetic>`
 * line ("No response requested.") that stands in for a turn cut off by a
 * reload.
 */
function isFinalReply(row: Row): boolean {
  return (
    row?.type === 'assistant' &&
    row.message?.model !== '<synthetic>' &&
    !blocksOf(row).some((block) => block?.type === 'tool_use')
  );
}

/**
 * Something the user sent: a user row that is not a tool result, and not the
 * CLI's note that the user pressed Stop, which ends a turn that did NOT
 * succeed.
 */
function isNewPrompt(row: Row): boolean {
  if (row?.type !== 'user' || blocksOf(row).some((block) => block?.type === 'tool_result')) {
    return false;
  }
  const content = row.message?.content;
  const text = typeof content === 'string' ? content : (blocksOf(row)[0] as { text?: unknown } | undefined)?.text;
  return !(typeof text === 'string' && isStopLine(text));
}

/**
 * The plan a stored session was left on, rebuilt from its transcript.
 *
 * The panel derives the plan live, from the stream, and a reload takes that
 * with it: `close()` empties the list and nothing puts it back, so a reload
 * mid-plan read to the model as leaving plan mode and reopening the session
 * afterwards showed no step at all.
 *
 * A resumed query does not replay any of it. `scripts/probe-plan-resume.mjs`
 * watched one for 20 seconds and saw hook frames and nothing else - zero plan
 * tool calls - while `getSessionMessages()` handed back both calls with their
 * inputs intact, on main-thread messages carrying `parent_tool_use_id: null`.
 * So this folds the SAME `planFromMessage` the stream uses over the stored
 * messages, rather than waiting for a replay that never comes. One reader, so
 * a resumed plan and a live one can never disagree - including the subagent
 * guard, which a fold reading the blocks itself would quietly lose.
 *
 * The one thing a transcript cannot replay is `closeFinalStep`, which runs
 * live off a successful `result` frame - and a transcript holds none
 * (`scripts/probe-plan-resume.mjs`). Since 2026-11-21 the model is told not
 * to call `advance_plan` for the last step, so that live close is the ONLY
 * close the last step gets. It is put back here at every point a turn
 * finished: a final reply followed by a new prompt, or by the end of the
 * transcript. A turn that was stopped, cut off by a reload, or is still
 * running does not count, the same as live.
 */
export function planFromHistory(messages: unknown[]): PlanItem[] {
  let items: PlanItem[] = [];
  /** Whether the conversation so far ends on a final reply. */
  let finished = false;
  for (const message of messages) {
    const row = message as Row;
    if (finished && isNewPrompt(row)) {
      items = closeFinalStep(items) ?? items;
    }
    const next = planFromMessage(message, items);
    if (next) {
      items = next;
    }
    if (row?.type === 'user') {
      finished = false;
    } else if (row?.type === 'assistant' && row.message?.model !== '<synthetic>') {
      finished = isFinalReply(row);
    }
  }
  return finished ? closeFinalStep(items) ?? items : items;
}

/**
 * Which plan this is, for telling a dismissed one apart from the next.
 *
 * TITLES only, and the omission is the point: a plan is rebuilt from the
 * transcript on every reopen, and `advance_plan` calls the model made after
 * the reader dismissed it are still in there - so the restored list can carry
 * the same steps with different STATUSES. Keying on status too would let the
 * dismissed plan slip back in under a new signature.
 *
 * One function rather than the same `map(...).join()` written at both ends: a
 * rule written twice is a rule that drifts, and the two ends here are a write
 * on a click and a read after a window reload, which is the hardest kind of
 * drift to notice.
 */
export function planSignature(items: PlanItem[]): string {
  return JSON.stringify(items.map((item) => item.title));
}
