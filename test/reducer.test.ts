import { describe, it, expect } from 'vitest';
import {
  buildSessionView,
  countDescendants,
  describeActivity,
  fileChangeFrom,
  friendlyToolName,
  groupForDisplay,
  liveHeading,
  liveMood,
  liveSubagents,
  readStreamSignal,
  trimForMemory,
} from '../webview-ui/src/session/reducer';
// Not from the barrel: it is half of the subagent count and the panel is not
// allowed to reach it, which is the point of the export list there.
import { runningWorkflowAgents } from '../webview-ui/src/session/reducer/workflowProgress';
import { oneLineSummary, toolInputText } from '../webview-ui/src/session/reducer/toolDisplay';
import { agentFacts } from '../webview-ui/src/components/AgentBlock';
import { TERMINAL_LATE_END_TAG } from '../src/terminalNames';
import { SHOW_FILE_TOOL_PERMISSION } from '../src/previewNames';
import { LIMIT_REPEAT } from '../src/limitNotice';
import type {
  AgentNode,
  LiveActivity,
  RawMessage,
  SessionView,
  WorkflowAgentProgress,
  WorkflowNode,
} from '../webview-ui/src/session/types';

function assistant(parent: string | null, ...content: unknown[]): RawMessage {
  return { type: 'assistant', parent_tool_use_id: parent, message: { content } };
}

describe('buildSessionView', () => {
  it('returns an empty view for no messages', () => {
    const view = buildSessionView([]);
    expect(view.main).toEqual([]);
    expect(view.agents).toEqual([]);
    expect(view.status).toBe('idle');
  });

  it('collects main-thread text and thinking separately', () => {
    const view = buildSessionView([
      assistant(null, { type: 'thinking', thinking: 'pondering' }),
      assistant(null, { type: 'text', text: 'hello' }),
    ]);
    expect(view.main.map((item) => item.kind)).toEqual(['thinking', 'text']);
    expect(view.main[0]).toMatchObject({ kind: 'thinking', text: 'pondering' });
    expect(view.main[1]).toMatchObject({ kind: 'text', text: 'hello' });
  });

  it('draws a retry, so a pause between attempts is not a hang', () => {
    const view = buildSessionView([
      { type: 'user', parent_tool_use_id: null, message: { content: 'go' } },
      {
        type: 'system',
        subtype: 'api_retry',
        parent_tool_use_id: null,
        attempt: 2,
        max_retries: 5,
        error_status: 529,
      },
    ]);
    expect(view.main.map((item) => item.kind)).toEqual(['user', 'waiting']);
    expect(view.main[1]).toMatchObject({
      kind: 'waiting',
      text: 'Retrying after a server error, attempt 2 of 5',
    });
  });

  it('lets the newest pause take over the strip heading', () => {
    // "Running a command" through a two-minute retry is the exact impression the
    // frame exists to correct, so it must not survive one.
    const running = buildSessionView([
      { type: 'user', parent_tool_use_id: null, message: { content: 'go' } },
      assistant(null, { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }),
    ]);
    expect(describeActivity(running).pause).toBeUndefined();

    const retrying = buildSessionView([
      { type: 'user', parent_tool_use_id: null, message: { content: 'go' } },
      assistant(null, { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }),
      {
        type: 'rate_limit_event',
        parent_tool_use_id: null,
        rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour' },
      },
    ]);
    expect(liveHeading(describeActivity(retrying))).toBe('Rate limited');
  });

  it('does not take a warning about a limit for a pause', () => {
    // Nothing is held up: "Usage" stood over a whole thought and a whole reply.
    const view = buildSessionView([
      { type: 'user', parent_tool_use_id: null, message: { content: 'go' } },
      {
        type: 'rate_limit_event',
        parent_tool_use_id: null,
        rate_limit_info: { status: 'allowed_warning', rateLimitType: 'seven_day', utilization: 0.27 },
      },
    ]);
    expect(view.main.map((item) => item.kind)).toEqual(['user', 'waiting']);
    expect(describeActivity(view).pause).toBeUndefined();
    expect(liveHeading(describeActivity(view), { reply: true })).toBe('Writing');
  });

  it('says nothing for a rate-limit frame reporting that all is well', () => {
    const view = buildSessionView([
      { type: 'user', parent_tool_use_id: null, message: { content: 'go' } },
      {
        type: 'rate_limit_event',
        parent_tool_use_id: null,
        rate_limit_info: { status: 'allowed', rateLimitType: 'five_hour' },
      },
    ]);
    expect(view.main.map((item) => item.kind)).toEqual(['user']);
  });

  it('keeps one usage line even as the share ticks up', () => {
    // The first fix compared the TEXT and this is what got past it, reported
    // the same day: 25% and 26% are different sentences about one fact. The
    // key is the WINDOW, and the newest line wins so the share stays current.
    const at = (utilization: number) => ({
      type: 'rate_limit_event' as const,
      parent_tool_use_id: null,
      rate_limit_info: {
        status: 'allowed_warning' as const,
        rateLimitType: 'seven_day' as const,
        utilization,
      },
    });
    const view = buildSessionView([
      { type: 'user', parent_tool_use_id: null, message: { content: 'go' } },
      at(0.25),
      at(0.26),
      at(0.27),
    ]);
    expect(view.main.map((item) => item.kind)).toEqual(['user', 'waiting']);
    const line = view.main[1];
    expect(line.kind === 'waiting' && line.text).toContain('27% used');
  });

  it('lets the reached line replace the warning about the same window', () => {
    // Different sentences, different tone, one fact: that window. Stacking
    // them puts the quiet line under the loud one, which reads as two limits.
    const view = buildSessionView([
      {
        type: 'rate_limit_event' as const,
        parent_tool_use_id: null,
        rate_limit_info: {
          status: 'allowed_warning' as const,
          rateLimitType: 'five_hour' as const,
          utilization: 0.98,
        },
      },
      {
        type: 'rate_limit_event' as const,
        parent_tool_use_id: null,
        rate_limit_info: { status: 'rejected' as const, rateLimitType: 'five_hour' as const },
      },
    ]);
    expect(view.main).toHaveLength(1);
    const line = view.main[0];
    expect(line.kind === 'waiting' && line.text).toContain('is reached');
    expect(line.kind === 'waiting' && line.tone).toBe('danger');
  });

  it('says the same usage line once, however many turns report it', () => {
    // Claude Code sends a rate-limit frame every turn once a threshold is
    // passed, so an afternoon's work collected a column of identical lines -
    // reported 2026-08-30 with two of them stacked. The same sentence twice in
    // a row is not two facts.
    const usage = () => ({
      type: 'rate_limit_event' as const,
      parent_tool_use_id: null,
      rate_limit_info: {
        status: 'allowed_warning' as const,
        rateLimitType: 'seven_day' as const,
        utilization: 0.25,
      },
    });
    const view = buildSessionView([
      { type: 'user', parent_tool_use_id: null, message: { content: 'go' } },
      usage(),
      usage(),
      usage(),
    ]);
    expect(view.main.map((item) => item.kind)).toEqual(['user', 'waiting']);
  });

  it('moves the one line down when the limit says something new', () => {
    // The second answer to this was "compare only the line immediately above",
    // and a conversation always has something in between - reported 2026-08-30
    // with a screenshot of two of them a paragraph apart. A higher threshold
    // crossed is news, so the earlier line is removed and the new one drawn
    // beside the work in hand.
    const usage = (surpassedThreshold: number) => ({
      type: 'rate_limit_event' as const,
      parent_tool_use_id: null,
      rate_limit_info: {
        status: 'allowed_warning' as const,
        rateLimitType: 'seven_day' as const,
        utilization: surpassedThreshold,
        surpassedThreshold,
      },
    });
    const view = buildSessionView([
      usage(0.5),
      { type: 'user', parent_tool_use_id: null, message: { content: 'go' } },
      usage(0.75),
    ]);
    expect(view.main.map((item) => item.kind)).toEqual(['user', 'waiting']);
  });

  it('leaves a warning the host calls a repeat where it was said', () => {
    // Reported 2026-12-17: the line sat under every message, two weeks before
    // the reset. Claude Code
    // sends the frame on each request once a threshold is passed; the host
    // marks the repeats (src/limitNotice.ts) and the figure updates in place.
    const credits = (utilization: number, repeat = false) => ({
      type: 'rate_limit_event' as const,
      parent_tool_use_id: null,
      rate_limit_info: {
        status: 'allowed_warning' as const,
        rateLimitType: 'overage' as const,
        utilization,
        resetsAt: 1_798_761_600,
      },
      ...(repeat ? { [LIMIT_REPEAT]: true } : {}),
    });
    const view = buildSessionView([
      { type: 'user', parent_tool_use_id: null, message: { content: 'first' } },
      credits(0.98),
      assistant(null, { type: 'text', text: 'answer' }),
      { type: 'user', parent_tool_use_id: null, message: { content: 'second' } },
      credits(0.99, true),
    ]);
    expect(view.main.map((item) => item.kind)).toEqual(['user', 'waiting', 'text', 'user']);
    const line = view.main[1];
    expect(line.kind === 'waiting' && line.text).toContain('99% used');
  });

  it('draws nothing for a repeat this tab has no line for', () => {
    // Reported 2026-12-18: the same warning then opened every NEW session.
    // Said once, in any tab or before a reload, is said.
    const view = buildSessionView([
      { type: 'user', parent_tool_use_id: null, message: { content: 'go' } },
      {
        type: 'rate_limit_event',
        parent_tool_use_id: null,
        rate_limit_info: { status: 'allowed_warning', rateLimitType: 'overage', utilization: 0.98 },
        [LIMIT_REPEAT]: true,
      },
    ]);
    expect(view.main.map((item) => item.kind)).toEqual(['user']);
  });

  it('puts a reached limit under every message it turns away', () => {
    // Being turned away is news on every send, and the live strip reads the
    // newest line to say "Rate limited" - so this one keeps moving down.
    const reached = () => ({
      type: 'rate_limit_event' as const,
      parent_tool_use_id: null,
      rate_limit_info: {
        status: 'rejected' as const,
        rateLimitType: 'five_hour' as const,
        resetsAt: 1_800_000_000,
      },
    });
    const view = buildSessionView([
      reached(),
      { type: 'user', parent_tool_use_id: null, message: { content: 'go' } },
      reached(),
    ]);
    expect(view.main.map((item) => item.kind)).toEqual(['user', 'waiting']);
  });

  it('marks where the context was compacted, in the main conversation', () => {
    const view = buildSessionView([
      assistant(null, { type: 'text', text: 'before' }),
      {
        type: 'system',
        subtype: 'compact_boundary',
        parent_tool_use_id: null,
        compact_metadata: { trigger: 'auto', pre_tokens: 148_000, post_tokens: 32_000 },
      },
      assistant(null, { type: 'text', text: 'after' }),
    ]);
    expect(view.main.map((item) => item.kind)).toEqual(['text', 'compaction', 'text']);
    expect(view.main[1]).toMatchObject({
      kind: 'compaction',
      text: 'Context compacted, 148k to 32k',
    });
  });

  it('folds the summary the CLI replays after a compaction into the line, not a bubble', () => {
    // Measured 2026-09-21 with a real `/compact` (a copy of
    // scripts/probe-compaction-status.mjs with three turns to fold): right
    // after the boundary the CLI replays the summary as a `user` frame with
    // `isSynthetic: true`, whose uuid is the boundary's anchor. Drawn as typed
    // text it was a wall of "This session is being continued..." in the
    // user's own bubble, numbered as a turn the picker could rewind to.
    const summary = 'This session is being continued from a previous conversation.\n\nSummary:\n1. Intent';
    const view = buildSessionView([
      { type: 'user', parent_tool_use_id: null, message: { content: 'go' } },
      assistant(null, { type: 'text', text: 'before' }),
      {
        type: 'system',
        subtype: 'compact_boundary',
        parent_tool_use_id: null,
        compact_metadata: {
          trigger: 'manual',
          pre_tokens: 822_000,
          post_tokens: 31_000,
          preserved_messages: { anchor_uuid: 's1', uuids: [] },
        },
      },
      {
        type: 'user',
        parent_tool_use_id: null,
        uuid: 's1',
        isSynthetic: true,
        message: { role: 'user', content: summary },
      },
      { type: 'user', parent_tool_use_id: null, message: { content: 'and on' } },
    ]);
    expect(view.main.map((item) => item.kind)).toEqual(['user', 'text', 'compaction', 'user']);
    expect(view.main[2]).toMatchObject({
      kind: 'compaction',
      text: 'Context compacted by hand, 822k to 31k',
      summary,
    });
    // The summary did not take a turn number, so the one typed after it is
    // still the second turn - the picker's numbering and the panel's agree.
    expect(view.main[3]).toMatchObject({ kind: 'user', text: 'and on', turn: 1 });
  });

  it('still draws a synthetic user row that belongs to no compaction', () => {
    // `isSynthetic` is the CLI's word for every message it wrote in the
    // user's voice - hook feedback, an image placeholder - not only the
    // summary. The rest keep whatever they were drawn as before.
    const view = buildSessionView([
      {
        type: 'user',
        parent_tool_use_id: null,
        isSynthetic: true,
        message: { content: 'Stop hook feedback: not finished' },
      },
    ]);
    expect(view.main.map((item) => item.kind)).toEqual(['user']);
  });

  it('attaches the summary by the uuid the boundary named, not by what came next', () => {
    // The anchor is the link the CLI writes down - `anchor_uuid` IS the
    // summary's uuid on all 12 pairs on disk - so anything landing between
    // the two must not cost the fold. Here a hook's feedback does.
    const view = buildSessionView([
      { type: 'user', parent_tool_use_id: null, message: { content: 'go' } },
      {
        type: 'system',
        subtype: 'compact_boundary',
        parent_tool_use_id: null,
        compact_metadata: { trigger: 'auto', pre_tokens: 900_000, preserved_segment: { anchor_uuid: 's7' } },
      },
      {
        type: 'user',
        parent_tool_use_id: null,
        uuid: 'h1',
        isSynthetic: true,
        message: { content: 'Stop hook feedback: not finished' },
      },
      {
        type: 'user',
        parent_tool_use_id: null,
        uuid: 's7',
        isSynthetic: true,
        message: { content: 'This session is being continued.' },
      },
    ]);
    expect(view.main.map((item) => item.kind)).toEqual(['user', 'compaction', 'user']);
    expect(view.main[1]).toMatchObject({ summary: 'This session is being continued.' });
    // And the row that is not the summary is still the user bubble it was.
    expect(view.main[2]).toMatchObject({ kind: 'user', text: 'Stop hook feedback: not finished' });
  });

  it('refuses a synthetic row the anchored boundary did not name', () => {
    // The other half of the same rule: next to a compaction that named an
    // anchor, a row with a different uuid is some other synthetic message.
    const view = buildSessionView([
      {
        type: 'system',
        subtype: 'compact_boundary',
        parent_tool_use_id: null,
        compact_metadata: { trigger: 'auto', pre_tokens: 900_000, preserved_messages: { anchor_uuid: 's7', uuids: [] } },
      },
      {
        type: 'user',
        parent_tool_use_id: null,
        uuid: 'nope',
        isSynthetic: true,
        message: { content: 'Caveat: this message was generated by a command' },
      },
    ]);
    expect(view.main.map((item) => item.kind)).toEqual(['compaction', 'user']);
    expect(view.main[0]).not.toHaveProperty('summary');
  });

  it('falls back to what came next when the boundary named no anchor', () => {
    // The SDK types both relink fields optional and says they are unset
    // "when compaction summarizes everything", so adjacency stays the answer
    // for a boundary that carries neither.
    const view = buildSessionView([
      {
        type: 'system',
        subtype: 'compact_boundary',
        parent_tool_use_id: null,
        compact_metadata: { trigger: 'auto', pre_tokens: 900_000 },
      },
      {
        type: 'user',
        parent_tool_use_id: null,
        isSynthetic: true,
        message: { content: 'This session is being continued.' },
      },
    ]);
    expect(view.main.map((item) => item.kind)).toEqual(['compaction']);
    expect(view.main[0]).toMatchObject({ summary: 'This session is being continued.' });
  });

  it('says a compaction is happening while it happens, and takes the line back when it is done', () => {
    // The report, 2026-08-30: a window fills, the CLI folds it, and the panel
    // shows nothing but 100% - no line in the conversation and "Thinking" on
    // the strip. The boundary above is the receipt and arrives at the END.
    const compacting: RawMessage[] = [
      { type: 'user', message: { content: 'go' }, parent_tool_use_id: null },
      { type: 'system', subtype: 'status', status: 'compacting', parent_tool_use_id: null },
    ];
    const during = buildSessionView(compacting);
    expect(during.main.map((item) => item.kind)).toEqual(['user', 'waiting']);
    expect(during.main[1]).toMatchObject({
      text: 'Folding the conversation into a summary',
      label: 'Compacting',
    });
    // The whole point of the line: it is what the live strip says too.
    expect(liveHeading(describeActivity(during))).toBe('Compacting');

    // And when the fold lands, the boundary line with the numbers takes over
    // rather than sitting under a line saying it is still going.
    const after = buildSessionView([
      ...compacting,
      { type: 'system', subtype: 'status', status: null, compact_result: 'success', parent_tool_use_id: null },
      {
        type: 'system',
        subtype: 'compact_boundary',
        parent_tool_use_id: null,
        compact_metadata: { trigger: 'auto', pre_tokens: 967_000, post_tokens: 120_000 },
      },
    ]);
    expect(after.main.map((item) => item.kind)).toEqual(['user', 'compaction']);
  });

  it('keeps the reason on screen when a compaction fails, since nothing was folded', () => {
    const view = buildSessionView([
      { type: 'system', subtype: 'status', status: 'compacting', parent_tool_use_id: null },
      {
        type: 'system',
        subtype: 'status',
        status: null,
        compact_result: 'failed',
        compact_error: 'Not enough messages to compact.',
        parent_tool_use_id: null,
      },
    ]);
    // One row for the whole life of it, not a column: the in-flight line is
    // replaced rather than added to.
    expect(view.main.map((item) => item.kind)).toEqual(['waiting']);
    expect(view.main[0]).toMatchObject({
      text: 'The conversation could not be compacted: Not enough messages to compact.',
      tone: 'warn',
    });
  });

  it('draws nothing for the status frame that rides every turn', () => {
    const view = buildSessionView([
      { type: 'system', subtype: 'status', status: 'requesting', parent_tool_use_id: null },
      assistant(null, { type: 'text', text: 'hello' }),
    ]);
    expect(view.main.map((item) => item.kind)).toEqual(['text']);
  });

  it('keeps a compaction in the conversation even when a subagent frame carries it', () => {
    // The context belongs to the session, not to whichever tool call happened
    // to be open - a divider buried inside a collapsed subagent would be a
    // boundary nobody can see.
    const view = buildSessionView([
      {
        type: 'system',
        subtype: 'compact_boundary',
        parent_tool_use_id: 'tool-1',
        compact_metadata: { trigger: 'manual', pre_tokens: 900_000 },
      },
    ]);
    expect(view.main.map((item) => item.kind)).toEqual(['compaction']);
    expect(view.main[0]).toMatchObject({ text: 'Context compacted by hand at 900k' });
  });

  it('folds a memory recall into the main conversation', () => {
    const view = buildSessionView([
      assistant(null, { type: 'text', text: 'before' }),
      {
        type: 'system',
        subtype: 'memory_recall',
        parent_tool_use_id: null,
        mode: 'select',
        memories: [{ path: '/home/user/.claude/memory/user_role.md', scope: 'personal' }],
      },
      assistant(null, { type: 'text', text: 'after' }),
    ]);
    expect(view.main.map((item) => item.kind)).toEqual(['text', 'memoryRecall', 'text']);
    expect(view.main[1]).toMatchObject({
      kind: 'memoryRecall',
      mode: 'select',
      memories: [{ path: '/home/user/.claude/memory/user_role.md', scope: 'personal' }],
    });
  });

  it('keeps a memory recall in the conversation even when a subagent frame carries it', () => {
    const view = buildSessionView([
      {
        type: 'system',
        subtype: 'memory_recall',
        parent_tool_use_id: 'tool-1',
        mode: 'synthesize',
        memories: [{ path: '<synthesis:/home/user/.claude/memory>', scope: 'personal', content: 'A paragraph.' }],
      },
    ]);
    expect(view.main.map((item) => item.kind)).toEqual(['memoryRecall']);
  });

  it('ignores empty text and thinking blocks', () => {
    const view = buildSessionView([
      assistant(null, { type: 'text', text: '' }, { type: 'thinking', thinking: '' }),
    ]);
    expect(view.main).toEqual([]);
  });

  it('records a real user turn from string content', () => {
    const view = buildSessionView([
      { type: 'user', parent_tool_use_id: null, message: { content: 'do the thing' } },
    ]);
    // The turn number is what a Rewind button on this message rewinds to.
    expect(view.main).toEqual([{ kind: 'user', id: 'i0', text: 'do the thing', turn: 0 }]);
  });

  it('skips a blank user turn', () => {
    const view = buildSessionView([
      { type: 'user', parent_tool_use_id: null, message: { content: '   ' } },
    ]);
    expect(view.main).toEqual([]);
  });

  it('never renders injected text blocks from a user message', () => {
    // Skill bodies and system reminders arrive this way; rendering them dumped
    // thousands of characters of machinery into the transcript.
    const view = buildSessionView([
      {
        type: 'user',
        parent_tool_use_id: null,
        message: { content: [{ type: 'text', text: 'Base directory for this skill: ...' }] },
      },
    ]);
    expect(view.main).toEqual([]);
    expect(view.turns).toBe(0);
  });

  it('marks a tool call done when its tool_result arrives', () => {
    const view = buildSessionView([
      assistant(null, { type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'ls -la' } }),
      {
        type: 'user',
        parent_tool_use_id: null,
        message: { content: [{ type: 'tool_result', tool_use_id: 'tu1' }] },
      },
    ]);
    expect(view.main).toEqual([
      { kind: 'tool', id: 'tu1', name: 'Bash', summary: 'ls -la', detail: 'ls -la', status: 'done' },
    ]);
  });

  it('keeps the whole command when the summary had to shorten it', () => {
    const multiLine = 'cd web &&\n  npm run build';
    const long = `echo ${'x'.repeat(600)}`;
    const view = buildSessionView([
      assistant(
        null,
        { type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: multiLine } },
        { type: 'tool_use', id: 'tu2', name: 'Bash', input: { command: long } }
      ),
    ]);
    expect(view.main).toMatchObject([
      { id: 'tu1', summary: 'cd web && npm run build', detail: multiLine },
      { id: 'tu2', detail: long },
    ]);
  });

  it('marks a tool call errored when its tool_result is_error', () => {
    const view = buildSessionView([
      assistant(null, { type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'nope' } }),
      {
        type: 'user',
        parent_tool_use_id: null,
        message: { content: [{ type: 'tool_result', tool_use_id: 'tu1', is_error: true }] },
      },
    ]);
    expect(view.main[0]).toMatchObject({ status: 'error' });
  });

  it('leaves an unanswered tool call running', () => {
    const view = buildSessionView([
      assistant(null, { type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'sleep 60' } }),
    ]);
    expect(view.main[0]).toMatchObject({ status: 'running' });
  });

  it('keeps subagent content out of the main transcript', () => {
    const view = buildSessionView([
      assistant(null, {
        type: 'tool_use',
        id: 'agent1',
        name: 'Agent',
        input: { subagent_type: 'Explore', description: 'find the thing' },
      }),
      assistant('agent1', { type: 'text', text: 'subagent talking' }),
      assistant('agent1', { type: 'thinking', thinking: 'subagent thinking' }),
    ]);
    // The transcript gets a one-row anchor where the agent was dispatched, and
    // nothing else: the agent's own output stays inside the agent.
    expect(view.main).toEqual([{ kind: 'agent', id: 'agent1' }]);
    expect(view.agents).toHaveLength(1);
    expect(view.agents[0]).toMatchObject({
      id: 'agent1',
      label: 'find the thing',
      subagentType: 'Explore',
      status: 'running',
    });
    expect(view.agents[0].items.map((item) => item.kind)).toEqual(['text', 'thinking']);
    expect(view.agentsById['agent1']).toBe(view.agents[0]);
  });

  it('falls back to the subagent type when the Agent call has no description', () => {
    const view = buildSessionView([
      assistant(null, {
        type: 'tool_use',
        id: 'agent1',
        name: 'Agent',
        input: { subagent_type: 'Explore' },
      }),
    ]);
    expect(view.agents[0].label).toBe('Explore');
  });

  it('accepts the legacy Task tool name', () => {
    const view = buildSessionView([
      assistant(null, {
        type: 'tool_use',
        id: 'agent1',
        name: 'Task',
        input: { subagent_type: 'general-purpose' },
      }),
    ]);
    expect(view.agents).toHaveLength(1);
    expect(view.main).toEqual([{ kind: 'agent', id: 'agent1' }]);
  });

  it('nests a subagent dispatched by another subagent', () => {
    const view = buildSessionView([
      assistant(null, {
        type: 'tool_use',
        id: 'outer',
        name: 'Agent',
        input: { subagent_type: 'a', description: 'outer' },
      }),
      assistant('outer', {
        type: 'tool_use',
        id: 'inner',
        name: 'Agent',
        input: { subagent_type: 'b', description: 'inner' },
      }),
      assistant('inner', { type: 'text', text: 'deep' }),
    ]);
    expect(view.agents).toHaveLength(1);
    expect(view.agents[0].id).toBe('outer');
    expect(view.agents[0].children).toHaveLength(1);
    expect(view.agents[0].children[0].id).toBe('inner');
    expect(view.agents[0].children[0].items[0]).toMatchObject({ text: 'deep' });
  });

  it('settles a foreground subagent when its Agent tool_result arrives', () => {
    const view = buildSessionView([
      assistant(null, {
        type: 'tool_use',
        id: 'agent1',
        name: 'Agent',
        // Explicitly foreground: omitting this now means background.
        input: { subagent_type: 'Explore', run_in_background: false },
      }),
      {
        type: 'user',
        parent_tool_use_id: null,
        message: { content: [{ type: 'tool_result', tool_use_id: 'agent1' }] },
      },
    ]);
    expect(view.agents[0].status).toBe('done');
  });

  it('leaves a line in the transcript where a turn ended', () => {
    // The live strip is live: it goes away with the turn, by design. Without
    // this the end of a turn was marked by nothing at all, which reads as the
    // panel losing its place rather than as the work being finished.
    const view = buildSessionView([
      { type: 'result', subtype: 'success', duration_ms: 74_000 },
    ]);
    expect(view.main).toEqual([{ kind: 'note', id: 'i0', text: 'Done in 1m 14s', ended: true }]);
  });

  it('says why a turn stopped, where it stopped', () => {
    const view = buildSessionView([
      { type: 'result', subtype: 'error_during_execution', duration_ms: 12_000 },
    ]);
    expect(view.main).toEqual([{ kind: 'note', id: 'i0', text: 'Interrupted after 12s', ended: true }]);
  });

  it('marks every turn, not only the last one', () => {
    // A steering message ends the turn it lands in and starts another, so a
    // session holds several results and each one is a boundary worth seeing.
    const view = buildSessionView([
      { type: 'result', subtype: 'success', duration_ms: 1000 },
      { type: 'result', subtype: 'success', duration_ms: 2000 },
    ]);
    expect(view.main.map((item) => item.kind === 'note' && item.text)).toEqual([
      'Done in 1s',
      'Done in 2s',
    ]);
  });

  it('puts the line in the conversation, not inside a subagent', () => {
    // The turn belongs to the session; a subagent's card is not where it ends.
    const view = buildSessionView([
      assistant(null, { type: 'tool_use', id: 't1', name: 'Task', input: { prompt: 'go' } }),
      { type: 'result', subtype: 'success', duration_ms: 1000 },
    ]);
    const notes = view.main.filter((item) => item.kind === 'note');
    expect(notes).toHaveLength(1);
    expect(view.agents.every((agent) => agent.items.every((item) => item.kind !== 'note'))).toBe(
      true
    );
  });

  it('reports session status from the result message', () => {
    expect(buildSessionView([{ type: 'result', subtype: 'success' }]).status).toBe('ended');
    const failed = buildSessionView([{ type: 'result', subtype: 'error_during_execution' }]);
    expect(failed.status).toBe('error');
    expect(failed.error).toBe('error_during_execution');
  });

  it('ignores system and unknown message types', () => {
    const view = buildSessionView([
      { type: 'system', subtype: 'init' },
      { type: 'rate_limit_event' },
      { type: 'something_new' },
    ]);
    expect(view.main).toEqual([]);
    expect(view.status).toBe('idle');
  });
});

