import { importSessionToStore } from '@anthropic-ai/claude-agent-sdk';
import { logError } from './log';
import { thinkingTagsOf } from './thinkingTags';
import { AGENT_TOOL_NAMES } from './toolNames';

/**
 * Putting the subagents back into a reopened conversation.
 *
 * A subagent's messages are NOT in its parent's transcript. They live in their
 * own file, `<project>/<sessionId>/subagents/agent-<agentId>.jsonl`, and
 * `getSessionMessages()` reads the parent alone - so a reopened session drew
 * the whole fan-out as a row of boxes saying "No output yet.", which is how
 * this was reported. Measured on a real session (2026-08-26,
 * `scripts/probe-history-subagents.mjs`): ten Agent calls in the parent, ten
 * files beside it, and zero of their 252 messages in what the SDK handed back.
 *
 * Two things had to be true for this to be fixable, and the probe checked both:
 *
 * - **Something has to read those files without us guessing where they are.**
 *   `importSessionToStore` does: it resolves the directory itself and hands
 *   each transcript to a `SessionStore` of our making, keyed by a `subpath`
 *   like `subagents/agent-a0123456789abcdef`. It is `@alpha`, which is why
 *   every call here is wrapped - a session that reopens without its subagents
 *   is exactly what happened before, so failing back to that costs nothing.
 * - **Each file has to be matchable to the call that started it.**
 *   `getSessionMessages` drops `toolUseResult` entirely, where the `agentId`
 *   lives, so the link was the PROMPT: an ordinary subagent transcript opens
 *   with the `prompt` the Agent tool was called with, byte for byte.
 *
 * **A newer CLI names the call outright, and a fork needs it to.** Beside each
 * transcript it writes `<agent>.meta.json` with the dispatching `toolUseId`,
 * which `importSessionToStore` hands over as an `agent_metadata` row. Swept
 * 2026-10-18: 177 of the 441 subagent transcripts on this machine carry one,
 * and all 177 name an Agent call in the session. So a transcript that names
 * its call is matched by that id alone, and the prompt is left for the older
 * files that do not.
 *
 * The fork is why. CLI 2.1.302 turned `subagent_type: "fork"` on by default,
 * and a fork's transcript does not open on its prompt
 * (`scripts/probe-fork-subagent.mjs`): first a `fork-context-ref` pointing at
 * the parent's history, then a COPY of the Agent call that started it with
 * its "Fork started" result, and the prompt only after a block of
 * boilerplate. Matched by prompt it matched nothing, and every fork came back
 * from a reload as an empty box.
 */

/** The SDK renamed this tool from Task to Agent; older CLIs still emit Task. */


/** How many times to look for agents inside agents before giving up. */
const NESTING_LIMIT = 5;

type Block = { type?: unknown; name?: unknown; id?: unknown; input?: unknown };

type Entry = {
  type?: unknown;
  message?: { content?: unknown };
};

/** One agent call, and the prompt that identifies its transcript. */
export type AgentCall = { toolUseId: string; prompt: string; at: number };

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function blocksOf(entry: unknown): Block[] {
  const content = (entry as Entry)?.message?.content;
  return Array.isArray(content) ? (content as Block[]) : [];
}

/**
 * Every Agent/Task call in a list of messages, with the index it was made at.
 *
 * The index is what decides where its transcript is spliced in, so the box
 * fills at the point in the conversation where the work was dispatched.
 */
export function agentCallsFrom(messages: unknown[]): AgentCall[] {
  const calls: AgentCall[] = [];
  messages.forEach((message, at) => {
    if ((message as Entry)?.type !== 'assistant') {
      return;
    }
    for (const block of blocksOf(message)) {
      if (block?.type !== 'tool_use' || !AGENT_TOOL_NAMES.has(text(block.name))) {
        continue;
      }
      const prompt = text((block.input as { prompt?: unknown } | undefined)?.prompt);
      const toolUseId = text(block.id);
      if (prompt && toolUseId) {
        calls.push({ toolUseId, prompt, at });
      }
    }
  });
  return calls;
}

/** The prompt a subagent transcript opens with, which is what names its call. */
export function promptOf(entries: unknown[]): string {
  for (const entry of entries) {
    if ((entry as Entry)?.type !== 'user') {
      continue;
    }
    const content = (entry as Entry).message?.content;
    if (typeof content === 'string') {
      return content.trim();
    }
    if (Array.isArray(content)) {
      // An attachment or an image can ride in front of the words; the text
      // block is the prompt.
      const first = (content as { type?: unknown; text?: unknown }[]).find(
        (block) => block?.type === 'text'
      );
      return text(first?.text).trim();
    }
    return '';
  }
  return '';
}

/**
 * The call a transcript says started it, from its `agent_metadata` row, or ''
 * where it says nothing - every file from a CLI before the row existed.
 */
export function callIdOf(entries: unknown[]): string {
  const row = entries.find((entry) => (entry as Entry)?.type === 'agent_metadata');
  return text((row as { toolUseId?: unknown } | undefined)?.toolUseId);
}

/**
 * A subagent's transcript, as messages the panel's reducer can bucket.
 *
 * Two kinds are kept and everything else dropped: assistant messages, which
 * are what the box is there to show, and user messages carrying a
 * `tool_result`, which is what settles the tool rows inside it. A user message
 * of plain TEXT is dropped deliberately - the first is the prompt, already
 * shown as the row that dispatched the agent, and the rest are injected
 * reminders that would draw as if someone had typed into the subagent.
 *
 * So is any row about the call that started the box. Only a fork has one: its
 * transcript repeats the parent's Agent call and the result that call got,
 * and kept they would draw an Agent row inside its own box. No subagent's own
 * work can carry its dispatching call's id, so the rule needs no "is this a
 * fork" beside it.
 */
