import { describe, it, expect } from 'vitest';
import { slimRow } from '../src/oversizeTranscript';
import { writePatchFrom } from '../src/writePatch';

/** What a transcript past the one-string limit gives up, and what it must not. */

const write = (content: string) => ({
  type: 'assistant',
  uuid: 'a1',
  message: {
    role: 'assistant',
    content: [
      { type: 'text', text: 'x'.repeat(300_000) },
      { type: 'tool_use', id: 't1', name: 'Write', input: { file_path: '/repo/shot.b64', content } },
    ],
  },
});
const written = (row: unknown): string =>
  ((row as ReturnType<typeof write>).message.content[1] as { input: { content: string } }).input.content;

describe('slimRow', () => {
  it('cuts the body of a huge Write, says how much went, and leaves the reply alone', () => {
    const row = slimRow(write('A'.repeat(1_700_000)));
    expect(written(row).length).toBeLessThan(201_000);
    expect(written(row)).toContain('[1500000 more characters]');
    expect((row as ReturnType<typeof write>).message.content[0]).toEqual({ type: 'text', text: 'x'.repeat(300_000) });
  });

  it('leaves an ordinary Write as it was', () => {
    expect(slimRow(write('one\ntwo\n'))).toEqual(write('one\ntwo\n'));
  });

  it('drops a tool result sidecar nobody reads', () => {
    const row = { type: 'user', uuid: 'u1', message: { content: [] }, toolUseResult: { stdout: 'a lot' } };
    expect(slimRow(row)).toEqual({ type: 'user', uuid: 'u1', message: { content: [] } });
  });

  const overwrite = (before: string, after: string) => ({
    type: 'user',
    uuid: 'u1',
    toolUseResult: {
      type: 'update',
      content: after,
      originalFile: before,
      structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: [`-${before}`, `+${after}`] }],
    },
  });

  it('keeps the patch an overwriting Write is drawn from, and not the two files beside it', () => {
    const patch = writePatchFrom(overwrite('old', 'new').toolUseResult);
    expect(patch).toBeDefined();
    const slim = slimRow(overwrite('old', 'new')) as { toolUseResult: unknown };
    expect(writePatchFrom(slim.toolUseResult)).toEqual(patch);
    expect(slim.toolUseResult).not.toHaveProperty('originalFile');
  });

  it('drops a patch that is itself huge, however few lines it has', () => {
    expect(slimRow(overwrite('A'.repeat(150_000), 'B'.repeat(150_000)))).toEqual({ type: 'user', uuid: 'u1' });
  });

  it('takes the pictures out of a tool result and keeps its text and its id', () => {
    const picture = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'A'.repeat(9) } };
    const row = (content: unknown[]) => ({
      type: 'user',
      message: { content: [{ type: 'tool_result', tool_use_id: 't1', content }, picture] },
    });
    // The second one is a picture the user attached, which the panel does draw.
    expect(slimRow(row([{ type: 'text', text: 'said' }, picture]))).toEqual(
      row([{ type: 'text', text: 'said' }, { type: 'text', text: '[image]' }])
    );
  });

  it('does the same to the content a Code Mode call keeps beside its message', () => {
    const result = (content: unknown) => [{ type: 'tool_result', tool_use_id: 't1', content }];
    const row = (content: unknown) => ({ type: 'user', message: { content: result('') }, hostContent: result(content) });
    expect(slimRow(row([{ type: 'image', source: { type: 'base64', data: 'A' } }]))).toEqual(
      row([{ type: 'text', text: '[image]' }])
    );
  });

  it('passes through a row that is not an object', () => {
    expect(slimRow(null)).toBeNull();
    expect(slimRow('x')).toBe('x');
  });
});
