import { describe, it, expect } from 'vitest';
import { workflowAgentLine } from '../webview-ui/src/session/workflowAgentLine';
import type { WorkflowAgentProgress } from '../webview-ui/src/session/types';

const agent = (over: Partial<WorkflowAgentProgress> = {}): WorkflowAgentProgress => ({
  agentId: 'a1',
  label: 'survey:sessionPanel',
  phaseIndex: 0,
  state: 'progress',
  attempt: 1,
  ...over,
});

// The shape the runtime actually sends for a schema agent: the structured
// result, JSON.stringify'd and cut at a fixed length with an ellipsis - so it
// is usually not even parseable JSON by the time it arrives.
const TRUNCATED_JSON =
  '{"area":"sessionPanel","files":[{"path":"src/sessionPanel.ts","lines":1737,"responsibilities":[{"…';

describe('what a workflow agent row says once it finishes', () => {
  it('reports the facts, not the result', () => {
    const line = workflowAgentLine(
      agent({
        state: 'done',
        model: 'claude-opus-5',
        tokens: 82_000,
        toolCalls: 12,
        durationMs: 152_000,
        resultPreview: TRUNCATED_JSON,
      })
    );
    expect(line.meta).toBe('done · claude-opus-5 · 82k tokens · 2m 32s');
    // The row is one line with an ellipsis at 60% width. A JSON dump in it is
    // unreadable and pushes out everything that is not.
    expect(line.meta).not.toContain('{');
    expect(line.meta).not.toContain('sessionPanel.ts');
  });

  it('keeps the result, out of the way, where the whole of it fits', () => {
    const line = workflowAgentLine(
      agent({ state: 'done', toolCalls: 12, resultPreview: TRUNCATED_JSON })
    );
    expect(line.title).toContain('survey:sessionPanel');
    expect(line.title).toContain('12 tool calls');
    expect(line.title).toContain('sessionPanel.ts');
  });

  it('lays out a result that did survive as JSON, rather than one long line', () => {
    const line = workflowAgentLine(
      agent({ state: 'done', resultPreview: '{"area":"css","findings":2}' })
    );
    expect(line.title).toContain('"area": "css"');
  });

  it('says only what it knows while the agent is still running', () => {
    // Every field but the state is absent until the first progress tick, and
    // an absent token count is not a zero.
    expect(workflowAgentLine(agent()).meta).toBe('running');
    expect(workflowAgentLine(agent({ state: 'start' })).meta).toBe('running');
    expect(workflowAgentLine(agent({ state: 'progress', tokens: 0, durationMs: 0 })).meta).toBe(
      'running'
    );
  });

  it('uses the vocabulary the rest of the panel uses, not the wire word', () => {
    expect(workflowAgentLine(agent({ state: 'error' })).meta).toContain('failed');
    expect(workflowAgentLine(agent({ state: 'failed' })).meta).toContain('failed');
    // A state nobody has seen yet is in flight, not a word to print raw.
    expect(workflowAgentLine(agent({ state: 'queued' })).meta).toBe('running');
  });

  it('shows a retry, which is the one thing a repeated label cannot say', () => {
    expect(workflowAgentLine(agent({ attempt: 1 })).meta).not.toContain('attempt');
    expect(workflowAgentLine(agent({ state: 'done', attempt: 3 })).meta).toContain('attempt 3');
  });

  it('counts a running agent up from when it started', () => {
    // durationMs never arrives before the agent finishes, which left the time
    // column empty for the whole run.
    const running = agent({ state: 'progress', startedAt: 1_000_000, tokens: 66_000 });
    expect(workflowAgentLine(running, undefined, 1_065_000).columns.time).toBe('1m 5s');
    expect(workflowAgentLine(running, undefined, 1_065_000).meta).toBe(
      'running · 66k tokens · 1m 5s'
    );
  });

  it('shows no running time without the clock, or before the agent started', () => {
    expect(workflowAgentLine(agent({ startedAt: 1_000_000 })).columns.time).toBe('');
    expect(workflowAgentLine(agent(), undefined, 1_065_000).columns.time).toBe('');
  });

  it('ends on the reported duration, and never counts a finished row', () => {
    const done = agent({ state: 'done', startedAt: 1_000_000, durationMs: 249_296 });
    expect(workflowAgentLine(done, undefined, 9_000_000).columns.time).toBe('4m 9s');
    // A row closed by the run's own settle has no duration of its own.
    const settled = agent({ state: 'done', startedAt: 1_000_000 });
    expect(workflowAgentLine(settled, undefined, 9_000_000).columns.time).toBe('');
  });

  it('says an agent its run cut off was stopped, and neither ticks nor counts it', () => {
    const line = workflowAgentLine(agent({ state: 'stopped', startedAt: 1_000_000 }), undefined, 9_000_000);
    expect(line.meta).toBe('stopped');
    expect(line.phase).toBe('stopped');
    expect(line.columns.time).toBe('');
  });

  it('says an agent waiting for a slot is queued, not running', () => {
    const line = workflowAgentLine(agent({ agentId: '', index: 4, state: 'start' }));
    expect(line.meta).toBe('queued');
    expect(line.phase).toBe('queued');
  });

  it('has no tooltip at all when there is nothing extra to put in it', () => {
    expect(workflowAgentLine(agent({ state: 'done', model: 'sonnet' })).title).toBeUndefined();
  });
});

