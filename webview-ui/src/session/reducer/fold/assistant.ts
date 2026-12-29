/**
 * The assistant frame: every row the transcript gains from the model itself.
 *
 * Its own file because it is the only fold that ADDS to the tree rather than
 * reading it - text, thinking, an edit, a tool row, and the two dispatches
 * that open an agent or a workflow all enter here, and every other frame kind
 * below only ever settles what this one started.
 */

import { summarizeEditsCached } from '../../../diff';
import { isAuthFailure } from '../../../../../src/authFailure';
import { asBlocks, isProgressUpdate, isReplyText, text, tookTime } from '../blocks';
import {
  callKind,
  fileChangeFrom,
  friendlyToolName,
  toolInputText,
  toolSummary,
} from '../toolDisplay';
import { MAIN, agentByTaskId, bucketAt, bucketFor, nextId } from './state';
import { agentLabel, sentText } from '../teams';
import type { FoldState } from './state';
import type { ContentItem, RawMessage } from '../../types';

/**
 * Take the "Failed to authenticate" rows back out, now that a reply proves the
 * sign-in works.
 *
 * Reported 2026-09-29: signed in, sent the prompt again, got the answer, and
 * the failure still sat above it as though Claude had said it - and came back
 * on every reopen, because the row is in the file. While nothing has answered
 * since, the row stays: it is the CLI's own words, and the Sign in button is
 * raised under it.
 *
 * Only an untagged reply counts. A rate limit or an outage is a synthetic
 * answer too, and says nothing about the sign-in.
 */
function dropAuthFailures(state: FoldState): void {
  if (state.authFailureRows.length === 0) {
    return;
  }
  const stale = new Set(state.authFailureRows);
  state.authFailureRows = [];
  const bucket = bucketAt(state, MAIN);
  for (let at = bucket.length - 1; at >= 0; at -= 1) {
    if (stale.has(bucket[at].id)) {
      bucket.splice(at, 1);
    }
  }
  state.touched.buckets.add(MAIN);
}