describe("a tool row's summary", () => {
  // The composition the fold and the live draft both use, tested as written
  // there rather than through a wrapper no production code calls.
  const summarize = (name: string, input: unknown) => oneLineSummary(toolInputText(name, input));

  it('prefers a command over other fields', () => {
    expect(summarize('Bash', { command: 'npm test', timeout: 5 })).toBe('npm test');
  });

  it('falls back to any string field', () => {
    expect(summarize('Custom', { whatever: 'value' })).toBe('value');
  });

  it('reads the field the permission card reads, so a Grep is its pattern', () => {
    expect(summarize('Grep', { pattern: 'TODO', path: 'src', glob: '*.ts' })).toBe('TODO');
  });

  it('treats a blank input as none, so the row has nothing to open', () => {
    expect(summarize('Bash', { command: '  \n ' })).toBe('');
  });

  it('collapses whitespace and truncates long input', () => {
    expect(summarize('Bash', { command: `a\n\n  b` })).toBe('a b');
    expect(summarize('Bash', { command: 'x'.repeat(200) })).toHaveLength(200);
    expect(summarize('Bash', { command: 'x'.repeat(900) })).toHaveLength(403);
  });

  it('handles non-object input without throwing', () => {
    expect(summarize('X', null)).toBe('');
    expect(summarize('X', 'raw')).toBe('');
    expect(summarize('X', {})).toBe('');
  });
});