/**
 * The row as a TABLE, 2026-08-28. It used to be one free-text cell clipped at
 * 60% of the row, so eight agents were eight lines that lined up nowhere.
 */
describe('the row as columns', () => {
  it('hands out the three figures separately, and still builds the one-line form', () => {
    const line = workflowAgentLine(
      agent({ state: 'done', model: 'claude-opus-5', tokens: 82_000, durationMs: 152_000 })
    );
    expect(line.columns).toEqual({ model: 'claude-opus-5', tokens: '82k tokens', time: '2m 32s' });
    // `meta` is unchanged for anything that still wants one line.
    expect(line.meta).toBe('done · claude-opus-5 · 82k tokens · 2m 32s');
  });

  it('leaves a cell EMPTY rather than absent while an agent is still running', () => {
    // A column that collapses re-flows every neighbour each time one agent
    // finishes; a column of blanks that stay in line reads as "not in yet".
    const line = workflowAgentLine(agent({ state: 'start', model: 'claude-sonnet-5' }));
    expect(line.columns).toEqual({ model: 'claude-sonnet-5', tokens: '', time: '' });
  });

  it('says whether the row has settled, and whether it settled badly', () => {
    expect(workflowAgentLine(agent({ state: 'start' })).phase).toBe('running');
    expect(workflowAgentLine(agent({ state: 'done' })).phase).toBe('done');
    expect(workflowAgentLine(agent({ state: 'error' })).phase).toBe('failed');
    expect(workflowAgentLine(agent({ state: 'failed' })).phase).toBe('failed');
  });
});

describe('the model name in a row', () => {
  const catalogue = (model: string) =>
    ({ 'claude-sonnet-5': 'Sonnet 5', 'claude-opus-5': 'Opus 5' })[model];

  it('reads the catalogue rather than prettifying the wire id', () => {
    const line = workflowAgentLine(agent({ model: 'claude-sonnet-5' }), catalogue);
    expect(line.columns.model).toBe('Sonnet 5');
    expect(line.meta).toContain('Sonnet 5');
  });

  it('keeps the wire id for a model the catalogue does not list', () => {
    // Which ids exist and what they are called is not ours to know. A rule
    // that turns `claude-sonnet-5` into `Sonnet 5` also turns a name nobody
    // here has seen into something confidently wrong.
    expect(workflowAgentLine(agent({ model: 'claude-nightly-9' }), catalogue).columns.model).toBe(
      'claude-nightly-9'
    );
  });

  it('keeps the wire id when there is no catalogue at all', () => {
    // The default, and what every caller did before this argument existed.
    expect(workflowAgentLine(agent({ model: 'claude-sonnet-5' })).columns.model).toBe(
      'claude-sonnet-5'
    );
  });
});

describe('what an agent was asked', () => {
  it('is in the hover, above what it answered', () => {
    // `promptPreview` has been on the wire and parsed all along, and nothing
    // read it - so a run of eight agents said what each returned and never
    // what any of them was for.
    const line = workflowAgentLine(
      agent({
        state: 'done',
        promptPreview: 'Review src/sessionPanel.ts for correctness bugs.',
        resultPreview: TRUNCATED_JSON,
        toolCalls: 3,
      })
    );
    expect(line.title).toContain('Review src/sessionPanel.ts for correctness bugs.');
    expect(line.title!.indexOf('Review src')).toBeLessThan(line.title!.indexOf('sessionPanel.ts"'));
  });

  it('does not put a paragraph in the row', () => {
    const line = workflowAgentLine(agent({ promptPreview: 'A long dispatch prompt.' }));
    expect(line.meta).not.toContain('A long dispatch prompt.');
    expect(line.columns.model).toBe('');
  });

  it('leaves the hover alone when there is nothing extra to say', () => {
    expect(workflowAgentLine(agent({ state: 'start' })).title).toBeUndefined();
  });
});