export function foldAssistant(
  state: FoldState,
  message: RawMessage,
  parentId: string | null
): void {
  state.status = 'running';
  const authFailure = isAuthFailure(message);
  // A synthetic answer the CLI wrote itself - "No response requested." - is
  // untagged and proves nothing about the sign-in either.
  if (!authFailure && message.error === undefined && message.message?.model !== '<synthetic>') {
    dropAuthFailures(state);
  }
  const response = message.message?.id;
  const thread = parentId ?? MAIN;
  for (const block of asBlocks(message.message?.content)) {
    const id = nextId(state);
    const afterThought = typeof response === 'string' && state.thoughtLast.get(thread) === response;
    if (block.type === 'thinking' && typeof response === 'string') {
      state.thoughtLast.set(thread, response);
    } else if (afterThought) {
      state.thoughtLast.delete(thread);
    }
    if (block.type === 'thinking' && tookTime(message)) {
      state.thoughtsTimed = true;
    }
    const said = isReplyText(block)
      ? text(block.text)
      : block.type === 'thinking' && isProgressUpdate(message, { afterThought, timed: state.thoughtsTimed })
        ? text(block.thinking).trim()
        : '';
    if (said) {
      const reply = parentId === null && state.awaitingReply;
      if (parentId === null) {
        state.awaitingReply = false;
      }
      bucketFor(state, parentId).push({ kind: 'text', id, text: said, ...(reply ? { reply: true as const } : {}) });
      if (authFailure) {
        state.authFailureRows.push(id);
      }
    } else if (block.type === 'thinking' && text(block.thinking)) {
      bucketFor(state, parentId).push({ kind: 'thinking', id, text: text(block.thinking) });
    } else if (block.type === 'tool_use') {
      const toolUseId = text(block.id) || id;
      const name = text(block.name);
      // Which of these a call becomes is `callKind`'s - the draft of a call
      // still being written asks it too, and the two must agree.
      const kind = callKind(name);
      // The plan tools report into the pin above the composer, which is
      // where the plan is read. A row for every call would say the same
      // thing again, and `advance_plan` is cheap on purpose - it is meant
      // to be called at every step.
      if (kind === 'hidden') {
        continue;
      }
      if (kind === 'agent') {
        const input = (block.input ?? {}) as Record<string, unknown>;
        const subagentType = text(input.subagent_type) || 'agent';
        state.touched.agents.add(toolUseId);
        state.agents.set(toolUseId, {
          id: toolUseId,
          turn: state.turns,
          label: agentLabel(input, subagentType),
          subagentType,
          model: text(input.model) || undefined,
          effort: text(input.effort) || undefined,
          status: 'running',
          items: [],
          children: [],
        });
        state.agentParents.set(toolUseId, parentId ?? MAIN);
        // Observed in a real log: the field is `false` for a foreground
        // dispatch and either `true` OR ABSENT for a background one, since
        // background is the default. Testing for `=== true` therefore missed
        // the common case and marked those agents done the moment they
        // started.
        if (input.run_in_background !== false) {
          state.backgroundAgents.add(toolUseId);
        }
        // An anchor in the transcript at the moment of dispatch. The agent's
        // own output still never lands here - only this one row does.
        bucketFor(state, parentId).push({ kind: 'agent', id: toolUseId });
        continue;
      }
      if (kind === 'workflow') {
        const input = (block.input ?? {}) as Record<string, unknown>;
        state.touched.workflows.add(toolUseId);
        state.workflows.set(toolUseId, {
          id: toolUseId,
          turn: state.turns,
          label: text(input.description) || 'workflow',
          status: 'running',
          phases: [],
          agents: [],
        });
        // Confirmed via scripts/probe-workflow-nesting.mjs: everything a
        // workflow script does - its own agent() calls included - runs
        // outside this conversation entirely. No parent_tool_use_id chain
        // ever points at this id; the only visibility is task_progress,
        // handled below. This anchor is the one row for the whole run.
        bucketFor(state, parentId).push({ kind: 'workflow', id: toolUseId });
        // Unconditional, unlike Agent's run_in_background check - a
        // Workflow run has no foreground mode. Without this, its
        // immediate "Workflow launched in the background..." tool_result
        // settled the whole run to 'done' on dispatch: reported live
        // (2026-08-25), the run's status said 'done' while its own
        // task_progress kept reporting agents still at 'start' minutes
        // later.
        state.backgroundAgents.add(toolUseId);
        continue;
      }
      // Remembered, not acted on. A skill that turns out to be FORKED gets a
      // box of its own, but nothing at the call says which kind this is - see
      // `promoteToAgent`, which reads this back if work ever arrives nested
      // under the call.
      if (name === 'Skill') {
        const skill = text((block.input as Record<string, unknown> | undefined)?.skill);
        if (skill) {
          state.skillCalls.set(toolUseId, skill);
        }
      }
      const change = kind === 'edit' ? fileChangeFrom(name, block.input) : undefined;
      if (change) {
        const summary = summarizeEditsCached(toolUseId, change.edits);
        bucketFor(state, parentId).push({
          kind: 'edit',
          id: toolUseId,
          name,
          path: change.path,
          edits: change.edits,
          whole: change.whole,
          added: summary.added,
          removed: summary.removed,
          lines: summary.lines,
          status: 'running',
        });
      } else if (kind === 'preview') {
        // A card rather than a tool row: the point of the call is the file,
        // and a row folded into "3 tool calls" would hide exactly that. Drawn
        // from the call rather than from the handler's answer, so a reopened
        // session rebuilds it from the transcript like everything else here.
        const input = (block.input ?? {}) as Record<string, unknown>;
        const path = text(input.path).trim();
        const caption = text(input.caption).trim();
        if (path) {
          bucketFor(state, parentId).push({
            kind: 'preview',
            id: toolUseId,
            path,
            ...(caption ? { caption } : {}),
            status: 'running',
          });
        }
      } else if (kind === 'peer') {
        // The other half of the peer card. As a tool row this read
        // `SendMessage my-project-fd [abc123]` - who, never what -
        // and it was folded inside a tool group on top of that, so the
        // sentence being sent to another session never reached the screen at
        // all. Reported as "I do not see any message from you in the chat".
        const input = (block.input ?? {}) as Record<string, unknown>;
        // The same tool wakes one of this session's own subagents, addressed
        // by its task id - `a0123456789abcdef` to a reader. Its label (see
        // `agentLabel`) is what its box above is called, so the card says that
        // instead.
        const agent = agentByTaskId(state, text(input.to));
        bucketFor(state, parentId).push({
          kind: 'peer',
          id: toolUseId,
          out: true,
          status: 'running',
          // The `[ref]` is a disambiguator the tool asks for when two
          // sessions share a name, not part of the name itself.
          name: agent?.label ?? text(input.to).replace(/\s*\[[^\]]*\]\s*$/, ''),
          text: sentText(input.message),
        });
      } else {
        const detail = toolInputText(name, block.input);
        bucketFor(state, parentId).push({
          kind: 'tool',
          id: toolUseId,
          name: friendlyToolName(name),
          summary: toolSummary(name, block.input),
          detail,
          status: 'running',
        });
      }
    }
  }
}
