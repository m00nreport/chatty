/**
 * The messages a connection error hides from a reopened session, put back.
 *
 * A stored transcript is a TREE, not a list: every row carries `parentUuid`,
 * and `getSessionMessages()` rebuilds the conversation by walking back from
 * the last message through those links. Anything that falls off that chain is
 * still in the file and is never returned.
 *
 * Three things knock a row off it, and only one of them is a fault:
 *
 * - **A compaction.** After a `compact_boundary` the chain starts again, so the
 *   history before it falls off. The model does not have those messages, but
 *   the reader saw them, and `compactedHistory.ts` reads each earlier stretch
 *   back before this runs - so a branch an error cut off inside one of them is
 *   put back here like any other.
 * - **An interrupt or a rewind.** A branch the reader abandoned on purpose.
 *   Small - measured at about six messages a file - and putting it back would
 *   resurrect exactly what they meant to leave behind.
 * - **An `api_error`.** The row recording the failed request is written with
 *   the parent it had BEFORE the error, and the retry's whole turn is then
 *   filed as a sibling of it rather than a child. Everything the model did
 *   after the retry hangs off a branch nothing points at.
 *
 * The third is the one this module answers, and it is not a small loss.
 * Measured 2026-09-03 over the 1247 transcripts on this machine: 34 files
 * carry an `api_error` and no compaction, and between them **4816 messages of
 * 29960 are unreachable** - one error cost 607. The session that reported it
 * lost 253 messages, eleven minutes of work, including the `advance_plan` call
 * that had moved the plan to its last step, which is how it was noticed: the
 * pin came back a step behind.
 *
 * And the work was real. The process that did it never lost any of it - the
 * context on the messages either side of the break runs 259,941 tokens to
 * 342,517 with no fall - so the branch exists in the file's links and nowhere
 * else.
 *
 * Started from the ERROR rather than from every orphan on purpose. "Put back
 * everything not on the chain" is one line shorter and would undo the reader's
 * own rewinds; this restores only what a failed request took away.
 *
 * Nothing here imports `vscode` or the SDK.
 */

import { isPeerRow } from './peerMessages';

/** A raw transcript row, as `readTranscriptEntries` hands it over. */
type Row = {
  type?: unknown;
  subtype?: unknown;
  uuid?: unknown;
  parentUuid?: unknown;
  isSidechain?: unknown;
  isMeta?: unknown;
  sessionId?: unknown;
  timestamp?: unknown;
  message?: unknown;
};

/**
 * The rows worth putting back. A subagent's messages belong to its own
 * transcript and are spliced in separately, and an `isMeta` row is the CLI
 * talking to itself - `getSessionMessages` drops all four of them in the
 * session this was written for, and so does this.
 *
 * A message from another session is left alone for the same reason from the
 * other direction: `withPeerMessages` puts those back as a card, and it skips
 * any row already in the replay - so restoring one here by its shape would
 * both lose the card and draw the raw envelope the card exists to replace.
 */
function restorable(row: Row): boolean {
  return (
    (row.type === 'user' || row.type === 'assistant') &&
    typeof row.uuid === 'string' &&
    row.uuid.length > 0 &&
    row.isSidechain !== true &&
    row.isMeta !== true &&
    !isPeerRow(row)
  );
}

/**
 * A row's uuid, or nothing - the one question every restorer in this folder
 * opens with, so it is exported rather than written a second time.
 * `compactBoundary.ts` had a byte-identical copy for a day; the same reasoning
 * as `isPeerRow` below, which is exported so this file cannot read `origin` in
 * a second way.
 */
export function uuidOf(value: unknown): string | undefined {
  const uuid = (value as { uuid?: unknown } | undefined)?.uuid;
  return typeof uuid === 'string' && uuid ? uuid : undefined;
}

/**
 * The same shape `getSessionMessages` returns, so the fold cannot tell a
 * restored message from a kept one.
 *
 * Measured rather than assumed: the SDK's `message` body is byte-identical to
 * the file's for every row it keeps, and the wrapper it adds is exactly these
 * fields. `parent_tool_use_id` is null because everything here is main-thread
 * by the filter above - the file's own `parentUuid` is a different idea
 * entirely and must not be handed over as this one.
 */
