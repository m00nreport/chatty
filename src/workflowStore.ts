/**
 * Keeping a Workflow run's own account of itself, so a reopened tab can draw
 * it.
 *
 * Reported with a screenshot on 2026-08-27: reopen the window, and a run that
 * finished with eight agents draws `workflow - done` over `No agents yet.`
 * The fold is not at fault - **nothing a run reports is ever written to the
 * transcript.** It all arrives as `task_progress`, and across every session on
 * this machine the only system subtypes stored are `stop_hook_summary`,
 * `api_error`, `compact_boundary`, `turn_duration` and `local_command`. So the
 * replay rebuilds the workflow node from its `tool_use` alone and the phases,
 * the rows, their models, tokens, durations and results have nowhere to come
 * back from.
 *
 * **The agents' own words ARE on disk and are still not enough**, which is why
 * this file exists rather than a reader. Each run writes
 * `<session>/subagents/workflows/wf_<runId>/agent-<id>.jsonl`, one full
 * transcript per agent with timestamps, `message.model` and `message.usage`,
 * beside a `journal.jsonl` of `{type, key, agentId, result}`. What is absent
 * there is everything the UI groups BY - no label, no phase, no state, no
 * totals - and each `.meta.json` is only
 * `{"agentType":"workflow-subagent","spawnDepth":1}`. Reading the disk back
 * would restore the rows and their costs and still not their names or their
 * grouping.
 *
 * **One snapshot per workflow `tool_use` id is the whole of it.** A
 * `workflow_progress` payload repeats every phase and agent seen so far rather
 * than a diff (`webview-ui/src/session/reducer/workflowProgress.ts` says so and
 * `scripts/probe-workflow-nesting.mjs` measured it), so the LAST one already
 * holds the finished run - with each agent's running totals merged in by the
 * panel as it goes (`workflowCounts.ts`). Kept beside the session under storage this extension
 * owns, spliced into the replay, and the existing fold draws the rows with
 * nothing new in the reducer.
 *
 * Nothing here imports `vscode`, so all of it is testable directly - the same
 * rule `attachmentStore.ts` follows, which is also where the
 * `globalStorageUri` precedent comes from.
 */
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { logError } from './log';

/**
 * How long a session's snapshots survive.
 *
 * The same 7 days an attachment gets, and pruned the same way - at activation,
 * not per session. A session nobody has opened in a week is one whose workflow
 * rows nobody is going to miss, and the alternative is a directory that only
 * ever grows.
 */
export const WORKFLOW_SNAPSHOT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** Every workflow in one session, keyed by the `tool_use` id that started it. */
export type WorkflowSnapshots = Record<string, unknown[]>;

/** Where this extension's snapshots live, under storage it owns. */
export function workflowsDir(globalStoragePath: string): string {
  return path.join(globalStoragePath, 'workflows');
}

/**
 * A session id, made safe to use as a filename.
 *
 * They are uuids in practice, so this changes nothing today. It is here
 * because the id comes off the wire and a separator in one would put the
 * write outside the directory - the same reasoning as
 * `safeAttachmentName`, and the same cost of being wrong.
 */
function snapshotFile(dir: string, sessionId: string): string {
  return path.join(dir, `${sessionId.replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 120)}.json`);
}

/** What a session recorded last time, or nothing at all. */
export async function readWorkflowSnapshots(
  dir: string,
  sessionId: string
): Promise<WorkflowSnapshots> {
  if (!sessionId) {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(await readFile(snapshotFile(dir, sessionId), 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    // Filtered rather than trusted: this file is ours, but a half-written or
    // hand-edited one must not put a non-array where the fold expects entries.
    const out: WorkflowSnapshots = {};
    for (const [toolUseId, entries] of Object.entries(parsed as Record<string, unknown>)) {
      if (toolUseId && Array.isArray(entries)) {
        out[toolUseId] = entries;
      }
    }
    return out;
  } catch {
    // A session that never ran a workflow has no file, which is the common
    // case rather than an error.
    return {};
  }
}

/**
 * Write what this session's workflows look like now.
 *
 * The whole record every time rather than an append: each snapshot already
 * supersedes the last, so there is nothing to accumulate and a rewrite cannot
 * drift from what is in memory. Swallows its own failure - a reopened session
 * without its workflow rows is exactly what happened before, so failing back
 * to that costs nothing and must not break the turn that is running.
 */
export async function writeWorkflowSnapshots(
  dir: string,
  sessionId: string,
  snapshots: WorkflowSnapshots
): Promise<void> {
  if (!sessionId || Object.keys(snapshots).length === 0) {
    return;
  }
  try {
    await mkdir(dir, { recursive: true });
    await writeFile(snapshotFile(dir, sessionId), JSON.stringify(snapshots), 'utf8');
  } catch (error) {
    logError('could not save the workflow snapshot', error);
  }
}

/**
 * The frames to splice into a replayed transcript, one per workflow.
 *
 * Shaped exactly as the CLI's own `task_progress` because that is what the
 * fold reads (`webview-ui/src/session/reducer/fold/task.ts`): keyed by
 * `tool_use_id`, carrying `workflow_progress`. Nothing new in the reducer, and
 * a run replayed this way goes through the same code a live one does.
 *
 * Only for ids the transcript actually mentions. A snapshot whose `tool_use`
 * is not in these messages has no node to attach to - the fold would drop it
 * silently, and filtering here says so rather than relying on that.
 */
export function workflowHistoryFrames(
  snapshots: WorkflowSnapshots,
  mentionedToolUseIds: ReadonlySet<string>
): unknown[] {
  return Object.entries(snapshots)
    .filter(([toolUseId, entries]) => mentionedToolUseIds.has(toolUseId) && entries.length > 0)
    .map(([toolUseId, entries]) => ({
      type: 'system',
      subtype: 'task_progress',
      tool_use_id: toolUseId,
      workflow_progress: entries,
    }));
}

/** Every `tool_use` id a stored transcript mentions, so a stale snapshot is dropped. */
export function toolUseIdsIn(messages: readonly unknown[]): Set<string> {
  const ids = new Set<string>();
  for (const message of messages) {
    const content = (message as { message?: { content?: unknown } })?.message?.content;
    if (!Array.isArray(content)) {
      continue;
    }
    for (const block of content as { type?: unknown; id?: unknown }[]) {
      if (block?.type === 'tool_use' && typeof block.id === 'string' && block.id) {
        ids.add(block.id);
      }
    }
  }
  return ids;
}

/** Drop snapshots for sessions nobody has opened in a week. Run at activation. */
export async function pruneWorkflowSnapshots(dir: string, now: number): Promise<void> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return;
  }
  for (const name of names) {
    const file = path.join(dir, name);
    try {
      const info = await stat(file);
      if (now - info.mtimeMs > WORKFLOW_SNAPSHOT_MAX_AGE_MS) {
        await rm(file, { force: true });
      }
    } catch (error) {
      logError('could not prune a workflow snapshot', error);
    }
  }
}
