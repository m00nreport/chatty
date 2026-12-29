import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, readFile, rm, utimes, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  WORKFLOW_SNAPSHOT_MAX_AGE_MS,
  pruneWorkflowSnapshots,
  readWorkflowSnapshots,
  toolUseIdsIn,
  workflowHistoryFrames,
  workflowsDir,
  writeWorkflowSnapshots,
} from '../src/workflowStore';
import { buildSessionView } from '../webview-ui/src/session/reducer';
import type { RawMessage } from '../webview-ui/src/session/types';

/**
 * A workflow coming back from a reload without its agents, reported with a
 * screenshot on 2026-08-27: a run that finished with eight agents drew
 * `workflow - done` over `No agents yet.`
 *
 * The cause is not the fold. **Nothing a run reports is written to the
 * transcript** - it all arrives as `task_progress`, and across every session
 * on this machine the only stored system subtypes are `stop_hook_summary`,
 * `api_error`, `compact_boundary`, `turn_duration` and `local_command`. So the
 * replay rebuilds the node from its `tool_use` alone and the phases, rows,
 * models, tokens, durations and results have nowhere to come from.
 *
 * One snapshot per workflow `tool_use` id is the whole fix: a
 * `workflow_progress` payload repeats every phase and agent seen so far rather
 * than a diff, so the last one already holds the finished run.
 */
const PROGRESS = [
  { type: 'workflow_phase', index: 0, title: 'Review' },
  { type: 'workflow_phase', index: 1, title: 'Verify' },
  {
    type: 'workflow_agent',
    agentId: 'a1',
    label: 'review:bugs',
    phaseIndex: 0,
    model: 'claude-sonnet-5',
    state: 'done',
    tokens: 18400,
    durationMs: 14000,
  },
  {
    type: 'workflow_agent',
    agentId: 'a2',
    label: 'verify:src/api.ts',
    phaseIndex: 1,
    model: 'claude-sonnet-5',
    state: 'done',
    tokens: 4200,
    durationMs: 5000,
  },
];

describe('a workflow snapshot on disk', () => {
  let dir = '';

  beforeEach(async () => {
    dir = workflowsDir(await mkdtemp(path.join(tmpdir(), 'companion-wf-')));
  });

  afterEach(async () => {
    await rm(path.dirname(dir), { recursive: true, force: true });
  });

  it('round-trips what a run said about itself', async () => {
    await writeWorkflowSnapshots(dir, 'session-1', { tool1: PROGRESS });
    expect(await readWorkflowSnapshots(dir, 'session-1')).toEqual({ tool1: PROGRESS });
  });

  it('answers nothing for a session that never ran one', async () => {
    // The common case, not an error: most sessions have no file at all.
    expect(await readWorkflowSnapshots(dir, 'never-seen')).toEqual({});
    expect(await readWorkflowSnapshots(dir, '')).toEqual({});
  });

  it('writes nothing rather than an empty file', async () => {
    await writeWorkflowSnapshots(dir, 'session-2', {});
    expect(await readWorkflowSnapshots(dir, 'session-2')).toEqual({});
  });

  it('survives a corrupt or half-written file', async () => {
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, 'session-3.json'), '{"tool1": [{"type":', 'utf8');
    expect(await readWorkflowSnapshots(dir, 'session-3')).toEqual({});
  });

  it('drops an entry whose value is not a list of entries', async () => {
    await mkdir(dir, { recursive: true });
    await writeFile(
      path.join(dir, 'session-4.json'),
      JSON.stringify({ good: PROGRESS, bad: 'not entries' }),
      'utf8'
    );
    expect(Object.keys(await readWorkflowSnapshots(dir, 'session-4'))).toEqual(['good']);
  });

  it('keeps a session id with a separator in it inside the directory', async () => {
    // The id comes off the wire. A separator in one would put the write
    // somewhere else entirely - the same reasoning as safeAttachmentName.
    await writeWorkflowSnapshots(dir, '../escaped', { tool1: PROGRESS });
    const escaped = path.join(path.dirname(dir), 'escaped.json');
    await expect(readFile(escaped, 'utf8')).rejects.toThrow();
    expect(await readWorkflowSnapshots(dir, '../escaped')).toEqual({ tool1: PROGRESS });
  });

  it('ages a session out after a week and keeps a fresh one', async () => {
    await writeWorkflowSnapshots(dir, 'old', { tool1: PROGRESS });
    await writeWorkflowSnapshots(dir, 'new', { tool1: PROGRESS });
    const stale = new Date(Date.now() - WORKFLOW_SNAPSHOT_MAX_AGE_MS - 60_000);
    await utimes(path.join(dir, 'old.json'), stale, stale);

    await pruneWorkflowSnapshots(dir, Date.now());
    expect(await readWorkflowSnapshots(dir, 'old')).toEqual({});
    expect(await readWorkflowSnapshots(dir, 'new')).toEqual({ tool1: PROGRESS });
  });
});

describe('splicing a snapshot back into a replayed transcript', () => {
  const dispatch = (toolUseId: string): RawMessage => ({
    type: 'assistant',
    parent_tool_use_id: null,
    message: {
      content: [
        { type: 'tool_use', id: toolUseId, name: 'Workflow', input: { script: 'export const meta = {}' } },
      ],
    },
  });

  it('finds the tool_use ids a transcript mentions', () => {
    expect([...toolUseIdsIn([dispatch('tool1'), { type: 'user', message: { content: 'hi' } }])]).toEqual([
      'tool1',
    ]);
  });

  it('drops a snapshot whose dispatch is not in this transcript', () => {
    // A stale id has no node to attach to. The fold would ignore it silently;
    // saying so here is what keeps that from looking like a bug later.
    expect(workflowHistoryFrames({ gone: PROGRESS }, new Set(['tool1']))).toEqual([]);
    expect(workflowHistoryFrames({ tool1: [] }, new Set(['tool1']))).toEqual([]);
  });

  it('is shaped as the CLI own task_progress, so the fold needs no new arm', () => {
    expect(workflowHistoryFrames({ tool1: PROGRESS }, new Set(['tool1']))).toEqual([
      {
        type: 'system',
        subtype: 'task_progress',
        tool_use_id: 'tool1',
        workflow_progress: PROGRESS,
      },
    ]);
  });

  it('draws the agents the reopened panel used to be missing', () => {
    // The reported screenshot, end to end. Without the spliced frame this is
    // a workflow node with an empty `agents` array - which is what
    // `No agents yet.` is drawn from.
    const withoutIt = buildSessionView([
      dispatch('tool1'),
      { type: 'companion_history_end' } as RawMessage,
    ]);
    expect(Object.values(withoutIt.workflowsById)[0]?.agents ?? []).toEqual([]);

    const frames = workflowHistoryFrames({ tool1: PROGRESS }, new Set(['tool1']));
    const view = buildSessionView([
      dispatch('tool1'),
      ...(frames as RawMessage[]),
      { type: 'companion_history_end' } as RawMessage,
    ]);
    const workflow = Object.values(view.workflowsById)[0];
    expect(workflow?.phases.map((phase) => phase.title)).toEqual(['Review', 'Verify']);
    expect(workflow?.agents.map((agent) => agent.label)).toEqual([
      'review:bugs',
      'verify:src/api.ts',
    ]);
    expect(workflow?.agents[0]?.tokens).toBe(18400);
    // `companion_history_end` still settles it: nothing from history is
    // running, and a reopened run used to come back with a Stop button.
    expect(workflow?.status).toBe('done');
  });
});
