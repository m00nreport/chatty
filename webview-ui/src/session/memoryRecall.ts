/**
 * The line a memory recall leaves in the transcript.
 *
 * The CLI's own memory recall supervisor decides, per turn, which memory
 * files are relevant and folds them in - silently, same as a compaction. This
 * is the other half of the "what does the model actually know right now"
 * question that a compaction line already answers for context loss; this
 * answers it for context gained.
 */

import type { RecalledMemory } from './types';
import { splitFrontMatter } from '../../../src/memoryFiles';
import { displayName } from '../../../src/filePaths';

const SCOPES = new Set(['personal', 'team', 'organization']);

type RecallLike = {
  type?: unknown;
  subtype?: unknown;
  mode?: unknown;
  memories?: unknown;
};

export type MemoryRecallLine = {
  mode: 'select' | 'synthesize';
  memories: RecalledMemory[];
};

function asMemory(entry: unknown): RecalledMemory | undefined {
  if (typeof entry !== 'object' || entry === null) {
    return undefined;
  }
  const { path, scope, content } = entry as Record<string, unknown>;
  if (typeof path !== 'string' || path.length === 0) {
    return undefined;
  }
  if (typeof scope !== 'string' || !SCOPES.has(scope)) {
    return undefined;
  }
  return {
    path,
    scope: scope as RecalledMemory['scope'],
    content: typeof content === 'string' ? content : undefined,
  };
}

const SYNTHESIS_PATH = /^<synthesis:.*>$/;

/**
 * What to call one recalled memory on screen. The wire path is not always a
 * path: `synthesize` mode carries a sentinel (`<synthesis:DIR>`) rather than
 * a file on disk, and this is the one place both this module and the fold
 * component agree on what that sentinel is named.
 */
export function memoryBasename(path: string): string {
  if (SYNTHESIS_PATH.test(path)) {
    return 'Synthesized summary';
  }
  return displayName(path);
}

/**
 * A memory body as it should be drawn: the file's Markdown without its front
 * matter. The auto-memory rows carry the whole file, and handed to Markdown
 * as-is the fence is wrong twice over - the opening `---` becomes a rule, and
 * the closing one underlines every `name:` / `description:` line above it into
 * a setext heading. The fold's row already names the file, so nothing in the
 * front matter is lost by dropping it.
 */
export function memoryProse(body: string): string {
  return splitFrontMatter(body).body.trimStart();
}

/**
 * One line summarising a recall - what the fold's collapsed summary shows,
 * and what the live-activity strip shows while the turn is still running.
 */
export function describeMemoryRecall(line: MemoryRecallLine): string {
  return line.mode === 'synthesize'
    ? 'Synthesized summary'
    : line.memories.map((memory) => memoryBasename(memory.path)).join(', ');
}

/**
 * The line, or nothing when the message is not a memory recall - or the CLI
 * sent one with nothing usable in it.
 */
export function memoryRecallLine(message: RecallLike): MemoryRecallLine | undefined {
  if (message.type !== 'system' || message.subtype !== 'memory_recall') {
    return undefined;
  }
  if (message.mode !== 'select' && message.mode !== 'synthesize') {
    return undefined;
  }
  if (!Array.isArray(message.memories)) {
    return undefined;
  }
  const memories = message.memories.map(asMemory).filter((m): m is RecalledMemory => m !== undefined);
  if (memories.length === 0) {
    return undefined;
  }
  return { mode: message.mode, memories };
}