describe('describeActivity', () => {
  it('names the tool that is currently running', () => {
    const view = buildSessionView([
      assistant(null, { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'npm test' } }),
    ]);
    const activity = describeActivity(view);
    expect(activity.label).toBe('Running a command');
    expect(activity.running).toEqual(['t1']);
    expect(activity.toolCount).toBe(1);
    expect(activity.lines).toEqual(['Bash npm test']);
  });

  it('says Thinking when the last thing produced was a thought', () => {
    const view = buildSessionView([assistant(null, { type: 'thinking', thinking: 'hmm' })]);
    expect(describeActivity(view).label).toBe('Thinking');
  });

  it('says it waits for a subagent the turn cannot go on without', () => {
    const view = buildSessionView([
      assistant(null, {
        type: 'tool_use',
        id: 'a1',
        name: 'Agent',
        input: { subagent_type: 'Explore', description: 'look around' },
      }),
      { type: 'system', subtype: 'task_started', task_type: 'local_agent', task_id: 'k-a1', tool_use_id: 'a1', is_backgrounded: false, parent_tool_use_id: null },
      assistant('a1', { type: 'text', text: 'searching' }),
    ]);
    expect(describeActivity(view).label).toBe('Waiting for a subagent');
  });

  it('pluralises several, without a number of its own', () => {
    const view = buildSessionView([
      assistant(null, { type: 'tool_use', id: 'a1', name: 'Agent', input: { subagent_type: 'x' } }),
      assistant(null, { type: 'tool_use', id: 'a2', name: 'Agent', input: { subagent_type: 'y' } }),
      { type: 'system', subtype: 'task_started', task_type: 'local_agent', task_id: 'k-a1', tool_use_id: 'a1', is_backgrounded: false, parent_tool_use_id: null },
      { type: 'system', subtype: 'task_started', task_type: 'local_agent', task_id: 'k-a2', tool_use_id: 'a2', is_backgrounded: false, parent_tool_use_id: null },
    ]);
    expect(describeActivity(view).label).toBe('Waiting for subagents');
  });

  it('says what Claude is doing while subagents work in the background', () => {
    // The pin above already counts them. The strip said "Running 3 subagents"
    // over a session that was thinking and writing all the while.
    const view = buildSessionView([
      { type: 'user', parent_tool_use_id: null, message: { content: 'go' } },
      assistant(null, { type: 'tool_use', id: 'a1', name: 'Agent', input: { subagent_type: 'x', run_in_background: true } }),
    ]);
    const activity = describeActivity(view);
    expect(activity.source).toBe('idle');
    expect(liveHeading(activity, { thinking: true })).toBe('Thinking');
    expect(liveHeading(activity, { reply: true })).toBe('Writing');
    // With the turn over they are all there is to wait for.
    expect(describeActivity(view, { turnRunning: false }).label).toBe('Waiting for a subagent');
  });

  it('counts calls that run side by side', () => {
    const calls = (names: string[]) =>
      describeActivity(
        buildSessionView(names.map((name, at) => assistant(null, { type: 'tool_use', id: `t${at}`, name, input: { file_path: `${at}.ts` } })))
      );
    expect(calls(['Read', 'Read', 'Read']).label).toBe('Reading 3 files');
    expect(calls(['Read', 'Bash']).label).toBe('Running 2 tools');
    expect(calls(['Read', 'Bash']).running).toEqual(['t0', 't1']);
  });

  it("does not charge a subagent's tool calls to the main thread", () => {
    // They are reported on the subagent's own row and in the live pin; counting
    // them here too made the strip claim calls the main agent never made.
    const view = buildSessionView([
      assistant(null, {
        type: 'tool_use',
        id: 'a1',
        name: 'Agent',
        input: { subagent_type: 'Explore' },
      }),
      assistant('a1', { type: 'tool_use', id: 't1', name: 'Grep', input: { pattern: 'foo' } }),
    ]);
    const activity = describeActivity(view);
    expect(activity.toolCount).toBe(0);
    expect(activity.lines).toEqual([]);
    // The main thread is still described by what it is waiting on.
    expect(describeActivity(view, { turnRunning: false }).label).toBe('Waiting for a subagent');
  });

  it('never shows conversation prose, only what is being done', () => {
    const view = buildSessionView([
      { type: 'user', parent_tool_use_id: null, message: { content: 'hi there' } },
      assistant(null, { type: 'text', text: 'hello back' }),
      assistant(null, { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'a.ts' } }),
    ]);
    expect(describeActivity(view).lines).toEqual(['Read a.ts']);
  });

  it('does not start a turn at a message still in the queue', () => {
    // Sent while Bash runs: the bubble is drawn at once, the turn above it is
    // still the one running. Started at it, the strip said "Waiting for Claude".
    const running: RawMessage[] = [
      { type: 'user', parent_tool_use_id: null, message: { content: 'go' } },
      assistant(null, { type: 'tool_use', id: 't0', name: 'Read', input: { file_path: 'a.ts' } }),
      {
        type: 'user',
        parent_tool_use_id: null,
        message: { content: [{ type: 'tool_result', tool_use_id: 't0', content: 'ok' }] },
      },
      assistant(null, { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'npm test' } }),
      { type: 'user', parent_tool_use_id: null, message: { content: 'also do X' }, sendUuid: 'abc' },
    ];
    const view = buildSessionView(running);
    const queued = describeActivity(view, { queued: ['abc'] });
    expect(queued.label).toBe('Running a command');
    expect(queued.toolCount).toBe(2);
    expect(queued.lines).toEqual(['Read a.ts', 'Bash npm test']);
    // Once the CLI has taken it, it is where the conversation goes on from.
    expect(describeActivity(view).toolCount).toBe(0);
  });

  // Code Mode: a message ends the script's Poll while one of the script's
  // commands still runs, and the CLI folds it into that turn. Started at it,
  // the strip said "Waiting for Claude" for as long as the command ran
  // (scripts/probe-codemode-reply.mjs, 2026-12-13).
  const folded = (after: RawMessage[] = []): RawMessage[] => [
    { type: 'user', parent_tool_use_id: null, message: { content: 'go' } },
    assistant(null, { type: 'tool_use', id: 't0', name: 'Bash', input: { command: 'npm run build' } }),
    { type: 'user', parent_tool_use_id: null, message: { content: 'how is it going?' }, sendUuid: 'abc', sentMidTurn: true },
    assistant(null, { type: 'text', text: 'Still building.' }),
    ...after,
  ];

  it('still names a call running from before a message folded into the turn', () => {
    const activity = describeActivity(buildSessionView(folded()));
    expect(activity.label).toBe('Running a command');
    // Counted from the message, as before: only the label reaches back.
    expect(activity.toolCount).toBe(0);
  });

  it('does not reach back past the end of the turn the message was sent into', () => {
    const view = buildSessionView(folded([{ type: 'result', subtype: 'success', duration_ms: 1000 }]));
    expect(describeActivity(view).label).toBe('Waiting for Claude');
  });

  it('does not reach back past a message that started a turn of its own', () => {
    const view = buildSessionView([
      ...folded().slice(0, 2),
      { type: 'user', parent_tool_use_id: null, message: { content: 'next' } },
    ]);
    expect(describeActivity(view).label).toBe('Waiting for Claude');
  });

  it('keeps reaching back past a plain note written mid-turn', () => {
    const view = buildSessionView(folded([{ type: 'companion_note', parent_tool_use_id: null, text: 'Plan dismissed' }]));
    expect(describeActivity(view).label).toBe('Running a command');
  });

  it('does not name a call a finished turn left running', () => {
    // Cut off by a Stop, then a message the panel still took for mid-turn.
    const view = buildSessionView([
      ...folded().slice(0, 2),
      { type: 'result', subtype: 'error_during_execution', duration_ms: 1000 },
      { type: 'user', parent_tool_use_id: null, message: { content: 'next' }, sentMidTurn: true },
    ]);
    expect(describeActivity(view).label).toBe('Waiting for Claude');
  });

  it('drops the previous turn once a new user message starts one', () => {
    const view = buildSessionView([
      { type: 'user', parent_tool_use_id: null, message: { content: 'first' } },
      assistant(null, { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'old' } }),
      {
        type: 'user',
        parent_tool_use_id: null,
        message: { content: [{ type: 'tool_result', tool_use_id: 't1' }] },
      },
      { type: 'user', parent_tool_use_id: null, message: { content: 'second' } },
    ]);
    expect(describeActivity(view).lines).toEqual([]);
    // The previous turn's call must not be counted against the new turn.
    expect(describeActivity(view).toolCount).toBe(0);
  });

  it('keeps only the most recent lines', () => {
    const view = buildSessionView([
      assistant(null, { type: 'tool_use', id: 't1', name: 'A', input: { command: 'one' } }),
      assistant(null, { type: 'tool_use', id: 't2', name: 'B', input: { command: 'two' } }),
      assistant(null, { type: 'tool_use', id: 't3', name: 'C', input: { command: 'three' } }),
    ]);
    expect(describeActivity(view, { lineCount: 2 }).lines).toEqual(['B two', 'C three']);
  });

  // Keyed by where it sat, every line was new on every call and played its
  // entrance again: three per call once three showed (measured 2026-11-30).
  it('names the item each line stands for, so one still in view keeps its key', () => {
    const calls = ['one', 'two', 'three'].map((command, index) =>
      assistant(null, { type: 'tool_use', id: `t${index}`, name: 'Bash', input: { command } })
    );
    expect(describeActivity(buildSessionView(calls.slice(0, 2)), { lineCount: 2 }).lineIds).toEqual(['t0', 't1']);
    expect(describeActivity(buildSessionView(calls), { lineCount: 2 }).lineIds).toEqual(['t1', 't2']);
  });

  it('says it is waiting when the turn has produced nothing yet', () => {
    const activity = describeActivity(buildSessionView([]));
    expect(activity).toEqual({
      label: 'Waiting for Claude',
      source: 'idle',
      running: [],
      toolCount: 0,
      lines: [],
      lineIds: [],
    });
  });

  it('stamps which branch produced the label, so nothing has to read the copy', () => {
    // The whole point of `source`: every arm is identifiable without comparing
    // the heading against a display string, which is what `liveMood` used to
    // do.
    const sourceOf = (messages: RawMessage[]) => describeActivity(buildSessionView(messages)).source;
    const started = { type: 'user', parent_tool_use_id: null, message: { content: 'go' } };
    const call = assistant(null, {
      type: 'tool_use',
      id: 't1',
      name: 'Bash',
      input: { command: 'ls' },
    });
    const result: RawMessage = {
      type: 'user',
      parent_tool_use_id: null,
      message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] },
    };

    expect(sourceOf([])).toBe('idle');
    expect(sourceOf([started, call])).toBe('tool');
    // The same wait as before the first word, and the same word for it. It was
    // "Working" until 2026-12-29.
    expect(sourceOf([started, call, result])).toBe('idle');
    expect(sourceOf([started, assistant(null, { type: 'thinking', thinking: 'hmm' })])).toBe(
      'thinking'
    );
    expect(
      sourceOf([
        started,
        assistant(null, {
          type: 'tool_use',
          id: 'a1',
          name: 'Agent',
          input: { subagent_type: 'Explore' },
        }),
        { type: 'system', subtype: 'task_started', task_type: 'local_agent', task_id: 'k-a1', tool_use_id: 'a1', is_backgrounded: false, parent_tool_use_id: null },
      ])
    ).toBe('subagent');
    const pauseOf = (messages: RawMessage[]) => describeActivity(buildSessionView(messages)).pause;
    expect(
      pauseOf([
        started,
        {
          type: 'rate_limit_event',
          parent_tool_use_id: null,
          rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour' },
        },
      ])
    ).toMatchObject({ label: 'Rate limited' });
    const compacting: RawMessage = {
      type: 'system',
      subtype: 'status',
      status: 'compacting',
      parent_tool_use_id: null,
    };
    expect(pauseOf([started, compacting])).toMatchObject({ label: 'Compacting', busy: true });
    // The failure is filed under the same key and REPLACES the running line,
    // so the key alone would keep the mascot squinting over a compaction that
    // is not happening. Nor is it a pause: the turn goes on.
    expect(
      pauseOf([
        started,
        compacting,
        {
          type: 'system',
          subtype: 'status',
          status: null,
          compact_result: 'failed',
          compact_error: 'Not enough messages to compact.',
          parent_tool_use_id: null,
        },
      ])
    ).toBeUndefined();
  });
});

describe('liveMood and liveHeading', () => {
  // Built from the SOURCE, with words that appear nowhere in the code: a result
  // that depended on the wording could only be wrong. Rewording a heading used
  // to switch the overrides off (until 2026-08-29).
  const at = (source: LiveActivity['source'], pause?: LiveActivity['pause']): LiveActivity => ({
    label: 'any words at all',
    source,
    ...(pause ? { pause } : {}),
    running: source === 'tool' ? ['t1'] : [],
    toolCount: 0,
    lines: [],
    lineIds: [],
  });
  const retry = { id: 'w1', label: 'Retrying, 2 of 10', retryMs: 4000 };
  const compacting = { id: 'w2', label: 'Compacting', busy: true as const };
  const everything = { thinking: true, reply: true, drafting: 'Writing poem.md' };

  it('puts what the reader owes first, whatever else is going on', () => {
    for (const activity of [at('tool'), at('subagent'), at('idle'), at('idle', retry)]) {
      expect(liveMood(activity, { ...everything, asking: 'permission' })).toBe('asking');
    }
    expect(liveHeading(at('tool'), { asking: 'permission' })).toBe('Waiting for your permission');
    expect(liveHeading(at('tool'), { asking: 'answer' })).toBe('Waiting for your answer');
    expect(liveHeading(at('idle'), { asking: 'plan' })).toBe('Waiting for you to approve the plan');
  });

  it('answers Stop at once, over the card it takes down', () => {
    expect(liveMood(at('tool'), { ...everything, asking: 'permission', stopping: true })).toBe('stopping');
    expect(liveHeading(at('tool'), { stopping: true })).toBe('Stopping');
  });

  it('lets a pause outrank the work, until the next request ends it', () => {
    expect(liveHeading(at('tool', retry), everything)).toBe('Retrying, 2 of 10');
    // The retry worked: the word stood over the whole thought and the whole
    // paragraph that proved it, until a block of either was finished.
    expect(liveHeading(at('idle', retry), { thinking: true, pauseOver: true })).toBe('Thinking');
    expect(liveHeading(at('idle', retry), { reply: true, pauseOver: true })).toBe('Writing');
    expect(liveHeading(at('idle', retry), { pauseOver: true })).toBe('Waiting for Claude');
  });

  it('leaves a compaction up until the CLI says it is over', () => {
    expect(liveMood(at('idle', compacting), { ...everything, pauseOver: true })).toBe('compacting');
  });

  it('says what is being written over any call before it', () => {
    // The report: a minute of Write under "Thinking", because the thought
    // before it was still in the buffer and the call was not an item yet.
    for (const source of ['tool', 'subagent', 'thinking', 'idle'] as const) {
      expect(liveMood(at(source), everything)).toBe('writing');
      expect(liveHeading(at(source), everything)).toBe('Writing poem.md');
    }
  });

  it('lets a running tool and an awaited subagent outrank both buffers', () => {
    for (const source of ['tool', 'subagent'] as const) {
      expect(liveMood(at(source), { thinking: true, reply: true })).toBe(source);
      expect(liveHeading(at(source), { thinking: true, reply: true })).toBe('any words at all');
    }
  });

  it('fills the gap with the buffers, thinking first', () => {
    expect(liveMood(at('idle'), { thinking: true, reply: true })).toBe('thinking');
    expect(liveMood(at('idle'), { reply: true })).toBe('writing');
    expect(liveMood(at('idle'))).toBe('idle');
    expect(liveHeading(at('idle'))).toBe('Waiting for Claude');
  });

  it('says it is writing over a thought that is already finished', () => {
    // The thought is the newest item until the reply after it is whole.
    expect(liveMood(at('thinking'), { reply: true })).toBe('writing');
    expect(liveMood(at('thinking'))).toBe('thinking');
  });
});