export function subagentMessages(entries: unknown[], toolUseId: string): unknown[] {
  return entries
    .filter((entry) => drawsInABox(entry) && !aboutTheCall(entry, toolUseId))
    .map((entry) => ({ ...(entry as object), ...thinkingTagsOf(entry), parent_tool_use_id: toolUseId }));
}

function aboutTheCall(entry: unknown, toolUseId: string): boolean {
  return blocksOf(entry).some(
    (block) =>
      (block?.type === 'tool_use' && block.id === toolUseId) ||
      (block?.type === 'tool_result' && (block as { tool_use_id?: unknown }).tool_use_id === toolUseId)
  );
}

/**
 * Whether a transcript line is one a subagent's box draws - the rule
 * `subagentMessages` applies, shared with a workflow agent's row
 * (`workflowAgentTranscript.ts`), which reads the same kind of file.
 */
export function drawsInABox(entry: unknown): boolean {
  const type = (entry as Entry)?.type;
  return (
    type === 'assistant' ||
    (type === 'user' && blocksOf(entry).some((block) => block?.type === 'tool_result'))
  );
}

/**
 * The stored conversation with each subagent's messages spliced in after the
 * call that started it.
 *
 * Matching is by the id the transcript names where it names one, and by
 * prompt otherwise, first come first served; a transcript that matches
 * nothing is left out rather than guessed at. The loop runs again on
 * what it just attached, so an agent that dispatched agents of its own fills
 * too - bounded, because a cycle would otherwise be unrepresentable but not
 * impossible.
 */
export function attachSubagents(
  messages: unknown[],
  transcripts: { entries: unknown[] }[]
): unknown[] {
  let result = messages;
  // What names each transcript's call, read once: the metadata row is the
  // LAST entry the SDK hands over, so `callIdOf` walks the whole file, and
  // the loop below asks again every round for whatever is still waiting.
  const waiting = transcripts
    .map(({ entries }) => {
      const id = callIdOf(entries);
      return { entries, id, prompt: id === '' ? promptOf(entries) : '' };
    })
    .filter(({ id, prompt }) => id !== '' || prompt !== '');

  for (let round = 0; round < NESTING_LIMIT && waiting.length > 0; round += 1) {
    const calls = agentCallsFrom(result);
    // Insertions are collected first and applied once, so an index taken from
    // `result` cannot be invalidated by an earlier splice in the same round.
    const insertions = new Map<number, unknown[]>();
    const taken = new Set<string>();
    let matched = 0;

    for (let index = waiting.length - 1; index >= 0; index -= 1) {
      const { id, prompt } = waiting[index];
      // Only the id where there is one, never the prompt as a second try: a
      // nested agent's call is not in `result` until the round that attaches
      // its parent, and falling back meanwhile would hand it to whichever
      // earlier call shared its prompt. All 177 ids swept named an Agent call.
      const call = calls.find(
        (candidate) =>
          !taken.has(candidate.toolUseId) &&
          (id !== '' ? candidate.toolUseId === id : candidate.prompt.trim() === prompt)
      );
      if (!call) {
        continue;
      }
      taken.add(call.toolUseId);
      const attached = subagentMessages(waiting[index].entries, call.toolUseId);
      insertions.set(call.at, [...(insertions.get(call.at) ?? []), ...attached]);
      waiting.splice(index, 1);
      matched += 1;
    }

    if (matched === 0) {
      break;
    }
    const next: unknown[] = [];
    result.forEach((message, at) => {
      next.push(message);
      const attached = insertions.get(at);
      if (attached) {
        next.push(...attached);
      }
    });
    result = next;
  }

  return result;
}

/**
 * Read the session's subagent transcripts, if there are any.
 *
 * Everything is behind one try/catch on purpose: `importSessionToStore` is
 * `@alpha`, and the worst outcome of it changing under a pinned bump is the
 * behaviour this function was written to replace. A reopened session must
 * still open.
 */
export async function readSubagentTranscripts(
  sessionId: string,
  dir: string
): Promise<{ subpath: string; entries: unknown[] }[]> {
  const collected = new Map<string, unknown[]>();
  const collector = {
    async append(key: { subpath?: string }, entries: unknown[]) {
      // The main transcript arrives here too and is thrown away: the caller
      // already has it, mapped by the SDK, and these are raw rows.
      if (!key?.subpath) {
        return;
      }
      // Pushed onto, not copied: the SDK hands a transcript over in batches.
      const rows = collected.get(key.subpath);
      if (rows) {
        rows.push(...entries);
      } else {
        collected.set(key.subpath, [...entries]);
      }
    },
    async load() {
      return null;
    },
    async listSessions() {
      return [];
    },
    async listSessionSummaries() {
      return [];
    },
    async delete() {},
    async listSubkeys() {
      return [];
    },
  };
  try {
    await importSessionToStore(
      sessionId,
      collector as unknown as Parameters<typeof importSessionToStore>[1],
      { dir, includeSubagents: true }
    );
  } catch (error) {
    logError('could not read subagent transcripts', error);
    return [];
  }
  return [...collected].map(([subpath, entries]) => ({ subpath, entries }));
}

/** The stored conversation, with its subagents put back. Never throws. */
export async function withSubagentHistory(
  messages: unknown[],
  sessionId: string,
  dir: string
): Promise<unknown[]> {
  const transcripts = await readSubagentTranscripts(sessionId, dir);
  if (transcripts.length === 0) {
    return messages;
  }
  try {
    return attachSubagents(messages, transcripts);
  } catch (error) {
    logError('could not attach subagent transcripts', error);
    return messages;
  }
}
