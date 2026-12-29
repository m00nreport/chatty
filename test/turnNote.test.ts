import { describe, it, expect } from 'vitest';
import { buildSessionView } from '../webview-ui/src/session/reducer';
import { turnNote } from '../webview-ui/src/session/turnNote';

describe('the line a finished turn leaves behind', () => {
  it('marks a turn that finished normally', () => {
    expect(turnNote({ subtype: 'success', duration_ms: 74_000 })).toBe('Done in 1m 14s');
  });

  it('names why a turn stopped, in words rather than an error code', () => {
    expect(turnNote({ subtype: 'error_during_execution', duration_ms: 12_000 })).toBe(
      'Interrupted after 12s'
    );
    expect(turnNote({ subtype: 'error_max_budget_usd', duration_ms: 1000 })).toBe(
      'Stopped at the spend limit after 1s'
    );
  });

  it('shows a reason it has never seen rather than inventing one for it', () => {
    // A friendly phrase guessed for an unknown code would hide what happened.
    expect(turnNote({ subtype: 'error_brand_new_thing', duration_ms: 1000 })).toBe(
      'Stopped: error_brand_new_thing after 1s'
    );
  });

  it('still says something when the frame carries no duration', () => {
    expect(turnNote({ subtype: 'success' })).toBe('Done');
    expect(turnNote({ subtype: 'error_during_execution' })).toBe('Interrupted');
    expect(turnNote({ subtype: 'success', duration_ms: 'soon' })).toBe('Done');
  });

  describe('a session that was refused before it ran', () => {
    // The keys of the frame CLI 2.1.318 wrote for a `.claude.json` that is not
    // valid JSON, captured 2026-11-05. It is the subtype a Stop ends with too,
    // so `startup_failure_reason` is the only thing telling the two apart.
    const refused = {
      type: 'result',
      subtype: 'error_during_execution',
      duration_ms: 3,
      duration_api_ms: 0,
      is_error: true,
      num_turns: 0,
      total_cost_usd: 0,
      errors: ['Configuration error in C:/somewhere/.claude.json'],
      startup_failure_reason: 'config_file_invalid',
    };

    it('says it could not start rather than that it was interrupted', () => {
      expect(turnNote(refused)).toBe('Could not start');
    });

    it('goes by the field, so a reason added later reads the same', () => {
      expect(turnNote({ ...refused, startup_failure_reason: 'a_reason_not_invented_yet' })).toBe(
        'Could not start'
      );
    });

    it('leaves a turn with no reason on it as the Stop it is', () => {
      const { startup_failure_reason: _reason, ...stopped } = refused;
      expect(turnNote({ ...stopped, duration_ms: 12_000 })).toBe('Interrupted after 12s');
      expect(turnNote({ ...stopped, startup_failure_reason: 42 })).toBe('Interrupted after <1s');
      expect(turnNote({ ...stopped, startup_failure_reason: '' })).toBe('Interrupted after <1s');
    });

    it('reaches the transcript through the fold', () => {
      expect(buildSessionView([refused]).main).toEqual([
        expect.objectContaining({ kind: 'note', text: 'Could not start' }),
      ]);
    });
  });

  it('has nothing to say about a frame that is not a result', () => {
    expect(turnNote({})).toBeUndefined();
    expect(turnNote({ subtype: 42 })).toBeUndefined();
    expect(turnNote({ subtype: '' })).toBeUndefined();
  });

  it('leaves the cost out, because that has its own switch', () => {
    // Repeating it here would show it to someone who turned "Cost" off.
    const note = turnNote({ subtype: 'success', duration_ms: 1000, total_cost_usd: 0.34 });
    expect(note).not.toContain('0.34');
    expect(note).not.toContain('$');
  });
});