describe('readStreamSignal', () => {
  it('reads the running thinking-token estimate', () => {
    expect(
      readStreamSignal({ type: 'system', subtype: 'thinking_tokens', estimated_tokens: 92 })
    ).toEqual({ thinkingTokens: 92 });
  });

  it('ignores a thinking_tokens message with no number', () => {
    expect(readStreamSignal({ type: 'system', subtype: 'thinking_tokens' })).toEqual({});
  });

  it('extracts streaming thinking text', () => {
    expect(
      readStreamSignal({
        type: 'stream_event',
        event: { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'we' } },
      })
    ).toEqual({ thinkingDelta: 'we' });
  });

  it('reports the start of a thinking block so a separator can be inserted', () => {
    expect(
      readStreamSignal({
        type: 'stream_event',
        event: { type: 'content_block_start', content_block: { type: 'thinking' } },
      })
    ).toEqual({ thinkingStarted: true });
  });

  it('does not clear live thinking when a block closes', () => {
    // Thinking blocks close moments after opening; clearing there made the text
    // flash and vanish before it could be read.
    expect(readStreamSignal({ type: 'stream_event', event: { type: 'content_block_stop' } })).toEqual(
      {}
    );
    expect(readStreamSignal({ type: 'stream_event', event: { type: 'message_stop' } })).toEqual({});
  });

  it('ignores the start of a non-thinking block', () => {
    expect(
      readStreamSignal({
        type: 'stream_event',
        event: { type: 'content_block_start', content_block: { type: 'text' } },
      })
    ).toEqual({});
  });

  it('reads text deltas, so the reply can be shown as it is written', () => {
    // This once asserted the opposite. The deltas were arriving and being
    // dropped, which is why an answer appeared all at once instead of
    // streaming.
    expect(
      readStreamSignal({
        type: 'stream_event',
        event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'hi' } },
      })
    ).toEqual({ textDelta: 'hi' });
  });

  it('returns nothing for ordinary messages and malformed events', () => {
    expect(readStreamSignal({ type: 'assistant', message: { content: [] } })).toEqual({});
    expect(readStreamSignal({ type: 'system', subtype: 'init' })).toEqual({});
    expect(readStreamSignal({ type: 'stream_event' })).toEqual({});
    expect(readStreamSignal({ type: 'stream_event', event: {} })).toEqual({});
  });
});

describe('groupForDisplay', () => {
  const tool = (id: string, status: 'running' | 'done' | 'error' = 'done') =>
    ({ kind: 'tool', id, name: 'Bash', summary: id, detail: id, status }) as const;

  it('leaves a lone tool call ungrouped', () => {
    expect(groupForDisplay([tool('t1')])).toEqual([tool('t1')]);
  });

  it('collapses consecutive tool calls into one group', () => {
    const nodes = groupForDisplay([tool('t1'), tool('t2'), tool('t3')]);
    expect(nodes).toHaveLength(1);
    expect(nodes[0]).toMatchObject({ kind: 'toolGroup', id: 't1' });
  });

  it('does not merge runs separated by other content', () => {
    const nodes = groupForDisplay([
      tool('t1'),
      tool('t2'),
      { kind: 'text', id: 'x', text: 'hi' },
      tool('t3'),
      tool('t4'),
    ]);
    expect(nodes.map((node) => node.kind)).toEqual(['toolGroup', 'text', 'toolGroup']);
  });

  it('keeps non-tool content untouched and in order', () => {
    const items = [
      { kind: 'user', id: 'u', text: 'q' },
      { kind: 'thinking', id: 'k', text: 'hmm' },
      { kind: 'text', id: 't', text: 'a' },
    ] as const;
    expect(groupForDisplay([...items])).toEqual([...items]);
  });

  it('handles an empty list', () => {
    expect(groupForDisplay([])).toEqual([]);
  });
});

describe('turn scoping', () => {
  it('counts tool calls per turn, not cumulatively over the session', () => {
    const first = [
      { type: 'user', parent_tool_use_id: null, message: { content: 'first' } },
      assistant(null, { type: 'tool_use', id: 't1', name: 'Grep', input: { pattern: 'a' } }),
      assistant(null, { type: 'tool_use', id: 't2', name: 'Grep', input: { pattern: 'b' } }),
    ] as RawMessage[];
    expect(describeActivity(buildSessionView(first)).toolCount).toBe(2);

    const second = [
      ...first,
      { type: 'user', parent_tool_use_id: null, message: { content: 'second' } },
      assistant(null, { type: 'tool_use', id: 't3', name: 'Read', input: { file_path: 'x' } }),
    ] as RawMessage[];
    const view = buildSessionView(second);
    expect(view.turns).toBe(2);
    expect(describeActivity(view).toolCount).toBe(1);
    expect(describeActivity(view).lines).toEqual(['Read x']);
  });

  it('stamps each subagent with the turn that dispatched it', () => {
    const view = buildSessionView([
      { type: 'user', parent_tool_use_id: null, message: { content: 'go' } },
      assistant(null, { type: 'tool_use', id: 'a1', name: 'Agent', input: { subagent_type: 'x' } }),
      { type: 'user', parent_tool_use_id: null, message: { content: 'again' } },
      assistant(null, { type: 'tool_use', id: 'a2', name: 'Agent', input: { subagent_type: 'y' } }),
    ]);
    expect(view.agents.map((agent) => agent.turn)).toEqual([1, 2]);
  });
});

describe('background subagents', () => {
  const dispatch = (background?: boolean): RawMessage =>
    assistant(null, {
      type: 'tool_use',
      id: 'a1',
      name: 'Agent',
      input: {
        subagent_type: 'Explore',
        ...(background === undefined ? {} : { run_in_background: background }),
      },
    });

  const toolResult: RawMessage = {
    type: 'user',
    parent_tool_use_id: null,
    message: { content: [{ type: 'tool_result', tool_use_id: 'a1' }] },
  };

  it('stays running when its immediate tool_result arrives', () => {
    // A backgrounded Agent answers at once with "running in the background";
    // treating that as completion made the live panel never appear.
    const view = buildSessionView([dispatch(true), toolResult]);
    expect(view.agents[0].status).toBe('running');
  });

  it('settles a rejected dispatch immediately instead of waiting forever', () => {
    // A concurrency/budget rejection answers the immediate tool_result with
    // is_error, and never gets a task_started or task_notification after -
    // the dispatch never actually started. Confirmed against a real rejection
    // via scripts/probe-subagent-nesting.mjs.
    const view = buildSessionView([
      dispatch(true),
      {
        type: 'user',
        parent_tool_use_id: null,
        message: {
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'a1',
              is_error: true,
              content: 'Concurrent subagent limit reached. You can run 20 subagents at once.',
            },
          ],
        },
      },
    ]);
    expect(view.agents[0].status).toBe('error');
  });

  it('settles on the task notification instead', () => {
    const view = buildSessionView([
      dispatch(true),
      toolResult,
      { type: 'system', subtype: 'task_notification', tool_use_id: 'a1', status: 'completed' },
    ]);
    expect(view.agents[0].status).toBe('done');
  });

  it('reports a failed background task as an error', () => {
    const view = buildSessionView([
      dispatch(true),
      { type: 'system', subtype: 'task_notification', tool_use_id: 'a1', status: 'failed' },
    ]);
    expect(view.agents[0].status).toBe('error');
  });

  it('still settles a foreground agent on its tool_result', () => {
    const view = buildSessionView([dispatch(false), toolResult]);
    expect(view.agents[0].status).toBe('done');
  });

  it('ignores a task notification with no tool_use_id', () => {
    const view = buildSessionView([
      dispatch(true),
      { type: 'system', subtype: 'task_notification', status: 'completed' },
    ]);
    expect(view.agents[0].status).toBe('running');
  });
});

/**
 * The three node shapes the walks below are tested against. File-scope because
 * `countDescendants`, `runningWorkflowAgents` and `liveSubagents` all need them
 * and each had grown its own copy - three places to edit when a required field
 * is added to one of the types.
 */
const leaf = (id: string, status: AgentNode['status'] = 'running'): AgentNode => ({
  id,
  turn: 0,
  label: id,
  subagentType: 'x',
  status,
  items: [],
  children: [],
});
const agentProgress = (agentId: string, state: string): WorkflowAgentProgress => ({
  agentId,
  label: agentId,
  phaseIndex: 1,
  state,
  attempt: 1,
});
const workflow = (
  id: string,
  agents: WorkflowAgentProgress[],
  status: WorkflowNode['status'] = 'running'
): WorkflowNode => ({ id, turn: 0, label: id, status, phases: [], agents });

describe('countDescendants', () => {
  it('is zero for a subagent with no children', () => {
    expect(countDescendants(leaf('solo'))).toBe(0);
  });

  it('counts direct children', () => {
    const node = { ...leaf('root'), children: [leaf('a'), leaf('b')] };
    expect(countDescendants(node)).toBe(2);
  });

  it('counts grandchildren too, not just direct children', () => {
    const node = {
      ...leaf('root'),
      children: [{ ...leaf('a'), children: [leaf('a1'), leaf('a2')] }],
    };
    expect(countDescendants(node)).toBe(3);
  });
});

describe('runningWorkflowAgents', () => {
  it('counts agents that are neither done, error, nor failed', () => {
    const workflows = [workflow('wf1', [agentProgress('a1', 'start'), agentProgress('a2', 'done')])];
    expect(runningWorkflowAgents(workflows).map((a) => a.agentId)).toEqual(['a1']);
  });

  it('excludes error and failed states too', () => {
    const workflows = [workflow('wf1', [agentProgress('a1', 'error'), agentProgress('a2', 'failed')])];
    expect(runningWorkflowAgents(workflows)).toEqual([]);
  });

  it('spans every workflow, not just the first', () => {
    const workflows = [workflow('wf1', [agentProgress('a1', 'start')]), workflow('wf2', [agentProgress('a2', 'start')])];
    expect(runningWorkflowAgents(workflows).map((a) => a.agentId)).toEqual(['a1', 'a2']);
  });

  it('is empty for no workflows', () => {
    expect(runningWorkflowAgents([])).toEqual([]);
  });
});

describe('liveSubagents', () => {
  const byId = (workflows: WorkflowNode[]) => Object.fromEntries(workflows.map((w) => [w.id, w]));
  /** A view with nothing in it but the two things `liveSubagents` reads. */
  const viewOf = (agents: AgentNode[], workflows: WorkflowNode[]): SessionView => ({
    main: [],
    agents,
    agentsById: {},
    workflowsById: byId(workflows),
    status: 'running',
    turns: 1,
    results: 0,
  });

  it('counts both kinds of subagent, at any depth', () => {
    const agents = [{ ...leaf('root'), children: [leaf('child')] }, leaf('done', 'done')];
    const live = liveSubagents(
      agents,
      byId([workflow('wf1', [agentProgress('a1', 'start'), agentProgress('a2', 'done')])])
    );
    expect(live.agents.map((node) => node.id)).toEqual(['root', 'child']);
    expect(live.count).toBe(3);
  });

  it('keeps a running workflow that has no agents reported yet', () => {
    // Between phases a run reports nothing live, and the pin stays open on it
    // rather than blinking out mid-transition - which is what `active` says and
    // `count` cannot.
    const live = liveSubagents([], byId([workflow('wf1', []), workflow('wf2', [], 'done')]));
    expect(live.workflows.map((w) => w.id)).toEqual(['wf1']);
    expect(live.count).toBe(0);
    expect(live.active).toBe(true);
  });

  it('is what the live strip waits for once the turn is over, workflow agents included', () => {
    const view = viewOf(
      [leaf('root')],
      [
        workflow('wf1', [
          agentProgress('a1', 'start'),
          agentProgress('a2', 'start'),
          agentProgress('a3', 'start'),
        ]),
      ]
    );
    const after = describeActivity(view, { turnRunning: false });
    expect(after.label).toBe('Waiting for subagents');
    expect(after.source).toBe('subagent');
  });

  it('waits for a lone workflow agent the way it waits for a lone subagent', () => {
    const view = viewOf([], [workflow('wf1', [agentProgress('a1', 'start')])]);
    expect(describeActivity(view, { turnRunning: false }).label).toBe('Waiting for a subagent');
    // A workflow never holds the turn that started it.
    expect(describeActivity(view).label).toBe('Waiting for Claude');
  });
});

describe('trimForMemory', () => {
  it('drops a tool_result body while keeping what the fold reads', () => {
    const trimmed = trimForMemory({
      type: 'user',
      parent_tool_use_id: null,
      message: {
        content: [
          { type: 'tool_result', tool_use_id: 't1', is_error: true, content: 'x'.repeat(100000) },
        ],
      },
    });
    const block = (trimmed.message?.content as Record<string, unknown>[])[0];
    expect(block.content).toBeUndefined();
    expect(block.tool_use_id).toBe('t1');
    expect(block.is_error).toBe(true);
  });

  it('still settles a tool call after trimming', () => {
    const messages = [
      {
        type: 'assistant',
        parent_tool_use_id: null,
        message: {
          content: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'a.ts' } }],
        },
      },
      trimForMemory({
        type: 'user',
        parent_tool_use_id: null,
        message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'huge' }] },
      }),
    ];
    expect(buildSessionView(messages).main[0]).toMatchObject({ status: 'done' });
  });

  it('leaves assistant messages and string content untouched', () => {
    const assistantMessage: RawMessage = {
      type: 'assistant',
      parent_tool_use_id: null,
      message: { content: [{ type: 'text', text: 'keep me' }] },
    };
    expect(trimForMemory(assistantMessage)).toBe(assistantMessage);

    const typed: RawMessage = {
      type: 'user',
      parent_tool_use_id: null,
      message: { content: 'what the user typed' },
    };
    expect(trimForMemory(typed)).toBe(typed);
  });
});

describe('background dispatch without the flag', () => {
  const omitted: RawMessage = {
    type: 'assistant',
    parent_tool_use_id: null,
    message: {
      content: [
        // Real dispatches frequently omit run_in_background entirely, because
        // background is the default. This is the case that shipped broken.
        { type: 'tool_use', id: 'a9', name: 'Agent', input: { subagent_type: 'Explore' } },
      ],
    },
  };
  const result: RawMessage = {
    type: 'user',
    parent_tool_use_id: null,
    message: { content: [{ type: 'tool_result', tool_use_id: 'a9' }] },
  };

  it('treats an omitted run_in_background as background', () => {
    expect(buildSessionView([omitted, result]).agents[0].status).toBe('running');
  });

  it('settles it on its task notification', () => {
    const view = buildSessionView([
      omitted,
      result,
      { type: 'system', subtype: 'task_notification', tool_use_id: 'a9', status: 'completed' },
    ]);
    expect(view.agents[0].status).toBe('done');
  });
});

describe('local command output', () => {
  const note = (text: string): RawMessage => ({
    type: 'user',
    parent_tool_use_id: null,
    message: { content: text },
  });

  it('renders the CLI reporting itself as a note, not as a user turn', () => {
    const view = buildSessionView([
      note('<local-command-stdout>Set model to sonnet (claude-sonnet-5)</local-command-stdout>'),
    ]);
    expect(view.main).toEqual([
      { kind: 'note', id: 'i0', text: 'Set model to sonnet (claude-sonnet-5)' },
    ]);
  });

  it('does not count it as a turn', () => {
    // It was inflating the turn counter, which scopes the live strip.
    const view = buildSessionView([
      note('real question'),
      note('<local-command-stdout>Set model to sonnet</local-command-stdout>'),
    ]);
    expect(view.turns).toBe(1);
  });

  it('handles stderr and drops an empty payload', () => {
    expect(
      buildSessionView([note('<local-command-stderr>it failed</local-command-stderr>')]).main[0]
    ).toMatchObject({ kind: 'note', text: 'it failed' });
    expect(
      buildSessionView([note('<local-command-stdout></local-command-stdout>')]).main
    ).toEqual([]);
  });

  it('leaves a message that merely mentions the tag alone', () => {
    const view = buildSessionView([note('what does <local-command-stdout> mean?')]);
    expect(view.main[0]).toMatchObject({ kind: 'user' });
  });
});

