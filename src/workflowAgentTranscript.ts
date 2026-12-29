/**
 * One workflow agent's own work, read off disk, so its row can open the way a
 * subagent's box does.
 *
 * Nothing a Workflow agent does reaches the stream: measured with
 * `scripts/probe-workflow-cadence.mjs`, zero frames carry its messages, with
 * every option that forwards a subagent's text switched on. What the stream
 * has is the run's own snapshots - labels, figures, state - and that is all
 * the workflow box ever drew. The work itself is in a file the runtime writes
 * as it goes, `<session>/subagents/workflows/wf_<runId>/agent-<agentId>.jsonl`,
 * appended line by line about 17ms ahead of the frame that reports it.
 *
 * Read raw, not through the SDK's `getSubagentMessages`. That one finds these
 * files by bare agent id too, but it rebuilds the parentUuid chain and drops a
 * tool result that sits on a sibling branch - 11 of 290 across one session -
 * and a dropped result is a tool row spinning in a finished agent.
 *
 * Nothing here imports `vscode`, so all of it is testable directly.
 */
import { open, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { drawsInABox } from './subagentHistory';
import { thinkingTagsOf } from './thinkingTags';
import { parseTranscriptLines } from './transcriptLines';

/**
 * An agent id as the runtime mints it (`a0123456789abcdef`), loosely. Checked
 * because it comes off the wire and becomes part of a filename: anything with
 * a separator in it is refused rather than joined.
 */
const AGENT_ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * The agent's transcript, if this session has one.
 *
 * Looked for under every run of the session rather than worked out from a
 * run id: the file is named by agent id alone, the ids do not repeat - none
 * of 40 files across 7 runs on this machine shared one - and the run id is
 * only in a tool result the panel trims away. The path is built here from
 * the session's own directory, so nothing the webview sends can point it
 * anywhere else.
 */
export async function findWorkflowAgentTranscript(
  subagentsDir: string,
  agentId: string
): Promise<string | undefined> {
  if (!AGENT_ID.test(agentId)) {
    return undefined;
  }
  const root = path.join(subagentsDir, 'workflows');
  let runs: string[];
  try {
    runs = await readdir(root);
  } catch {
    return undefined;
  }
  for (const run of runs) {
    const file = path.join(root, run, `agent-${agentId}.jsonl`);
    try {
      if ((await stat(file)).isFile()) {
        return file;
      }
    } catch {
      // Not in this run.
    }
  }
  return undefined;
}

/** What one read hands the webview. */
export type WorkflowAgentChunk = {
  /** The new lines, as frames the panel's own fold draws. */
  frames: unknown[];
  /** Where the next read starts: the end of the last COMPLETE line. */
  next: number;
  /** The file was shorter than where this read was asked to start, so it began again from 0. */
  reset: boolean;
};

/**
 * The lines written since byte `from`.
 *
 * Complete lines only: a file caught mid-append ends mid-line, and that line
 * is left for the next read to get whole rather than parsed in half. A file
 * that has become SHORTER than `from` was rewritten, and is read again from
 * the start - `reset` tells the caller to drop what it holds.
 */
export async function readWorkflowAgentChunk(file: string, from: number): Promise<WorkflowAgentChunk> {
  const handle = await open(file, 'r');
  try {
    const { size } = await handle.stat();
    const reset = from > size;
    const start = reset ? 0 : from;
    if (size <= start) {
      return { frames: [], next: start, reset };
    }
    const buffer = Buffer.alloc(size - start);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, start);
    const end = buffer.subarray(0, bytesRead).lastIndexOf(0x0a) + 1;
    const { entries } = parseTranscriptLines(buffer.subarray(0, end).toString('utf8'));
    return { frames: workflowAgentFrames(entries), next: start + end, reset };
  } finally {
    await handle.close();
  }
}

type Entry = { type?: unknown; uuid?: unknown; message?: Record<string, unknown> };
type Block = { type?: unknown; content?: unknown };

/**
 * A transcript's lines, as the frames the panel folds - and only the ones it
 * draws, by the same rule a reopened subagent's box uses (`drawsInABox`). A
 * user message of plain text is the dispatch prompt (already in the row's
 * hover) or an injected reminder, and would draw as if someone had typed into
 * the agent.
 *
 * Each is cut to the fields the fold reads, and a tool result loses its body,
 * the same trim the main transcript gets (`trimForMemory`). That body is most
 * of the file - 96% of a 6MB one - and all of it would otherwise cross into
 * the webview on every read.
 *
 * The `toolUseResult` sidecar goes too, and nothing is distilled from it: a
 * web call's sources live there on the main transcript, but swept 2026-10-04
 * across this machine, none of 43 web calls in workflow agents' transcripts
 * carries one, and of 229 in subagents' only 7 carry anything, none of it in
 * that shape. There is nothing to draw them from.
 */
export function workflowAgentFrames(entries: unknown[]): unknown[] {
  const drawn = entries.filter(
    (entry) => drawsInABox(entry) && typeof (entry as Entry).message === 'object'
  );
  return drawn.map((raw) => {
    const entry = raw as Entry;
    const message = entry.message ?? {};
    if (entry.type === 'assistant') {
      return {
        type: 'assistant',
        uuid: entry.uuid,
        parent_tool_use_id: null,
        ...thinkingTagsOf(entry),
        message: { id: message.id, role: message.role, model: message.model, content: message.content },
      };
    }
    return {
      type: 'user',
      uuid: entry.uuid,
      parent_tool_use_id: null,
      message: {
        role: 'user',
        content: (message.content as Block[]).map((block) =>
          block?.type === 'tool_result' ? { ...block, content: undefined } : block
        ),
      },
    };
  });
}