function asSessionMessage(row: Row): unknown {
  return {
    type: row.type,
    uuid: row.uuid,
    session_id: typeof row.sessionId === 'string' ? row.sessionId : '',
    message: row.message,
    parent_tool_use_id: null,
    parent_agent_id: null,
    ...(typeof row.timestamp === 'string' ? { timestamp: row.timestamp } : {}),
    // Not a point the session can be rewound to, and the panel has to be told
    // so. `rewind.ts` reads the chain the SDK returns, which by definition
    // does not have these rows - so a restored user turn counted as a turn
    // would push every later one out of step with the picker and rewind the
    // working tree to the wrong place. `foldedSends.ts` marks its own rows for
    // exactly this and says so in as many words.
    offChain: true,
  };
}

/**
 * `messages` with the branches a failed request orphaned spliced back in.
 *
 * Returns the same array when there is nothing to add, which is the ordinary
 * case: 1011 of the 1247 transcripts measured have no orphans at all.
 *
 * The order is the file's. A parent is always written before its children, so
 * the chain the SDK returns is already a subsequence of the file - checked on
 * the reported session rather than reasoned from that - and a restored message
 * can be placed by looking only at where it sits between two kept ones.
 */
export function withApiErrorBranches(messages: unknown[], entries: unknown[]): unknown[] {
  const rows = entries as Row[];
  // Before anything is built, because almost nothing needs it: only 39 of the
  // 1257 transcripts on this machine carry an `api_error` at all. The pass
  // below costs 4.1ms on the biggest of them and this scan costs 0.027ms, on a
  // session open whose four transcript reads come to 15ms between them.
  if (!rows.some((row) => row?.subtype === 'api_error')) {
    return messages;
  }

  // Over the WHOLE file, compactions included: the stretches before each one
  // are in `messages` now (`compactedHistory.ts`), so a branch an error cut
  // off there is a hole in what the tab draws, like one after the last.
  const position = new Map<string, number>();
  const errorParents = new Set<string>();
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    const uuid = uuidOf(row);
    if (uuid && !position.has(uuid)) {
      position.set(uuid, index);
    }
    const parent = typeof row?.parentUuid === 'string' ? row.parentUuid : undefined;
    if (row?.subtype === 'api_error' && parent) {
      errorParents.add(parent);
    }
  }

  const kept = new Set<string>();
  for (const message of messages) {
    const uuid = uuidOf(message);
    if (uuid) {
      kept.add(uuid);
    }
  }

  // Everything filed under the row an error was filed under, and everything
  // under that in turn: one of those children is the error, the rest are the
  // work it displaced.
  //
  // One forward pass rather than a map of children and a walk down it, and
  // that is allowed by the same fact the merge below already rests on - a
  // parent is written before its children. So a row's parent has been judged
  // by the time the row is reached, the result comes out in file order with
  // nothing to sort, and a transcript that repeats a uuid cannot make it loop:
  // an array read forwards has no cycle to defend against.
  //
  // The error's own descendants are reached too, rather than skipped with it.
  // Which of the two branches the chain ends on is not ours to predict - a
  // session whose last message is on the retry leaves the error's descendants
  // orphaned instead. Nothing is restored twice: `kept` filters every uuid the
  // chain already has, and the error row itself is a `system` row that
  // `restorable` drops.
  const under = new Set<string>();
  const restored: number[] = [];
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    const uuid = uuidOf(row);
    const parent = typeof row?.parentUuid === 'string' ? row.parentUuid : undefined;
    if (!uuid || !parent || under.has(uuid)) {
      continue;
    }
    if (!errorParents.has(parent) && !under.has(parent)) {
      continue;
    }
    under.add(uuid);
    if (!kept.has(uuid) && restorable(row)) {
      restored.push(index);
    }
  }
  if (restored.length === 0) {
    return messages;
  }

  const out: unknown[] = [];
  let next = 0;
  // A kept message the file has no row for takes the position of the one
  // before it, rather than a position past the end: a message the SDK
  // synthesised, or one whose uuid was rewritten, would otherwise flush every
  // restored row ahead of it and dump the whole branch at the top.
  let at = -1;
  for (const message of messages) {
    at = position.get(uuidOf(message) ?? '') ?? at;
    while (next < restored.length && restored[next] < at) {
      out.push(asSessionMessage(rows[restored[next]]));
      next += 1;
    }
    out.push(message);
  }
  while (next < restored.length) {
    out.push(asSessionMessage(rows[restored[next]]));
    next += 1;
  }
  return out;
}
