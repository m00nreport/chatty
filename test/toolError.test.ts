import { describe, it, expect } from 'vitest';
import { toolError } from '../webview-ui/src/session/toolError';
import { buildSessionView, trimForMemory } from '../webview-ui/src/session/reducer';
import type { RawMessage } from '../webview-ui/src/session/types';

describe('toolError', () => {
  it('reads both shapes a result comes in, without the CLI own wrapper', () => {
    const said = 'File has not been read yet. Read it first before writing to it.';
    expect(toolError(`<tool_use_error>${said}</tool_use_error>`)).toBe(said);
    expect(toolError([{ type: 'text', text: said }])).toBe(said);
  });

  it('says nothing when there is nothing to say, and little when there is a lot', () => {
    expect(toolError(undefined)).toBeUndefined();
    expect(toolError('  ')).toBeUndefined();
    expect(toolError('x'.repeat(100_000))!.length).toBeLessThan(500);
  });
});

describe('an edit that was not made', () => {
  const call: RawMessage = {
    type: 'assistant',
    parent_tool_use_id: null,
    message: {
      content: [{ type: 'tool_use', id: 'e1', name: 'Edit', input: { file_path: 'a.ts', old_string: 'a', new_string: 'b' } }],
    },
  };
  const refused: RawMessage = {
    type: 'user',
    parent_tool_use_id: null,
    message: { content: [{ type: 'tool_result', tool_use_id: 'e1', is_error: true, content: 'String to replace not found in file.' }] },
  };

  it('carries the reason, live and reopened alike', () => {
    // Live, the result is trimmed on arrival; a stored one is read whole.
    for (const result of [trimForMemory(refused), refused]) {
      expect(buildSessionView([call, result]).main[0]).toMatchObject({
        kind: 'edit',
        status: 'error',
        error: 'String to replace not found in file.',
      });
    }
  });

  it('is not marked when it was made', () => {
    const made = { ...refused, message: { content: [{ type: 'tool_result', tool_use_id: 'e1', content: 'ok' }] } };
    expect(buildSessionView([call, trimForMemory(made)]).main[0]).not.toHaveProperty('error');
  });
});