/**
 * The message the host sends itself when a `run_in_terminal` command ends
 * after its tool call has already answered "still running".
 *
 * The only wrapper the panel folds that is OURS rather than the CLI's, and it
 * needs folding for the same two reasons `<local-command-stdout>` does: drawn
 * raw it is a bubble the user appears to have typed, and counted raw it
 * inflates the turn counter that scopes the live strip.
 */
describe('a terminal command that finished after its tool call', () => {
  const note = (text: string): RawMessage => ({
    type: 'user',
    parent_tool_use_id: null,
    message: { content: text },
  });

  const finished = (body: string): RawMessage =>
    note(`<${TERMINAL_LATE_END_TAG}>\n${body}\n</${TERMINAL_LATE_END_TAG}>`);

  /**
   * The first line only, and the rest dropped on purpose: the body carries the
   * output tail because the MODEL has no other way to see it, while the user
   * has the terminal open beside the panel.
   */
  it('draws the first line as a note and leaves the output to the terminal', () => {
    const view = buildSessionView([
      finished('`npm test` finished in VS Code terminal [3] - exit 0.\n\n12 passed\n8 skipped'),
    ]);
    expect(view.main).toEqual([
      {
        kind: 'note',
        id: 'i0',
        text: '`npm test` finished in VS Code terminal [3] - exit 0.',
        background: true,
      },
    ]);
  });

  it('does not count as a turn', () => {
    const view = buildSessionView([
      note('run the tests in the terminal'),
      finished('`npm test` finished in VS Code terminal [3] - exit 0.\n\n12 passed'),
    ]);
    expect(view.turns).toBe(1);
  });

  it('leaves a message that merely mentions the tag alone', () => {
    const view = buildSessionView([note(`what is <${TERMINAL_LATE_END_TAG}>?`)]);
    expect(view.main[0]).toMatchObject({ kind: 'user' });
  });
});

describe('a slash command replayed from a stored transcript', () => {
  const sent = (text: string): RawMessage => ({
    type: 'user',
    parent_tool_use_id: null,
    message: { content: text },
  });

  /**
   * The reported message, verbatim (2026-08-27, with a screenshot). The
   * wording rules live in `test/slashCommandReplay.test.ts` - what is checked
   * here is that the bubble actually uses them, which is the half a pure
   * function cannot prove on its own.
   */
  it('draws the command, not the tags', () => {
    const view = buildSessionView([
      sent(
        '<command-message>session-summary</command-message>\n' +
          '<command-name>/session-summary</command-name>'
      ),
    ]);
    expect(view.main[0]).toMatchObject({ kind: 'user', text: '/session-summary' });
  });

  it('is still a turn, unlike the two wrappers above', () => {
    // The other two are the CLI talking about itself. This one is something
    // the reader sent, so it stays rewindable and stays counted.
    const view = buildSessionView([
      sent('<command-name>/model</command-name>\n<command-args>default</command-args>'),
    ]);
    expect(view.turns).toBe(1);
    expect(view.main[0]).toMatchObject({ kind: 'user', text: '/model default', turn: 0 });
  });

  it('leaves a message that merely mentions the tag alone', () => {
    const asked = 'why does <command-name>/model</command-name> show up after a reload?';
    const view = buildSessionView([sent(asked)]);
    expect(view.main[0]).toMatchObject({ kind: 'user', text: asked });
  });
});

describe('a background completion replayed on resume', () => {
  // Reported live (2026-08-25): a resumed session showed this exact raw tag
  // as prose in the transcript, because task_notification is not part of the
  // persisted history - this is the only carrier for a completion that
  // happened while the panel was closed. Shape trimmed from that real
  // message.
  const note = (text: string): RawMessage => ({
    type: 'user',
    parent_tool_use_id: null,
    message: { content: text },
  });
  const dispatch: RawMessage = {
    type: 'assistant',
    parent_tool_use_id: null,
    message: {
      content: [{ type: 'tool_use', id: 'a1', name: 'Agent', input: { subagent_type: 'general-purpose' } }],
    },
  };
  const tag = (fields: string) => `<task-notification>\n${fields}\n</task-notification>`;

  it('settles the agent from the replayed tag instead of leaving it stuck running', () => {
    const view = buildSessionView([
      dispatch,
      note(tag('<tool-use-id>a1</tool-use-id>\n<status>completed</status>\n<summary>done</summary>')),
    ]);
    expect(view.agentsById['a1'].status).toBe('done');
  });

  it('settles as error for a failed status', () => {
    const view = buildSessionView([
      dispatch,
      note(tag('<tool-use-id>a1</tool-use-id>\n<status>failed</status>')),
    ]);
    expect(view.agentsById['a1'].status).toBe('error');
  });

  it('shows the summary as a clean note instead of the raw tag', () => {
    const view = buildSessionView([
      dispatch,
      note(
        tag(
          '<tool-use-id>a1</tool-use-id>\n<status>completed</status>\n' +
            '<summary>Dynamic workflow "x" completed</summary>\n<result>{"very":"long"}</result>'
        )
      ),
    ]);
    const notes = view.main.filter((item) => item.kind === 'note');
    expect(notes).toEqual([{ kind: 'note', id: expect.any(String), text: 'Dynamic workflow "x" completed', background: true }]);
  });

  it('does not count the replayed tag as a user turn', () => {
    const view = buildSessionView([
      dispatch,
      note(tag('<tool-use-id>a1</tool-use-id>\n<status>completed</status>')),
    ]);
    expect(view.turns).toBe(0);
  });

  it('leaves a message that merely mentions the tag alone', () => {
    const view = buildSessionView([note('what does <task-notification> mean?')]);
    expect(view.main[0]).toMatchObject({ kind: 'user' });
  });

  // The shape a plugin's background review leaves behind (8 of the 208 such
  // rows on this machine, 2026-10-18): the tag, then a reminder written to the
  // model. Anchored at both ends, the old pattern drew all of it as a bubble
  // the user appeared to have typed, and counted it as a turn.
  it('folds a tag followed by a system reminder into the same clean note', () => {
    const view = buildSessionView([
      note(
        '<task-notification>\n<summary>Background security review found: a problem in probe.mjs</summary>\n' +
          '</task-notification>\n<system-reminder>\nAddress or acknowledge the findings below.\n</system-reminder>'
      ),
    ]);
    expect(view.main).toEqual([
      { kind: 'note', id: expect.any(String), text: 'Background security review found: a problem in probe.mjs', background: true },
    ]);
    expect(view.turns).toBe(0);
  });
});

describe('streaming the reply', () => {
  const streamEvent = (delta: Record<string, unknown>): RawMessage => ({
    type: 'stream_event',
    event: { type: 'content_block_delta', delta },
  });

  it('reads reply text deltas', () => {
    expect(readStreamSignal(streamEvent({ type: 'text_delta', text: 'Hel' }))).toEqual({
      textDelta: 'Hel',
    });
  });

  it('keeps reply and thinking deltas apart', () => {
    expect(readStreamSignal(streamEvent({ type: 'thinking_delta', thinking: 'hm' }))).toEqual({
      thinkingDelta: 'hm',
    });
  });

  it('ignores a text delta with no string payload', () => {
    expect(readStreamSignal(streamEvent({ type: 'text_delta' }))).toEqual({});
    expect(readStreamSignal(streamEvent({ type: 'text_delta', text: 42 }))).toEqual({});
  });

  it('still ignores deltas it has no use for', () => {
    expect(readStreamSignal(streamEvent({ type: 'signature_delta', signature: 'x' }))).toEqual({});
  });
});

describe('streaming a tool call', () => {
  // This once asserted that a tool's input was ignored, the same mistake the
  // text deltas above were once tested into: a long Write sat for most of a
  // minute under "Thinking" with nothing drawn, while all of it was arriving.
  const event = (body: Record<string, unknown>, parent: string | null = null): RawMessage => ({
    type: 'stream_event',
    parent_tool_use_id: parent,
    event: { index: 2, ...body },
  });

  it('reads the start of a call, its input and its end', () => {
    expect(
      readStreamSignal(event({ type: 'content_block_start', content_block: { type: 'tool_use', id: 't1', name: 'Write' } }))
    ).toEqual({ toolStarted: { index: 2, id: 't1', name: 'Write' } });
    expect(
      readStreamSignal(event({ type: 'content_block_delta', delta: { type: 'input_json_delta', partial_json: '{"a' } }))
    ).toEqual({ toolInput: { index: 2, json: '{"a' } });
    expect(readStreamSignal(event({ type: 'content_block_stop' }))).toEqual({ blockStopped: 2 });
  });

  it('reads the start of an API call, after which block indexes start again', () => {
    expect(readStreamSignal(event({ type: 'message_start' }))).toEqual({ messageStarted: true });
    expect(readStreamSignal(event({ type: 'message_start' }, 'agent-1'))).toEqual({});
  });

  it('leaves a subagent call alone, which the main transcript never draws', () => {
    expect(
      readStreamSignal(
        event({ type: 'content_block_start', content_block: { type: 'tool_use', id: 't1', name: 'Write' } }, 'agent-1')
      )
    ).toEqual({});
  });
});

describe('stopping a subagent', () => {
  const dispatched: RawMessage = {
    type: 'assistant',
    parent_tool_use_id: null,
    message: {
      content: [{ type: 'tool_use', id: 'a1', name: 'Agent', input: { subagent_type: 'Explore' } }],
    },
  };

  it('records the task id, which is the only handle that can stop the work', () => {
    const view = buildSessionView([
      dispatched,
      { type: 'system', subtype: 'task_started', tool_use_id: 'a1', task_id: 'tsk_1' },
    ]);
    expect(view.agents[0].taskId).toBe('tsk_1');
    expect(view.agents[0].status).toBe('running');
  });

  it('believes task_started over the dispatch arguments about backgrounding', () => {
    // run_in_background was absent, which we treat as background - but the CLI
    // says this one blocks, and it knows.
    const view = buildSessionView([
      dispatched,
      {
        type: 'system',
        subtype: 'task_started',
        tool_use_id: 'a1',
        task_id: 't',
        is_backgrounded: false,
      },
      {
        type: 'user',
        parent_tool_use_id: null,
        message: { content: [{ type: 'tool_result', tool_use_id: 'a1' }] },
      },
    ]);
    expect(view.agents[0].status).toBe('done');
  });

  it('keeps the id fresh as progress arrives', () => {
    const view = buildSessionView([
      dispatched,
      { type: 'system', subtype: 'task_started', tool_use_id: 'a1', task_id: 'tsk_1' },
      { type: 'system', subtype: 'task_progress', tool_use_id: 'a1', task_id: 'tsk_1' },
    ]);
    expect(view.agents[0].taskId).toBe('tsk_1');
  });

  it('ignores task messages for something that is not a subagent', () => {
    const view = buildSessionView([
      { type: 'system', subtype: 'task_started', tool_use_id: 'unknown', task_id: 'x' },
    ]);
    expect(view.agents).toEqual([]);
  });

  it('marks a subagent stopped, not done, when the user stops it', () => {
    // Confirmed via scripts/probe-subagent-stop.mjs: session.stopTask() (what
    // the Stop button calls) produces a real task_notification with status
    // "stopped" - not silence the panel has to guess at. Folding that into
    // 'done' would show the same dot and label as a subagent that finished on
    // its own.
    const view = buildSessionView([
      dispatched,
      { type: 'system', subtype: 'task_started', tool_use_id: 'a1', task_id: 'tsk_1' },
      { type: 'system', subtype: 'task_notification', tool_use_id: 'a1', status: 'stopped' },
    ]);
    expect(view.agents[0].status).toBe('stopped');
  });
});

