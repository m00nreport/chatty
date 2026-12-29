import { describe, expect, it } from 'vitest';
import { withThinkingTags } from '../src/thinkingTags';

/** The SDK's replay drops the two fields that tell a progress update from reasoning. */
describe('withThinkingTags', () => {
  const row = { type: 'assistant', uuid: 'a', message: { id: 'msg_1', content: [{ type: 'thinking', thinking: 'Done.' }] } };

  it('puts the time and display of a thinking row back, under the names the live frame uses', () => {
    const [tagged] = withThinkingTags([row], [{ type: 'assistant', uuid: 'a', thinkingDurationMs: 2, thinkingDisplay: 'summarized' }]);
    expect(tagged).toEqual({ ...row, thinking_duration_ms: 2, thinking_display: 'summarized' });
  });

  it('leaves every other row the object it was', () => {
    const other = { type: 'user', uuid: 'b' };
    const rows = withThinkingTags([other, row], [{ type: 'assistant', uuid: 'a', thinkingDurationMs: 2 }, { type: 'user', uuid: 'b' }]);
    expect(rows[0]).toBe(other);
  });

  it('returns the same array when the file has no such row', () => {
    const rows = [row];
    expect(withThinkingTags(rows, [{ type: 'assistant', uuid: 'a' }])).toBe(rows);
  });
});
