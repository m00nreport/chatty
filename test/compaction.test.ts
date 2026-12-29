import { describe, it, expect } from 'vitest';
import {
  compactingLine,
  compactionLine,
  compactionProgress,
} from '../webview-ui/src/session/compaction';

const boundary = (compact_metadata: unknown) => ({
  type: 'system',
  subtype: 'compact_boundary',
  compact_metadata,
});

describe('the line a compaction leaves behind', () => {
  it('says where the conversation went', () => {
    const line = compactionLine(
      boundary({ trigger: 'auto', pre_tokens: 148_000, post_tokens: 32_000, duration_ms: 4200 })
    );
    expect(line?.text).toBe('Context compacted, 148k to 32k');
    expect(line?.title).toBe(
      'The chat above was summarized because the conversation was full. It took 4s.'
    );
  });

  it('distinguishes one that was asked for from one that just happened', () => {
    const line = compactionLine(
      boundary({ trigger: 'manual', pre_tokens: 900_000, post_tokens: 120_000 })
    );
    expect(line?.text).toBe('Context compacted by hand, 900k to 120k');
    expect(line?.title).toContain('because you asked');
    // No duration reported, so no clause about one.
    expect(line?.title).not.toContain('It took');
  });

  it('still marks the boundary when only half the numbers arrived', () => {
    // post_tokens is optional in the SDK's own typings, so this is a shape
    // that really turns up rather than a defensive invention.
    expect(compactionLine(boundary({ trigger: 'auto', pre_tokens: 148_000 }))?.text).toBe(
      'Context compacted at 148k'
    );
  });

  it('marks it even with no numbers at all', () => {
    // That a compaction HAPPENED is the fact worth showing. Saying nothing
    // because the detail is missing would leave the silence this exists to end.
    expect(compactionLine(boundary(undefined))?.text).toBe('Context compacted');
    expect(compactionLine(boundary({}))?.text).toBe('Context compacted');
    expect(compactionLine(boundary({ trigger: 'manual' }))?.text).toBe(
      'Context compacted by hand'
    );
  });

  it('treats an unusable figure as one that was not sent', () => {
    const line = compactionLine(
      boundary({
        trigger: 'auto',
        pre_tokens: Number.NaN,
        post_tokens: '32000',
        duration_ms: -1,
      })
    );
    expect(line?.text).toBe('Context compacted');
    expect(line?.title).not.toContain('It took');
  });

  it('drops a duration too short to be worth a clause', () => {
    const line = compactionLine(boundary({ trigger: 'auto', pre_tokens: 1000, duration_ms: 400 }));
    expect(line?.title).not.toContain('It took');
  });

  it('says a long compaction in minutes', () => {
    const line = compactionLine(boundary({ trigger: 'auto', pre_tokens: 1000, duration_ms: 92_000 }));
    expect(line?.title).toContain('It took 2m.');
  });

  it('ignores everything that is not a compaction boundary', () => {
    expect(compactionLine({ type: 'system', subtype: 'init' })).toBeUndefined();
    expect(compactionLine({ type: 'result', subtype: 'success' })).toBeUndefined();
    expect(compactionLine({ type: 'assistant' })).toBeUndefined();
    // The right subtype on the wrong frame type is not a boundary either.
    expect(compactionLine({ type: 'user', subtype: 'compact_boundary' })).toBeUndefined();
  });
});

/**
 * The frames that report a compaction WHILE it happens.
 *
 * The shapes below are the ones `scripts/probe-compaction-status.mjs` printed
 * off a real session on 2026-08-30, not the typings' idea of them.
 */
describe('a compaction as it runs', () => {
  const status = (fields: Record<string, unknown>) => ({
    type: 'system',
    subtype: 'status',
    ...fields,
  });

  it('starts when the CLI says it is compacting', () => {
    expect(compactionProgress(status({ status: 'compacting' }))).toEqual({ kind: 'started' });
  });

  it('ends with the reason when the fold did not happen', () => {
    expect(
      compactionProgress(
        status({ status: null, compact_result: 'failed', compact_error: 'Not enough messages to compact.' })
      )
    ).toEqual({ kind: 'failed', error: 'Not enough messages to compact.' });
  });

  it('ends without a reason when none was given', () => {
    expect(compactionProgress(status({ status: null, compact_result: 'failed' }))).toEqual({
      kind: 'failed',
      error: undefined,
    });
    expect(compactionProgress(status({ status: null, compact_result: 'success' }))).toEqual({
      kind: 'finished',
    });
  });

  it('ignores the status frame that rides every turn', () => {
    // `requesting` is on the same subtype and arrives at the top of each turn.
    // Reading it as a compaction would put the line on screen every time.
    expect(compactionProgress(status({ status: 'requesting' }))).toBeUndefined();
    expect(compactionProgress(status({ status: null }))).toBeUndefined();
    expect(compactionProgress({ type: 'system', subtype: 'init' })).toBeUndefined();
    expect(compactionProgress({ type: 'user', subtype: 'status', status: 'compacting' })).toBeUndefined();
  });
});

describe('the line a running compaction draws', () => {
  it('says the work is still going on, and a failure does not', () => {
    // The live strip's mascot squints for this. It used to be read off the
    // tone - a paint choice - which a restyle of either line would have broken
    // without a word; the line now states the fact itself.
    expect(compactingLine({ kind: 'started' })?.busy).toBe(true);
    expect(compactingLine({ kind: 'failed', error: 'Not enough messages to compact.' })?.busy).toBeUndefined();
  });
});