describe('a Workflow run', () => {
  // Shapes below are trimmed from real messages captured by
  // scripts/probe-workflow-nesting.mjs against a live Workflow call.
  const dispatch: RawMessage = {
    type: 'assistant',
    parent_tool_use_id: null,
    message: {
      content: [
        { type: 'tool_use', id: 'wf1', name: 'Workflow', input: { description: 'probe workflow nesting' } },
      ],
    },
  };
  const started: RawMessage = {
    type: 'system',
    subtype: 'task_started',
    task_id: 'wexample1',
    tool_use_id: 'wf1',
    task_type: 'local_workflow',
    workflow_name: 'probe',
  };
  const progress = (state: string, extra: Record<string, unknown> = {}): RawMessage => ({
    type: 'system',
    subtype: 'task_progress',
    task_id: 'wexample1',
    tool_use_id: 'wf1',
    summary: 'probe workflow nesting',
    workflow_progress: [
      { type: 'workflow_phase', index: 1, title: 'Probe' },
      {
        type: 'workflow_agent',
        index: 1,
        label: 'probe-child',
        phaseIndex: 1,
        agentId: 'a000000000000050f',
        model: 'claude-haiku-4-5-20251001',
        state,
        attempt: 1,
        promptPreview: 'Reply with exactly: done',
        ...extra,
      },
    ],
  });
  const notified: RawMessage = {
    type: 'system',
    subtype: 'task_notification',
    task_id: 'wexample1',
    tool_use_id: 'wf1',
    status: 'completed',
  };

  it('does not settle to done on its own placeholder acknowledgment', () => {
    // Reported live (2026-08-25): the run's own status flipped to 'done' the
    // moment the "Workflow launched in the background..." tool_result
    // arrived - the SAME placeholder-ack every Workflow dispatch gets,
    // unrelated to whether the run itself has finished. Its agents kept
    // updating correctly from real task_progress, so the live pin's header
    // (counting agent state) still said "2 subagents working" while its body
    // (filtering on workflow.status) had already gone empty, because status
    // said 'done' minutes before the run actually was.
    const view = buildSessionView([
      dispatch,
      {
        type: 'user',
        parent_tool_use_id: null,
        message: {
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'wf1',
              is_error: false,
              content: 'Workflow launched in the background. Task ID: wexample1',
            },
          ],
        },
      },
      progress('start'),
    ]);
    expect(view.workflowsById['wf1'].status).toBe('running');
  });

  it('anchors the run in the transcript, not in the agent tree', () => {
    // Confirmed via the probe: nothing from inside a Workflow run ever carries
    // parent_tool_use_id pointing at its tool_use - the whole thing is one
    // anchor plus whatever task_progress reports.
    const view = buildSessionView([dispatch, started, progress('start')]);
    expect(view.main).toEqual([{ kind: 'workflow', id: 'wf1' }]);
    expect(view.agents).toEqual([]);
    expect(view.workflowsById['wf1']).toMatchObject({
      label: 'probe workflow nesting',
      status: 'running',
    });
  });

  it('folds phase and agent progress from task_progress', () => {
    const view = buildSessionView([dispatch, started, progress('start')]);
    const workflow = view.workflowsById['wf1'];
    expect(workflow.phases).toEqual([{ index: 1, title: 'Probe' }]);
    expect(workflow.agents).toHaveLength(1);
    expect(workflow.agents[0]).toMatchObject({
      agentId: 'a000000000000050f',
      label: 'probe-child',
      state: 'start',
    });
  });

  it('marks a nested workflow() call as a child phase and strips the raw prefix', () => {
    // Shape captured live (2026-08-26) from an actual workflow() nested inside
    // another: the child's own phase() calls never surface at the outer
    // level - only one "kind": "child" phase entry, titled with a
    // "▸ " prefix, with the child's agents grouped directly under it.
    const view = buildSessionView([
      dispatch,
      started,
      {
        type: 'system',
        subtype: 'task_progress',
        tool_use_id: 'wf1',
        workflow_progress: [
          { type: 'workflow_phase', index: 1, title: 'Level1' },
          { type: 'workflow_phase', index: 2, title: '▸ level-2', kind: 'child' },
          {
            type: 'workflow_agent',
            index: 1,
            label: 'level2-agent',
            phaseIndex: 2,
            agentId: 'a000000000000051f',
            state: 'done',
            attempt: 1,
            resultPreview: 'level-2 done',
          },
        ],
      },
    ]);
    const workflow = view.workflowsById['wf1'];
    expect(workflow.phases).toEqual([
      { index: 1, title: 'Level1' },
      { index: 2, title: 'level-2', kind: 'child' },
    ]);
    expect(workflow.agents[0]).toMatchObject({ phaseIndex: 2, resultPreview: 'level-2 done' });
  });

  it('leaves an ordinary phase without a kind field at all', () => {
    const view = buildSessionView([dispatch, started, progress('start')]);
    expect(view.workflowsById['wf1'].phases[0]).not.toHaveProperty('kind');
  });

  it('updates the same agent in place rather than duplicating it', () => {
    // Every snapshot repeats every phase/agent seen so far, not a diff - the
    // real run's second task_progress carried the same agentId with state
    // moved from 'start' to 'done' and the result fields filled in.
    const view = buildSessionView([
      dispatch,
      started,
      progress('start'),
      progress('done', { resultPreview: 'done', tokens: 39560, toolCalls: 0, durationMs: 2394 }),
    ]);
    const workflow = view.workflowsById['wf1'];
    expect(workflow.agents).toHaveLength(1);
    expect(workflow.agents[0]).toMatchObject({
      state: 'done',
      resultPreview: 'done',
      tokens: 39560,
    });
  });

  it('settles the run on its own task_notification, the same way an agent does', () => {
    const view = buildSessionView([dispatch, started, progress('done'), notified]);
    expect(view.workflowsById['wf1'].status).toBe('done');
  });

  it('resolves a straggling agent when the run settles without a final update for it', () => {
    // Reported live (2026-08-25): a workflow agent still mid-flight when the
    // LAST task_progress snapshot was captured never gets another one before
    // the run's own task_notification fires - the workflow showed "done"
    // while that one agent stayed stuck at 'start' forever.
    const view = buildSessionView([dispatch, started, progress('start'), notified]);
    const workflow = view.workflowsById['wf1'];
    expect(workflow.status).toBe('done');
    expect(workflow.agents[0].state).toBe('done');
  });

  it('resolves a straggler to error when the run itself failed', () => {
    const view = buildSessionView([
      dispatch,
      started,
      progress('start'),
      { ...notified, status: 'failed' },
    ]);
    const workflow = view.workflowsById['wf1'];
    expect(workflow.status).toBe('error');
    expect(workflow.agents[0].state).toBe('error');
  });

  it('keeps when each agent started, which a running row counts from', () => {
    const view = buildSessionView([dispatch, started, progress('start', { startedAt: 1791088306776 })]);
    expect(view.workflowsById['wf1'].agents[0].startedAt).toBe(1791088306776);
  });

  it('replaces a retried agent in its slot rather than keeping the attempt it replaced', () => {
    // A retry keeps its index and gets a new agentId, and the snapshot holds
    // only the new attempt. Matched
    // by agentId, the old one stayed on as a row that never finished.
    const view = buildSessionView([
      dispatch,
      started,
      progress('start'),
      progress('start', { agentId: 'a-retry', attempt: 2 }),
    ]);
    const agents = view.workflowsById['wf1'].agents;
    expect(agents).toHaveLength(1);
    expect(agents[0]).toMatchObject({ agentId: 'a-retry', attempt: 2 });
  });

  it('closes the agents of a reopened run, not only the run', () => {
    // A reload replays the run's LAST snapshot, and one taken mid-flight has
    // an agent still running in it. History end settled the workflow and left
    // that row running, so "1 subagent working" stayed up after every reload.
    const view = buildSessionView([
      dispatch,
      progress('progress', { startedAt: 1791088306776, tokens: 66_000 }),
      { type: 'companion_history_end' },
    ]);
    const workflow = view.workflowsById['wf1'];
    expect(workflow.status).toBe('done');
    // Stopped, not done: the snapshot is rewritten on every frame, so an agent
    // mid-flight in the last one is one the reload cut off.
    expect(workflow.agents[0].state).toBe('stopped');
    expect(liveSubagents(view.agents, view.workflowsById).count).toBe(0);
  });

  it('does not reopen an agent when a snapshot lands after the run settled', () => {
    const view = buildSessionView([dispatch, started, progress('start'), notified, progress('progress')]);
    expect(view.workflowsById['wf1'].agents[0].state).toBe('done');
  });

  it('does not tick off the agents of a run the user stopped', () => {
    const view = buildSessionView([
      dispatch,
      started,
      progress('progress'),
      { ...notified, status: 'stopped' },
    ]);
    const workflow = view.workflowsById['wf1'];
    expect(workflow.status).toBe('stopped');
    expect(workflow.agents[0].state).toBe('stopped');
  });

  it('stops a run, and its agents, when the CLI process ends under it', () => {
    // Nothing else would ever say so: the run's own notification never comes,
    // and its agents counted up their time for as long as the tab was open.
    const view = buildSessionView([
      dispatch,
      started,
      progress('progress', { startedAt: 1791088306776 }),
      { type: 'companion_session_end' },
    ]);
    const workflow = view.workflowsById['wf1'];
    expect(workflow.status).toBe('stopped');
    expect(workflow.agents[0].state).toBe('stopped');
    expect(liveSubagents(view.agents, view.workflowsById).active).toBe(false);
  });

  it('leaves a run that already finished alone when the CLI ends', () => {
    const view = buildSessionView([
      dispatch,
      started,
      progress('done'),
      notified,
      { type: 'companion_session_end' },
    ]);
    const workflow = view.workflowsById['wf1'];
    expect(workflow.status).toBe('done');
    expect(workflow.agents[0].state).toBe('done');
  });

  it('shows an agent waiting for a slot, without counting it as working', () => {
    // Every agent is first reported queued: its index, no agentId, no startedAt.
    const queued = (state = 'start') => progress(state, { agentId: undefined, queuedAt: 1 });
    const waiting = buildSessionView([dispatch, started, queued()]);
    expect(waiting.workflowsById['wf1'].agents).toHaveLength(1);
    expect(liveSubagents(waiting.agents, waiting.workflowsById).count).toBe(0);

    // Then it starts, in the same slot.
    const going = buildSessionView([dispatch, started, queued(), progress('start', { startedAt: 2 })]);
    expect(going.workflowsById['wf1'].agents).toHaveLength(1);
    expect(going.workflowsById['wf1'].agents[0].agentId).toBe('a000000000000050f');
    expect(liveSubagents(going.agents, going.workflowsById).count).toBe(1);

    // And back to queued while it waits out a rate limit: no longer working,
    // and the attempt before the wait no longer holds the slot.
    const requeued = buildSessionView([dispatch, started, progress('progress', { startedAt: 2 }), queued()]);
    expect(requeued.workflowsById['wf1'].agents[0].startedAt).toBeUndefined();
    expect(liveSubagents(requeued.agents, requeued.workflowsById).count).toBe(0);

    // An agent that failed before it ever started is reported once, the same way.
    const failed = buildSessionView([dispatch, started, queued('error')]);
    expect(failed.workflowsById['wf1'].agents[0].state).toBe('error');
  });

  it('still matches by agentId an entry that carries no index', () => {
    const bare = (state: string) => progress(state, { index: undefined, agentId: 'a-x' });
    const view = buildSessionView([dispatch, started, bare('start'), bare('done')]);
    expect(view.workflowsById['wf1'].agents).toHaveLength(1);
    expect(view.workflowsById['wf1'].agents[0].state).toBe('done');
  });
});

describe("a plain subagent's progress summary", () => {
  it('is set from task_progress.summary when there is no workflow_progress', () => {
    const view = buildSessionView([
      assistant(null, {
        type: 'tool_use',
        id: 'a1',
        name: 'Agent',
        input: { subagent_type: 'general-purpose' },
      }),
      { type: 'system', subtype: 'task_progress', tool_use_id: 'a1', summary: 'Reading package.json' },
    ]);
    expect(view.agentsById['a1'].progressSummary).toBe('Reading package.json');
  });

  it('leaves it unset until the first summary arrives', () => {
    const view = buildSessionView([
      assistant(null, {
        type: 'tool_use',
        id: 'a1',
        name: 'Agent',
        input: { subagent_type: 'general-purpose' },
      }),
    ]);
    expect(view.agentsById['a1'].progressSummary).toBeUndefined();
  });
});

describe("a plain subagent's usage", () => {
  const spawn = assistant(null, {
    type: 'tool_use',
    id: 'a1',
    name: 'Agent',
    input: { subagent_type: 'general-purpose' },
  });

  it('is set from a live task_progress.usage', () => {
    const view = buildSessionView([
      spawn,
      {
        type: 'system',
        subtype: 'task_progress',
        tool_use_id: 'a1',
        summary: 'Reading package.json',
        usage: { total_tokens: 12400, tool_uses: 3, duration_ms: 45000 },
      },
    ]);
    expect(view.agentsById['a1'].usage).toEqual({ tokens: 12400, toolUses: 3, durationMs: 45000 });
  });

  it('is overwritten by the final task_notification.usage on settle', () => {
    const view = buildSessionView([
      spawn,
      {
        type: 'system',
        subtype: 'task_progress',
        tool_use_id: 'a1',
        usage: { total_tokens: 12400, tool_uses: 3, duration_ms: 45000 },
      },
      {
        type: 'system',
        subtype: 'task_notification',
        tool_use_id: 'a1',
        status: 'completed',
        usage: { total_tokens: 30100, tool_uses: 7, duration_ms: 92000 },
      },
    ]);
    expect(view.agentsById['a1'].usage).toEqual({ tokens: 30100, toolUses: 7, durationMs: 92000 });
  });

  it('leaves it unset when no usage has ever arrived', () => {
    const view = buildSessionView([spawn]);
    expect(view.agentsById['a1'].usage).toBeUndefined();
  });

  it('ignores a task_notification with no usage field, keeping the last live reading', () => {
    const view = buildSessionView([
      spawn,
      {
        type: 'system',
        subtype: 'task_progress',
        tool_use_id: 'a1',
        usage: { total_tokens: 12400, tool_uses: 3, duration_ms: 45000 },
      },
      { type: 'system', subtype: 'task_notification', tool_use_id: 'a1', status: 'completed' },
    ]);
    expect(view.agentsById['a1'].usage).toEqual({ tokens: 12400, toolUses: 3, durationMs: 45000 });
  });

  it('ignores a malformed usage object rather than writing NaN/undefined fields over a good reading', () => {
    const view = buildSessionView([
      spawn,
      {
        type: 'system',
        subtype: 'task_progress',
        tool_use_id: 'a1',
        usage: { total_tokens: 12400, tool_uses: 3, duration_ms: 45000 },
      },
      {
        type: 'system',
        subtype: 'task_progress',
        tool_use_id: 'a1',
        usage: { total_tokens: 'a lot', tool_uses: 3 },
      },
    ]);
    expect(view.agentsById['a1'].usage).toEqual({ tokens: 12400, toolUses: 3, durationMs: 45000 });
  });
});

describe("a plain subagent's model", () => {
  it('is set from an explicit input.model override', () => {
    const view = buildSessionView([
      assistant(null, {
        type: 'tool_use',
        id: 'a1',
        name: 'Agent',
        input: { subagent_type: 'general-purpose', model: 'opus' },
      }),
    ]);
    expect(view.agentsById['a1'].model).toBe('opus');
  });

  it('is left unset when the dispatch omits model, inheriting the session default', () => {
    const view = buildSessionView([
      assistant(null, {
        type: 'tool_use',
        id: 'a1',
        name: 'Agent',
        input: { subagent_type: 'general-purpose' },
      }),
    ]);
    expect(view.agentsById['a1'].model).toBeUndefined();
  });

  it('is left unset on an empty-string model rather than showing a blank fact', () => {
    const view = buildSessionView([
      assistant(null, {
        type: 'tool_use',
        id: 'a1',
        name: 'Agent',
        input: { subagent_type: 'general-purpose', model: '' },
      }),
    ]);
    expect(view.agentsById['a1'].model).toBeUndefined();
  });

  it('is left unset on a non-string model rather than propagating garbage', () => {
    const view = buildSessionView([
      assistant(null, {
        type: 'tool_use',
        id: 'a1',
        name: 'Agent',
        input: { subagent_type: 'general-purpose', model: 4 },
      }),
    ]);
    expect(view.agentsById['a1'].model).toBeUndefined();
  });
});

describe("a plain subagent's effort", () => {
  const facts = (input: Record<string, unknown>, displayName?: (model: string) => string | undefined) =>
    agentFacts(
      buildSessionView([assistant(null, { type: 'tool_use', id: 'a1', name: 'Agent', input })]).agentsById['a1'],
      0,
      displayName
    );

  it('sits after the model on the row, both named the way Settings names them', () => {
    // The input as CLI 2.1.296 sent it on 2026-10-12, asked for both overrides.
    const input = {
      description: 'Reply with PONG',
      subagent_type: 'general-purpose',
      run_in_background: false,
      effort: 'low',
      model: 'haiku',
    };
    expect(facts(input)).toEqual(['running', 'haiku', 'low effort']);
    expect(facts({ ...input, effort: 'xhigh' }, () => 'Haiku 5.5')).toEqual([
      'running',
      'Haiku 5.5',
      'extra high effort',
    ]);
  });

  it('is left off the row when absent or not a string', () => {
    expect(facts({ subagent_type: 'general-purpose' })).toEqual(['running']);
    expect(facts({ subagent_type: 'general-purpose', effort: 3 })).toEqual(['running']);
  });
});

describe('attached images in a user turn', () => {
  const shot = { url: 'data:image/png;base64,AAAB', name: 'shot.png', size: '240x120' };

  it('carries them onto the user item beside the text', () => {
    const view = buildSessionView([
      { type: 'user', parent_tool_use_id: null, message: { content: 'what is this' }, images: [shot] },
    ]);
    expect(view.main).toEqual([
      { kind: 'user', id: 'i0', text: 'what is this', turn: 0, images: [shot] },
    ]);
  });

  it('counts an image with no words as a turn', () => {
    // A screenshot on its own is the commonest way one gets sent, and a turn
    // that is not counted breaks the "current turn" scoping everywhere else.
    const view = buildSessionView([
      { type: 'user', parent_tool_use_id: null, message: { content: '' }, images: [shot] },
    ]);
    expect(view.turns).toBe(1);
    expect(view.main).toHaveLength(1);
  });

  it('leaves a plain turn without an images field at all', () => {
    const view = buildSessionView([
      { type: 'user', parent_tool_use_id: null, message: { content: 'no pictures' } },
    ]);
    expect(view.main[0]).not.toHaveProperty('images');
  });

  it('ignores anything in images that is not an image', () => {
    const view = buildSessionView([
      {
        type: 'user',
        parent_tool_use_id: null,
        message: { content: 'mixed' },
        images: [shot, null, 42, 'a-bare-url', { name: 'no url' }],
      },
    ]);
    expect((view.main[0] as { images?: unknown[] }).images).toEqual([shot]);
  });

  it('does not treat a tool_result message as an image turn', () => {
    // Tool results are user-role too; an images field can never appear on one,
    // but the guard has to hold if it ever did.
    const view = buildSessionView([
      {
        type: 'user',
        parent_tool_use_id: null,
        message: { content: [{ type: 'tool_result', tool_use_id: 'x', content: 'done' }] },
        images: [shot],
      },
    ]);
    expect(view.main).toEqual([]);
  });
});

