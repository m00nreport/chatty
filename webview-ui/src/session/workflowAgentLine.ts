import type { WorkflowAgentProgress } from './types';
import { workflowAgentPhase } from './reducer';
import type { WorkflowAgentPhase } from './reducer';
import { formatTokens } from './usage';
import { describeSpan } from '../../../src/duration';

/**
 * What one workflow agent's row says.
 *
 * The row used to print `state` and then the runtime's `resultPreview`, which
 * for any agent with a schema is the structured result JSON.stringify'd and
 * cut at a fixed length - so eight finished agents each showed a line of
 * `done - {"area":"sessionPanel","files":[{"path":"src/sessionPanel.ts","lin…`
 * in a cell that is one line tall and clipped at 60% of the row. Nothing in
 * that is readable, and it displaced the things that are: which model ran,
 * what it cost, how long it took - all three already on the wire and parsed
 * (`reducer.ts`), and none of them drawn.
 *
 * So the row carries the facts and the tooltip carries the result. Same split
 * as `AgentBlock`, which words a subagent's summary the same way.
 */
export type WorkflowAgentLine = {
  /** The right-hand cell: a few facts, in one line that does not need clipping. */
  meta: string;
  /** Everything that did not fit, or nothing when there was nothing extra. */
  title?: string;
  /**
   * The three figures as their own cells, so the rows can be a table rather
   * than eight lines of free text. `meta` stays the same string for anything
   * that wants one line; the component draws these.
   *
   * Empty rather than absent when there is nothing yet: a column of blanks
   * that stay in line reads as "not in yet", where a column that collapses
   * re-flows every neighbour each time one agent finishes.
   */
  columns: { model: string; tokens: string; time: string };
  /** Where the agent is, which is also the row's first fact - "progress" is a wire word, not a report. */
  phase: WorkflowAgentPhase;
};

/**
 * Whether this row's time counts up: started, and not finished. The row
 * subscribes to the clock on exactly this, and the time is drawn on exactly
 * this, so the two cannot disagree about which rows are live.
 */
export function ticks(
  agent: WorkflowAgentProgress
): agent is WorkflowAgentProgress & { startedAt: number } {
  return agent.startedAt !== undefined && workflowAgentPhase(agent) === 'running';
}

/** A count worth printing: a real number, and not the zero that means "not yet". */
function counted(value: number | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/**
 * The result, laid out if it survived the runtime's truncation as valid JSON.
 * Usually it did not - it is cut mid-token - and then the raw text is the
 * honest answer rather than a repair nobody asked for.
 */
function readableResult(preview: string): string {
  try {
    return JSON.stringify(JSON.parse(preview), null, 2);
  } catch {
    return preview;
  }
}

/**
 * `claude-sonnet-5` is a wire id, and the menu two feet away says `Sonnet 5`.
 *
 * Resolved through the catalogue the CLI itself reports rather than by
 * prettifying the string: which ids exist and what they are called is not ours
 * to know, and a rule that turns `claude-sonnet-5` into `Sonnet 5` also turns
 * a name we have never seen into something confidently wrong. No catalogue, or
 * an id not in it, and the wire id stands - which is what the row did before.
 */
export type DisplayName = (model: string) => string | undefined;

/**
 * How long a running agent has been at it, or nothing.
 *
 * `durationMs` only ever arrives on a finished entry - measured, absent on
 * every one of 16 running snapshots - which is why the column used to sit
 * empty for the whole of an agent's run. `startedAt` is on every entry.
 * It can read a second or two above the final figure for agents fanned out in
 * parallel; why is not measured.
 */
function runningSpan(agent: WorkflowAgentProgress, now: number | undefined): string {
  if (now === undefined || !ticks(agent)) {
    return '';
  }
  return describeSpan(Math.max(0, now - agent.startedAt));
}

export function workflowAgentLine(
  agent: WorkflowAgentProgress,
  displayName: DisplayName = () => undefined,
  /** The panel clock, while the run is live. Without it a running row shows no time. */
  now?: number
): WorkflowAgentLine {
  const phase = workflowAgentPhase(agent);
  const facts: string[] = [phase];
  // Only past the first: every row would otherwise carry "attempt 1", which
  // says nothing, and a retry is the one thing a repeated label cannot show.
  if (agent.attempt > 1) {
    facts.push(`attempt ${agent.attempt}`);
  }
  // Unlike AgentNode.model this is always sent, so it is a fact about this row
  // rather than a note that something was overridden. Measured 2026-10-04: a
  // script asking for `model: 'sonnet'` reported `claude-sonnet-5-5`, so an
  // override arrives resolved; the lookup takes an alias as readily as an id
  // anyway, since nothing guarantees the next CLI does the same.
  const model = agent.model ? displayName(agent.model) ?? agent.model : '';
  if (model) {
    facts.push(model);
  }
  const tokens = counted(agent.tokens) ? `${formatTokens(agent.tokens)} tokens` : '';
  if (tokens) {
    facts.push(tokens);
  }
  const time = counted(agent.durationMs) ? describeSpan(agent.durationMs) : runningSpan(agent, now);
  if (time) {
    facts.push(time);
  }

  // The tool count sits here rather than in the row: it is the least
  // interesting of the four and the row is already at its width.
  const extra: string[] = [];
  if (counted(agent.toolCalls)) {
    extra.push(`${agent.toolCalls} tool call${agent.toolCalls === 1 ? '' : 's'}`);
  }
  // What it was ASKED, above what it answered. The wire has carried this all
  // along - `promptPreview` on every workflow_agent entry - and nothing read
  // it, so a run of eight agents said what each one returned and never what
  // any of them was for. The label is not that: it is the script's own, often
  // `review:bugs` and sometimes nothing at all.
  //
  // In the hover rather than the row: a dispatch prompt is a paragraph and the
  // row is one line already carrying four columns. Opening the row shows the
  // agent's own work instead (`WorkflowAgentWorkList`), read off its
  // transcript, which the prompt is the first line of.
  if (agent.promptPreview) {
    extra.push(agent.promptPreview);
  }
  if (agent.resultPreview) {
    extra.push(readableResult(agent.resultPreview));
  }

  return {
    meta: facts.join(' - '),
    // A blank line between them now: with a prompt and a result both running
    // to several lines, single newlines ran the two together into one block.
    title: extra.length > 0 ? [agent.label, ...extra].join('\n\n') : undefined,
    columns: { model, tokens, time },
    phase,
  };
}
