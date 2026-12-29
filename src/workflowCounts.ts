/**
 * A workflow agent's running totals, which never go backwards.
 *
 * Each `workflow_progress` snapshot replaces an agent's entry whole, and the
 * CLI does not always fill the totals in: sampled 2026-11-21 off a live run,
 * one agent read 190,310 tokens, then 0, then 201,650. The row draws nothing
 * for 0, so the figure blinked out and back.
 *
 * Shared by the two halves, because both keep a snapshot: the webview folds
 * every one it is sent, and the host stores the last one for a reopen - where
 * a stored 0 would have been drawn as no figure at all, for good. Nothing
 * here imports `vscode`, the SDK or the webview.
 */

function larger(a: unknown, b: unknown): number | undefined {
  const x = typeof a === 'number' && Number.isFinite(a) ? a : undefined;
  const y = typeof b === 'number' && Number.isFinite(b) ? b : undefined;
  return x === undefined ? y : y === undefined ? x : Math.max(x, y);
}

type Counted = { agentId?: unknown; tokens?: unknown; toolCalls?: unknown };

/**
 * The new entry, with the larger of the two tokens and tool calls when both
 * are the SAME attempt. A retry keeps its slot and mints a new `agentId`, and
 * its count starts again for real.
 */
export function keepCounts<T extends Counted>(before: T, after: T): T {
  if (typeof after.agentId !== 'string' || !after.agentId || before.agentId !== after.agentId) {
    return after;
  }
  return { ...after, tokens: larger(before.tokens, after.tokens), toolCalls: larger(before.toolCalls, after.toolCalls) };
}

/** Where an entry sits in a run: by its index, or by its agent id when it has none. */
function slotOf(entry: unknown): string | undefined {
  const e = entry as { type?: unknown; index?: unknown; agentId?: unknown } | null;
  if (e?.type !== 'workflow_agent') {
    return undefined;
  }
  if (typeof e.index === 'number') {
    return `index:${e.index}`;
  }
  return typeof e.agentId === 'string' && e.agentId ? `agent:${e.agentId}` : undefined;
}

/** The next snapshot of a run, with each agent's totals kept from the last one. */
export function mergeWorkflowSnapshot(previous: readonly unknown[] | undefined, next: readonly unknown[]): unknown[] {
  if (!previous || previous.length === 0) {
    return [...next];
  }
  const before = new Map<string, Counted>();
  for (const entry of previous) {
    const slot = slotOf(entry);
    if (slot) {
      before.set(slot, entry as Counted);
    }
  }
  return next.map((entry) => {
    const slot = slotOf(entry);
    const prior = slot ? before.get(slot) : undefined;
    return prior ? keepCounts(prior, entry as Counted) : entry;
  });
}