describe('counting finished turns', () => {
  it('counts every result, not every change of status', () => {
    // Two results in a row carrying the same subtype leave `status` unchanged,
    // so anything watching only the status misses the second one - which is
    // how an interrupted turn left the panel silent while the next one ran.
    const view = buildSessionView([
      { type: 'result', subtype: 'error_during_execution' },
      { type: 'result', subtype: 'error_during_execution' },
    ]);
    expect(view.status).toBe('error');
    expect(view.results).toBe(2);
  });

  it('is zero before anything has finished', () => {
    expect(buildSessionView([]).results).toBe(0);
    expect(
      buildSessionView([
        { type: 'user', parent_tool_use_id: null, message: { content: 'hi' } },
      ]).results
    ).toBe(0);
  });

  it('counts a dropped turn and the one that replaced it separately', () => {
    const view = buildSessionView([
      { type: 'result', subtype: 'error_during_execution' },
      { type: 'result', subtype: 'success' },
    ]);
    expect(view.results).toBe(2);
    expect(view.status).toBe('ended');
  });
});

describe('naming a tool on screen', () => {
  it('leaves an ordinary tool alone', () => {
    expect(friendlyToolName('Bash')).toBe('Bash');
    expect(friendlyToolName('Read')).toBe('Read');
  });

  it("names the panel's own tool plainly", () => {
    // An MCP name is an address, not a name: nobody reads
    // "mcp__companion__set_plan" and thinks "plan".
    expect(friendlyToolName('mcp__companion__set_plan')).toBe('Set plan');
  });

  it('keeps the server for anything else, since several can be connected', () => {
    expect(friendlyToolName('mcp__m00nreport__get_launch_tests')).toBe(
      'm00nreport: get launch tests'
    );
  });

  it('survives a name that only looks like an MCP one', () => {
    expect(friendlyToolName('mcp__nounderscores')).toBe('mcp__nounderscores');
    expect(friendlyToolName('mcp__')).toBe('mcp__');
  });

  it('is what the transcript actually shows', () => {
    const view = buildSessionView([
      assistant(null, {
        type: 'tool_use',
        id: 't1',
        name: 'mcp__m00nreport__list_projects',
        input: {},
      }),
    ]);
    expect((view.main[0] as { name: string }).name).toBe('m00nreport: list projects');
  });

  it('leaves no row at all for the plan tools this panel supplies', () => {
    // They report into the pin above the composer, which is where the plan is
    // read. A row per call says the same thing again - and advance_plan is
    // cheap on purpose, so it is called at every step.
    const view = buildSessionView([
      assistant(
        null,
        { type: 'tool_use', id: 't1', name: 'mcp__companion__set_plan', input: { items: [] } },
        { type: 'tool_use', id: 't2', name: 'mcp__companion__advance_plan', input: {} }
      ),
    ]);
    expect(view.main).toEqual([]);
  });
});

describe('a plan that finished', () => {
  const items = [
    { title: 'One', status: 'completed' },
    { title: 'Two', status: 'completed' },
  ];

  it('lands in the transcript where it finished', () => {
    // The pin is for the plan in flight; dropping a finished one silently
    // loses what the work turned out to be.
    const view = buildSessionView([
      { type: 'user', parent_tool_use_id: null, message: { content: 'do it' } },
      { type: 'companion_plan', parent_tool_use_id: null, items },
      assistant(null, { type: 'text', text: 'Done.' }),
    ]);
    expect(view.main.map((item) => item.kind)).toEqual(['user', 'plan', 'text']);
    expect((view.main[1] as { items: unknown[] }).items).toEqual(items);
  });

  it('ignores one carrying no items', () => {
    expect(
      buildSessionView([{ type: 'companion_plan', parent_tool_use_id: null }]).main
    ).toEqual([]);
  });

  it('says nothing in the live strip - it is not activity', () => {
    const view = buildSessionView([
      { type: 'user', parent_tool_use_id: null, message: { content: 'do it' } },
      { type: 'companion_plan', parent_tool_use_id: null, items },
    ]);
    expect(describeActivity(view).lines).toEqual([]);
  });
});

describe('a question that was answered', () => {
  const items = [
    { question: 'Which database?', header: 'Storage', answer: 'Postgres' },
    { question: 'Migrations now?', header: 'Timing', answer: 'Later' },
  ];

  it('lands in the transcript where it was asked', () => {
    // The card is above the composer and is taken away the instant it is
    // answered, so without this the decision the rest of the session rests on
    // left no trace at all. Reported as the answers disappearing into nowhere.
    const view = buildSessionView([
      { type: 'user', parent_tool_use_id: null, message: { content: 'build it' } },
      { type: 'companion_questions', parent_tool_use_id: null, items, skipped: false },
      assistant(null, { type: 'text', text: 'Postgres it is.' }),
    ]);
    expect(view.main.map((item) => item.kind)).toEqual(['user', 'questions', 'text']);
    expect((view.main[1] as { items: unknown[] }).items).toEqual(items);
    expect((view.main[1] as { skipped: boolean }).skipped).toBe(false);
  });

  it('records a skip as a skip, not as an empty answer', () => {
    // Skipping is a real answer - the model is told to decide for itself and
    // say which way it went - so a transcript that showed nothing there would
    // be describing a question that was never asked.
    const view = buildSessionView([
      {
        type: 'companion_questions',
        parent_tool_use_id: null,
        items: [{ question: 'Which database?', answer: '' }],
        skipped: true,
      },
    ]);
    expect((view.main[0] as { skipped: boolean }).skipped).toBe(true);
  });

  it('keeps the name of the subagent that asked', () => {
    const view = buildSessionView([
      { type: 'companion_questions', parent_tool_use_id: null, items, agent: 'Explore' },
    ]);
    expect((view.main[0] as { agent?: string }).agent).toBe('Explore');
  });

  it('carries no agent when the main thread asked', () => {
    // Absent rather than empty: the row prints "Questions from <agent>" when
    // it has one, and an empty string would print a dangling "from".
    const view = buildSessionView([
      { type: 'companion_questions', parent_tool_use_id: null, items, agent: '' },
    ]);
    expect((view.main[0] as { agent?: string }).agent).toBeUndefined();
  });

  it('ignores one carrying no questions', () => {
    expect(
      buildSessionView([{ type: 'companion_questions', parent_tool_use_id: null }]).main
    ).toEqual([]);
  });

  it('says nothing in the live strip - the turn it stopped is over', () => {
    const view = buildSessionView([
      { type: 'user', parent_tool_use_id: null, message: { content: 'build it' } },
      { type: 'companion_questions', parent_tool_use_id: null, items, skipped: false },
    ]);
    expect(describeActivity(view).lines).toEqual([]);
  });
});

describe('what the live strip says it is doing', () => {
  const toolResult = (id: string) => ({
    type: 'user',
    parent_tool_use_id: null,
    message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] },
  });

  it('names the tool while one is running', () => {
    const view = buildSessionView([
      { type: 'user', parent_tool_use_id: null, message: { content: 'go' } },
      assistant(null, { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }),
    ]);
    expect(describeActivity(view).label).toBe('Running a command');
  });

  it('uses the readable name for an MCP tool', () => {
    const view = buildSessionView([
      { type: 'user', parent_tool_use_id: null, message: { content: 'go' } },
      assistant(null, {
        type: 'tool_use',
        id: 't1',
        name: 'mcp__m00nreport__list_projects',
        input: {},
      }),
    ]);
    expect(describeActivity(view).label).toBe('Using m00nreport');
  });

  it('waits for Claude once the tools have finished and nothing else is live', () => {
    const view = buildSessionView([
      { type: 'user', parent_tool_use_id: null, message: { content: 'go' } },
      assistant(null, { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }),
      toolResult('t1'),
    ]);
    expect(describeActivity(view).label).toBe('Waiting for Claude');
  });

  it('prefers the running tool over a live subagent', () => {
    // Order matters: a subagent can be running the whole time, and the strip
    // would then never mention what the main thread is actually doing.
    const view = buildSessionView([
      { type: 'user', parent_tool_use_id: null, message: { content: 'go' } },
      assistant(null, {
        type: 'tool_use',
        id: 'a1',
        name: 'Agent',
        input: { subagent_type: 'Explore' },
      }),
      assistant(null, { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }),
    ]);
    expect(describeActivity(view).label).toBe('Running a command');
  });

  it('prefers a subagent the turn waits for over a finished thought', () => {
    const view = buildSessionView([
      { type: 'user', parent_tool_use_id: null, message: { content: 'go' } },
      assistant(null, {
        type: 'tool_use',
        id: 'a1',
        name: 'Agent',
        input: { subagent_type: 'Explore' },
      }),
      { type: 'system', subtype: 'task_started', task_type: 'local_agent', task_id: 'k-a1', tool_use_id: 'a1', is_backgrounded: false, parent_tool_use_id: null },
      assistant(null, { type: 'thinking', thinking: 'weighing it up' }),
    ]);
    expect(describeActivity(view).label).toBe('Waiting for a subagent');
  });
});

describe('a replayed session', () => {
  const history = [
    { type: 'user', parent_tool_use_id: null, message: { content: 'audit the clients' } },
    assistant(null, {
      type: 'tool_use',
      id: 'a1',
      name: 'Agent',
      input: { subagent_type: 'Explore', description: 'map the packages' },
    }),
    assistant(null, { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'npm test' } }),
  ];

  it('leaves nothing running once the history ends', () => {
    // A transcript read off disk ends wherever it ended, and the messages that
    // would have settled its last calls are simply not in it - so a subagent
    // that finished yesterday came back marked running, with a Stop button
    // offering to stop it.
    const live = buildSessionView(history);
    expect(live.agents[0].status).toBe('running');

    const replayed = buildSessionView([...history, { type: 'companion_history_end' }]);
    expect(replayed.agents[0].status).toBe('done');
    const tools = replayed.main.filter((item) => item.kind === 'tool');
    expect(tools.every((tool) => tool.kind === 'tool' && tool.status === 'done')).toBe(true);
  });

  it('settles a workflow too, which nothing else ever could', () => {
    // A workflow reports itself only through `task_progress`, and that frame
    // is never written to a transcript - so unlike a subagent, a reopened run
    // has no message that could settle it even in principle.
    const dispatched = [
      { type: 'user', parent_tool_use_id: null, message: { content: 'go' } },
      assistant(null, {
        type: 'tool_use',
        id: 'wf1',
        name: 'Workflow',
        input: { description: 'review the branch' },
      }),
    ];
    expect(buildSessionView(dispatched).workflowsById['wf1'].status).toBe('running');

    const replayed = buildSessionView([...dispatched, { type: 'companion_history_end' }]);
    expect(replayed.workflowsById['wf1'].status).toBe('done');
  });

  it('does not rewrite what already finished or failed', () => {
    const view = buildSessionView([
      { type: 'user', parent_tool_use_id: null, message: { content: 'go' } },
      assistant(null, { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'x' } }),
      {
        type: 'user',
        parent_tool_use_id: null,
        message: { content: [{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: 'no' }] },
      },
      { type: 'companion_history_end' },
    ]);
    expect((view.main.find((item) => item.kind === 'tool') as { status: string }).status).toBe(
      'error'
    );
  });

  it('is harmless on a session that has nothing open', () => {
    const view = buildSessionView([
      { type: 'user', parent_tool_use_id: null, message: { content: 'hi' } },
      { type: 'companion_history_end' },
    ]);
    expect(view.main.map((item) => item.kind)).toEqual(['user']);
  });

  it('says nothing itself - it is a marker, not a message', () => {
    const view = buildSessionView([{ type: 'companion_history_end' }]);
    expect(view.main).toEqual([]);
  });
});

describe('a file change, read out of the call that made it', () => {
  it('takes both sides from an Edit', () => {
    expect(
      fileChangeFrom('Edit', {
        file_path: 'src/a.ts',
        old_string: 'one',
        new_string: 'two',
      })
    ).toEqual({ path: 'src/a.ts', edits: [{ before: 'one', after: 'two' }], whole: false });
  });

  it('takes every edit from a MultiEdit', () => {
    expect(
      fileChangeFrom('MultiEdit', {
        file_path: 'src/a.ts',
        edits: [
          { old_string: 'a', new_string: 'A' },
          { old_string: 'b', new_string: 'B' },
        ],
      })
    ).toEqual({
      path: 'src/a.ts',
      edits: [
        { before: 'a', after: 'A' },
        { before: 'b', after: 'B' },
      ],
      whole: false,
    });
  });

  it('marks a Write as whole, because it never says what it replaced', () => {
    // Reporting zero removals here would claim the file had been empty.
    expect(fileChangeFrom('Write', { file_path: 'a.txt', content: 'hello' })).toEqual({
      path: 'a.txt',
      edits: [{ before: '', after: 'hello' }],
      whole: true,
    });
  });

  it('reads a notebook edit under its own field name', () => {
    expect(
      fileChangeFrom('NotebookEdit', { notebook_path: 'a.ipynb', new_source: 'print(1)' })
    ).toMatchObject({ path: 'a.ipynb', whole: true });
  });

  it('says nothing about a tool that changes no file', () => {
    expect(fileChangeFrom('Bash', { command: 'ls' })).toBeUndefined();
    expect(fileChangeFrom('Read', { file_path: 'a.ts' })).toBeUndefined();
  });

  it('says nothing about a call with no path', () => {
    // Malformed input must fall back to a plain tool row, not a row about a
    // file with no name.
    expect(fileChangeFrom('Edit', { old_string: 'a', new_string: 'b' })).toBeUndefined();
    expect(fileChangeFrom('MultiEdit', { file_path: 'a.ts', edits: [] })).toBeUndefined();
    expect(fileChangeFrom('Edit', null)).toBeUndefined();
  });
});

describe('a changed file in the transcript', () => {
  const editCall = assistant(null, {
    type: 'tool_use',
    id: 't1',
    name: 'Edit',
    input: {
      file_path: 'src/a.ts',
      old_string: 'one\ntwo',
      new_string: 'one\nTWO\nthree',
    },
  });

  it('is its own row, not a tool call', () => {
    const view = buildSessionView([editCall]);
    expect(view.main).toHaveLength(1);
    expect(view.main[0]).toMatchObject({
      kind: 'edit',
      name: 'Edit',
      path: 'src/a.ts',
      added: 2,
      removed: 1,
      whole: false,
      status: 'running',
    });
  });

  it('settles when its result arrives', () => {
    const view = buildSessionView([
      editCall,
      {
        type: 'user',
        parent_tool_use_id: null,
        message: { content: [{ type: 'tool_result', tool_use_id: 't1', is_error: true }] },
      },
    ]);
    expect(view.main[0]).toMatchObject({ kind: 'edit', status: 'error' });
  });

  it('is not left running by a transcript read off disk', () => {
    // A stored session ends wherever it ended, and the result that would have
    // settled this call is simply not in it.
    const view = buildSessionView([editCall, { type: 'companion_history_end' }]);
    expect(view.main[0]).toMatchObject({ kind: 'edit', status: 'done' });
  });

  it('breaks a run of tool calls rather than folding into it', () => {
    // Two greps and an edit is not "three tool calls" - the edit is the part
    // worth seeing, and a fold would hide it behind a count.
    const view = buildSessionView([
      assistant(
        null,
        { type: 'tool_use', id: 'g1', name: 'Grep', input: { pattern: 'x' } },
        { type: 'tool_use', id: 't1', name: 'Edit', input: { file_path: 'a.ts', old_string: 'a', new_string: 'b' } },
        { type: 'tool_use', id: 'g2', name: 'Grep', input: { pattern: 'y' } }
      ),
    ]);
    expect(groupForDisplay(view.main).map((node) => node.kind)).toEqual(['tool', 'edit', 'tool']);
  });

  it('is what the live strip says is running', () => {
    const view = buildSessionView([
      { type: 'user', parent_tool_use_id: null, message: { content: 'go' } },
      editCall,
    ]);
    const activity = describeActivity(view);
    expect(activity.label).toBe('Editing a file');
    // A file change is a tool call like any other, so it belongs in the count.
    expect(activity.toolCount).toBe(1);
    expect(activity.lines).toEqual(['Edit src/a.ts']);
  });
});

describe('what a web search found', () => {
  const searchSidecar = {
    query: 'claude agent sdk changelog',
    results: [
      {
        content: [
          { title: 'Agent SDK overview', url: 'https://code.claude.com/docs/en/agent-sdk/overview' },
          { title: 'Releases', url: 'https://github.com/anthropics/claude-agent-sdk-typescript/releases' },
        ],
      },
      'commentary the model wrote, which is not a source',
    ],
    durationSeconds: 7.4,
    searchCount: 1,
  };

  const searched = (sidecar: unknown): RawMessage[] => [
    {
      type: 'assistant',
      parent_tool_use_id: null,
      message: {
        content: [
          { type: 'tool_use', id: 'w1', name: 'WebSearch', input: { query: 'claude agent sdk changelog' } },
        ],
      },
    },
    {
      type: 'user',
      parent_tool_use_id: null,
      tool_use_result: sidecar,
      message: { content: [{ type: 'tool_result', tool_use_id: 'w1', content: 'a long flat string' }] },
    },
  ];

  it('lands the sources on the row that asked for them', () => {
    const view = buildSessionView(searched(searchSidecar));
    expect(view.main[0]).toMatchObject({
      kind: 'tool',
      name: 'WebSearch',
      summary: 'claude agent sdk changelog',
      status: 'done',
      web: { mode: 'search', sources: [{ domain: 'code.claude.com' }, { domain: 'github.com' }] },
    });
  });

  it('finds them just as well after the message has been trimmed', () => {
    const view = buildSessionView(searched(searchSidecar).map(trimForMemory));
    expect(view.main[0]).toMatchObject({
      web: { mode: 'search', query: 'claude agent sdk changelog' },
    });
  });

  // The row is drawn when the tool is invoked and has nothing to show yet -
  // the sources arrive one message later, with the result that settles it.
  it('carries nothing while the search is still running', () => {
    const view = buildSessionView(searched(searchSidecar).slice(0, 1));
    expect(view.main[0]).toMatchObject({ kind: 'tool', status: 'running' });
    expect((view.main[0] as { web?: unknown }).web).toBeUndefined();
  });

  it('leaves an ordinary tool call alone', () => {
    const view = buildSessionView([
      {
        type: 'assistant',
        parent_tool_use_id: null,
        message: { content: [{ type: 'tool_use', id: 'r1', name: 'Grep', input: { pattern: 'x' } }] },
      },
      {
        type: 'user',
        parent_tool_use_id: null,
        tool_use_result: { mode: 'content', numFiles: 3, filenames: ['a.ts'] },
        message: { content: [{ type: 'tool_result', tool_use_id: 'r1', content: 'a.ts:1:x' }] },
      },
    ]);
    expect(view.main[0]).toMatchObject({ kind: 'tool', status: 'done' });
    expect((view.main[0] as { web?: unknown }).web).toBeUndefined();
  });

  it('stands on its own row instead of folding into the tool group', () => {
    const items = buildSessionView([
      {
        type: 'assistant',
        parent_tool_use_id: null,
        message: {
          content: [
            { type: 'tool_use', id: 'a', name: 'Grep', input: { pattern: 'x' } },
            { type: 'tool_use', id: 'w1', name: 'WebSearch', input: { query: 'claude agent sdk changelog' } },
            { type: 'tool_use', id: 'b', name: 'Grep', input: { pattern: 'y' } },
          ],
        },
      },
      {
        type: 'user',
        parent_tool_use_id: null,
        tool_use_result: searchSidecar,
        message: { content: [{ type: 'tool_result', tool_use_id: 'w1', content: 'flat' }] },
      },
    ]).main;
    // Three consecutive tool calls would be one fold; the middle one having
    // found something splits them into a row of its own.
    expect(groupForDisplay(items).map((node) => node.kind)).toEqual(['tool', 'tool', 'tool']);
    expect(groupForDisplay(items)[1]).toMatchObject({ name: 'WebSearch' });
  });

  it('still folds two searches that found nothing to show', () => {
    const items = buildSessionView([
      {
        type: 'assistant',
        parent_tool_use_id: null,
        message: {
          content: [
            { type: 'tool_use', id: 'a', name: 'Grep', input: { pattern: 'x' } },
            { type: 'tool_use', id: 'b', name: 'Grep', input: { pattern: 'y' } },
          ],
        },
      },
    ]).main;
    expect(groupForDisplay(items).map((node) => node.kind)).toEqual(['toolGroup']);
  });
});

describe('the second body trimForMemory used to keep', () => {
  // Measured by scripts/probe-websearch.mjs on 2026-08-25: one Read of a
  // 625-line file emptied 27,057 characters out of the block and left 24,208
  // of the same file in the sidecar beside it.
  const readResult = (): RawMessage => ({
    type: 'user',
    parent_tool_use_id: null,
    tool_use_result: { type: 'text', file: { filePath: 'a.ts', content: 'x'.repeat(24_208) } },
    message: {
      content: [{ type: 'tool_result', tool_use_id: 't1', content: 'x'.repeat(27_057) }],
    },
  });

  it('throws the sidecar away with the body it duplicates', () => {
    const trimmed = trimForMemory(readResult());
    expect(trimmed.tool_use_result).toBeUndefined();
    expect('tool_use_result' in trimmed).toBe(false);
    expect(JSON.stringify(trimmed).length).toBeLessThan(500);
  });

  it('adds no key of its own to a tool result that is not a web call', () => {
    expect(JSON.stringify(trimForMemory(readResult()))).not.toContain('companion_web');
  });

  it('does not touch the original message', () => {
    const original = readResult();
    trimForMemory(original);
    expect(original.tool_use_result).toBeDefined();
  });
});

/**
 * A forked skill, which is the one kind of work that arrives nested under a
 * call the panel does not open a box for.
 *
 * Every frame shape here was measured rather than invented -
 * `scripts/probe-skill-fork.mjs` (2026-08-29), against CLI 2.1.251. A skill
 * declaring `context: fork` in its frontmatter runs in an agent of its own,
 * and when the MODEL invokes it the fork's whole inner conversation crosses
 * the stream as ordinary assistant/user frames stamped with
 * `parent_tool_use_id`. They used to be filed into a bucket nothing attached
 * and dropped without trace.
 */
describe('a forked skill', () => {
  const skillCall = (id: string, skill: string): RawMessage =>
    assistant(null, { type: 'tool_use', id, name: 'Skill', input: { skill } });

  const skillResult = (id: string, text: string): RawMessage => ({
    type: 'user',
    parent_tool_use_id: null,
    message: { content: [{ type: 'tool_result', tool_use_id: id, content: text }] },
  });

  it('leaves an INLINE skill as a plain tool row, with no empty box', () => {
    // The common case, and the reason the box cannot be opened at the call:
    // an inline skill loads its instructions into the thread that asked and
    // does the work there, so nothing is ever nested under it. Opening a box
    // on the `tool_use` would give every one of these a box reading "No
    // output yet."
    const view = buildSessionView([
      skillCall('sk1', 'brainstorming'),
      skillResult('sk1', 'Skill "brainstorming" loaded'),
      assistant(null, { type: 'text', text: 'now, about that' }),
    ]);
    expect(view.agents).toEqual([]);
    expect(view.main.map((item) => item.kind)).toEqual(['tool', 'text']);
    expect(view.main[0]).toMatchObject({ kind: 'tool', id: 'sk1', status: 'done' });
  });

  it('opens a box when work arrives nested under the call', () => {
    const view = buildSessionView([
      skillCall('sk1', 'code-review'),
      assistant('sk1', { type: 'text', text: 'reading the diff' }),
      assistant('sk1', {
        type: 'tool_use',
        id: 'b1',
        name: 'Bash',
        input: { command: 'git diff' },
      }),
      {
        type: 'user',
        parent_tool_use_id: 'sk1',
        message: { content: [{ type: 'tool_result', tool_use_id: 'b1', content: 'ok' }] },
      },
    ]);
    expect(view.agents).toHaveLength(1);
    expect(view.agents[0]).toMatchObject({
      id: 'sk1',
      label: '/code-review',
      subagentType: 'forked skill',
      skill: 'code-review',
      status: 'running',
    });
    // The fork's own work is inside the box, and the transcript keeps one row.
    expect(view.agents[0].items.map((item) => item.kind)).toEqual(['text', 'tool']);
    expect(view.agents[0].items[1]).toMatchObject({ id: 'b1', status: 'done' });
    expect(view.main).toEqual([{ kind: 'agent', id: 'sk1' }]);
  });

  it('puts the box where the call was, not at the end of the turn', () => {
    const view = buildSessionView([
      assistant(null, { type: 'text', text: 'before' }),
      skillCall('sk1', 'code-review'),
      assistant('sk1', { type: 'text', text: 'inside' }),
      assistant(null, { type: 'text', text: 'after' }),
    ]);
    expect(view.main).toEqual([
      { kind: 'text', id: 'i0', text: 'before' },
      { kind: 'agent', id: 'sk1' },
      { kind: 'text', id: 'i3', text: 'after' },
    ]);
  });

  it('settles the box on the main-thread tool_result, like any other call', () => {
    const view = buildSessionView([
      skillCall('sk1', 'code-review'),
      assistant('sk1', { type: 'text', text: 'working' }),
      skillResult('sk1', 'Skill "code-review" completed (forked execution). Result: ...'),
    ]);
    expect(view.agents[0].status).toBe('done');
  });

  it('carries the settled status when the promotion happens on a replay', () => {
    // A reopened tab folds the whole conversation at once, so the result can
    // be seen BEFORE the nested frame that opens the box. The box must not
    // come back spinning.
    const view = buildSessionView([
      skillCall('sk1', 'code-review'),
      skillResult('sk1', 'done'),
      assistant('sk1', { type: 'text', text: 'what it did' }),
    ]);
    expect(view.agents[0].status).toBe('done');
    expect(view.agents[0].items.map((item) => item.kind)).toEqual(['text']);
  });

  it('does not promote a call that is not a skill', () => {
    // Nothing else is known to nest under a plain tool call, and if something
    // starts to, it must not silently become a "forked skill".
    const view = buildSessionView([
      assistant(null, { type: 'tool_use', id: 'b1', name: 'Bash', input: { command: 'ls' } }),
      assistant('b1', { type: 'text', text: 'somehow nested' }),
    ]);
    expect(view.agents).toEqual([]);
    expect(view.main).toEqual([
      { kind: 'tool', id: 'b1', name: 'Bash', summary: 'ls', detail: 'ls', status: 'running' },
    ]);
  });
});

describe('a send the CLI folded into a running turn, replayed', () => {
  it('is drawn but not numbered, so the picker and the bubbles agree', () => {
    const view = buildSessionView([
      { type: 'user', parent_tool_use_id: null, uuid: 'u1', message: { role: 'user', content: 'first' } },
      {
        type: 'user',
        parent_tool_use_id: null,
        uuid: 'q1',
        isQueuedCommand: true,
        message: { role: 'user', content: 'actually revert it' },
      },
      { type: 'user', parent_tool_use_id: null, uuid: 'u2', message: { role: 'user', content: 'second' } },
    ]);
    const users = view.main.filter((item) => item.kind === 'user') as { text: string; turn?: number }[];
    expect(users.map((item) => item.text)).toEqual(['first', 'actually revert it', 'second']);
    expect(users.map((item) => item.turn)).toEqual([0, undefined, 1]);
  });
});

describe('a file put in the chat with show_file', () => {
  const show = (id: string, input: Record<string, unknown>) => ({
    type: 'tool_use',
    id,
    name: SHOW_FILE_TOOL_PERMISSION,
    input,
  });

  it('becomes a card of its own rather than a row in a tool group', () => {
    const view = buildSessionView([
      assistant(null, { type: 'tool_use', id: 'r1', name: 'Read', input: { file_path: 'a.ts' } }),
      assistant(null, show('s1', { path: '/tmp/shot.png', caption: 'The login page' })),
      assistant(null, { type: 'tool_use', id: 'r2', name: 'Read', input: { file_path: 'b.ts' } }),
    ]);
    expect(view.main[1]).toEqual({
      kind: 'preview',
      id: 's1',
      path: '/tmp/shot.png',
      caption: 'The login page',
      status: 'running',
    });
    // It breaks the run of tool calls instead of being folded into it: a
    // picture behind "3 tool calls" is a picture nobody sees.
    expect(groupForDisplay(view.main).map((node) => node.kind)).toEqual(['tool', 'preview', 'tool']);
  });

  it('carries no caption when none was given, and none for an empty one', () => {
    const view = buildSessionView([
      assistant(null, show('s1', { path: 'notes.md' })),
      assistant(null, show('s2', { path: 'run.webm', caption: '  ' })),
    ]);
    expect(view.main.map((item) => 'caption' in item)).toEqual([false, false]);
  });

  it('is settled by its result, so a refused call can say so', () => {
    const view = buildSessionView([
      assistant(null, show('s1', { path: '/tmp/shot.png' })),
      {
        type: 'user',
        parent_tool_use_id: null,
        message: { content: [{ type: 'tool_result', tool_use_id: 's1', is_error: true }] },
      },
    ]);
    expect(view.main[0]).toMatchObject({ kind: 'preview', status: 'error' });
  });

  it('lands in the box of the subagent that called it', () => {
    const view = buildSessionView([
      assistant(null, { type: 'tool_use', id: 'agent1', name: 'Agent', input: { subagent_type: 'x' } }),
      assistant('agent1', show('s1', { path: '/tmp/shot.png' })),
    ]);
    expect(view.main).toEqual([{ kind: 'agent', id: 'agent1' }]);
    expect(view.agents[0].items.map((item) => item.kind)).toEqual(['preview']);
  });

  it('draws nothing for a call with no path', () => {
    const view = buildSessionView([assistant(null, show('s1', {}))]);
    expect(view.main).toEqual([]);
  });
});

describe('several files shown in one message', () => {
  /**
   * The CLI delivers parallel calls from one assistant message as one frame
   * per call, all under the same message id, in the order they were written -
   * measured 2026-10-14 by `scripts/probe-mcp-is-error.mjs`. The tool's
   * description promises the cards follow that order, so both shapes are
   * held to it here: one frame per call, and all calls in one frame.
   */
  const show = (id: string) => ({
    type: 'tool_use',
    id,
    name: SHOW_FILE_TOOL_PERMISSION,
    input: { path: `/tmp/${id}.png` },
  });

  it('draws them in the order they were called, one frame per call', () => {
    const view = buildSessionView([assistant(null, show('a')), assistant(null, show('b')), assistant(null, show('c'))]);
    expect(view.main.map((item) => item.id)).toEqual(['a', 'b', 'c']);
  });

  it('and with every call in one frame', () => {
    const view = buildSessionView([assistant(null, show('a'), show('b'), show('c'))]);
    expect(view.main.map((item) => item.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('a file card in a reopened session', () => {
  it('is settled by history end when the transcript holds its call and no result', () => {
    // A window reloaded, or a CLI killed, between the call and its answer. Left
    // running, the card would never ask for its file - it reads only once the
    // call has answered.
    const view = buildSessionView([
      assistant(null, {
        type: 'tool_use',
        id: 's1',
        name: SHOW_FILE_TOOL_PERMISSION,
        input: { path: '/tmp/shot.png' },
      }),
      { type: 'companion_history_end' },
    ]);
    expect(view.main[0]).toMatchObject({ kind: 'preview', status: 'done' });
  });
});
