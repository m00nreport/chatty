import { describe, it, expect } from 'vitest';
import { PATCH_KEY, withWritePatches, writePatchFrom } from '../src/writePatch';
import { buildSessionView } from '../webview-ui/src/session/reducer';
import { trimForMemory } from '../webview-ui/src/session/reducer/transcriptMemory';
import type { RawMessage } from '../webview-ui/src/session/types';

/**
 * A `Write` over an existing file is drawn from what its result says it
 * changed. Drawn from the call alone it was a whole new file: `+3689` for a
 * three-line change, which the owner took for a bug on 2026-11-21.
 */
const update = (structuredPatch: unknown, extra: Record<string, unknown> = {}) => ({
  type: 'update',
  filePath: '/work/limits.mjs',
  content: 'the whole new file',
  structuredPatch,
  originalFile: null,
  userModified: false,
  ...extra,
});
const HUNK = {
  oldStart: 4,
  oldLines: 3,
  newStart: 4,
  newLines: 6,
  lines: [' function partsFor(bytes) {', '-  return 1;', '+  if (bytes <= 0) {', '+    return 0;', '+  }', '+  return 2;', ' }'],
};

describe('what a Write result says it changed', () => {
  it('reads the lines, both counts and where the change landed', () => {
    expect(writePatchFrom(update([HUNK]))).toEqual({
      lines: [
        { kind: 'ctx', text: 'function partsFor(bytes) {' },
        { kind: 'del', text: '  return 1;' },
        { kind: 'add', text: '  if (bytes <= 0) {' },
        { kind: 'add', text: '    return 0;' },
        { kind: 'add', text: '  }' },
        { kind: 'add', text: '  return 2;' },
        { kind: 'ctx', text: '}' },
      ],
      added: 4,
      removed: 1,
      from: 5,
      to: 8,
    });
  });

  it('says how many unchanged lines lie between two hunks', () => {
    const second = { oldStart: 40, oldLines: 1, newStart: 43, newLines: 1, lines: ['-old', '+new'] };
    const patch = writePatchFrom(update([HUNK, second]));
    // The first hunk ends at old line 6, the second starts at 40.
    expect(patch?.lines[7]).toEqual({ kind: 'gap', count: 33 });
    expect(patch?.to).toBe(43);
  });

  it('places a pure deletion where the next line is', () => {
    const patch = writePatchFrom(update([{ oldStart: 10, oldLines: 2, newStart: 10, newLines: 1, lines: ['-gone', ' kept'] }]));
    expect(patch).toMatchObject({ added: 0, removed: 1, from: 10, to: 10 });
  });

  it('skips the marker a patch carries for a file with no final newline', () => {
    const patch = writePatchFrom(
      update([{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['-a', '\\ No newline at end of file', '+b'] }])
    );
    expect(patch?.lines).toEqual([
      { kind: 'del', text: 'a' },
      { kind: 'add', text: 'b' },
    ]);
  });

  it('leaves a new file alone: every line of it really is new', () => {
    expect(writePatchFrom({ ...update([]), type: 'create' })).toBeUndefined();
    expect(writePatchFrom({ ...update([HUNK]), type: 'create' })).toBeUndefined();
  });

  it("leaves an Edit's result alone: its row has both sides from the call", () => {
    expect(writePatchFrom({ filePath: '/a', oldString: 'x', newString: 'y', structuredPatch: [HUNK] })).toBeUndefined();
    expect(writePatchFrom(update([HUNK], { oldString: 'x' }))).toBeUndefined();
  });

  it('declines a patch as long as a rewrite, which would be kept for the whole session', () => {
    const lines = Array.from({ length: 1300 }, (_, n) => `+line ${n}`);
    expect(writePatchFrom(update([{ oldStart: 1, oldLines: 0, newStart: 1, newLines: 1300, lines }]))).toBeUndefined();
  });

  it('says nothing for anything that is not such a result', () => {
    for (const not of [undefined, null, 'ok', 42, {}, update('nope'), update([{ oldStart: 1 }]), update([{ ...HUNK, lines: [1] }])]) {
      expect(writePatchFrom(not)).toBeUndefined();
    }
  });
});

describe('the patch on a reopened session', () => {
  const replay = [
    { type: 'assistant', uuid: 'a1', message: { content: [] } },
    { type: 'user', uuid: 'u1', message: { content: [{ type: 'tool_result', tool_use_id: 't1' }] } },
    { type: 'user', uuid: 'u2', message: { content: [{ type: 'tool_result', tool_use_id: 't2' }] } },
  ];

  it('puts it back on the result row it belongs to, by uuid', () => {
    // `getSessionMessages` returns the block and not the sidecar beside it.
    const entries = [
      { type: 'user', uuid: 'u2', toolUseResult: update([HUNK]) },
      { type: 'user', uuid: 'u1', toolUseResult: { stdout: 'ok' } },
      { type: 'assistant', uuid: 'a1' },
    ];
    const rows = withWritePatches(replay, entries) as Array<Record<string, unknown>>;
    expect(rows[2][PATCH_KEY]).toMatchObject({ added: 4, removed: 1 });
    expect(rows[1]).toBe(replay[1]);
    expect(rows[0]).toBe(replay[0]);
  });

  it('hands the same array back when no row has one', () => {
    expect(withWritePatches(replay, [{ type: 'user', uuid: 'u1', toolUseResult: { stdout: 'ok' } }])).toBe(replay);
  });
});

describe('the row a Write over an existing file draws', () => {
  const call: RawMessage = {
    type: 'assistant',
    parent_tool_use_id: null,
    message: {
      content: [
        { type: 'tool_use', id: 't1', name: 'Write', input: { file_path: '/work/limits.mjs', content: 'a\nb\nc\nd\ne\nf\ng\nh\ni\n' } },
      ],
    },
  } as RawMessage;
  const result = (extra: Record<string, unknown>): RawMessage =>
    ({
      type: 'user',
      parent_tool_use_id: null,
      message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] },
      ...extra,
    }) as RawMessage;
  const rowOf = (messages: RawMessage[]) => {
    const row = buildSessionView(messages).main.find((item) => item.kind === 'edit');
    if (row?.kind !== 'edit') {
      throw new Error('no edit row');
    }
    return row;
  };

  it('counts every line as added until the result arrives', () => {
    const row = rowOf([call]);
    expect(row).toMatchObject({ whole: true, added: 9 });
    expect(row.patch).toBeUndefined();
  });

  it('is redrawn from the live result, after the trim has thrown the sidecar away', () => {
    const trimmed = trimForMemory(result({ tool_use_result: update([HUNK]) }));
    // The megabytes go and the few lines stay.
    expect(trimmed.tool_use_result).toBeUndefined();
    const row = rowOf([call, trimmed]);
    expect(row).toMatchObject({ added: 4, removed: 1, patch: { from: 5, to: 8 }, status: 'done' });
    expect(row.lines).toHaveLength(7);
    // Still whole for what that decides: the call holds no old text to
    // locate the edit by or to put back.
    expect(row.whole).toBe(true);
  });

  it('is redrawn the same from a replayed row, which carries only the distilled key', () => {
    const [, replayed] = withWritePatches(
      [call, { ...result({}), uuid: 'u1' }],
      [{ type: 'user', uuid: 'u1', toolUseResult: update([HUNK]) }]
    ) as RawMessage[];
    expect(rowOf([call, trimForMemory(replayed)])).toMatchObject({ added: 4, removed: 1, patch: { from: 5, to: 8 } });
  });

  it("reads a subagent's replayed row, which carries the sidecar under its stored name", () => {
    // Those rows come raw off the subagent's own transcript, not through the
    // host's restore, and there the key is `toolUseResult`.
    const raw = trimForMemory(result({ toolUseResult: update([HUNK]) }));
    expect(raw.toolUseResult).toBeUndefined();
    expect(rowOf([call, raw])).toMatchObject({ added: 4, removed: 1, patch: { from: 5, to: 8 } });
  });

  it('stays written whole for a new file, and for a result that failed', () => {
    const created = rowOf([call, result({ tool_use_result: { ...update([]), type: 'create' } })]);
    expect(created.added).toBe(9);
    expect(created.patch).toBeUndefined();
    const failed = {
      ...result({ tool_use_result: update([HUNK]) }),
      message: { content: [{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: 'denied' }] },
    } as RawMessage;
    const refused = rowOf([call, failed]);
    expect(refused).toMatchObject({ added: 9, status: 'error' });
    expect(refused.patch).toBeUndefined();
  });

  it('does not guess when one message reports two calls', () => {
    // The sidecar is one per message and does not say which call it is for.
    const two = {
      ...result({ tool_use_result: update([HUNK]) }),
      message: {
        content: [
          { type: 'tool_result', tool_use_id: 't1', content: 'ok' },
          { type: 'tool_result', tool_use_id: 't9', content: 'ok' },
        ],
      },
    } as RawMessage;
    const row = rowOf([call, two]);
    expect(row.added).toBe(9);
    expect(row.patch).toBeUndefined();
  });

  it("leaves an Edit's row to its own diff", () => {
    const edit = {
      type: 'assistant',
      parent_tool_use_id: null,
      message: { content: [{ type: 'tool_use', id: 'an-edit', name: 'Edit', input: { file_path: '/work/a.mjs', old_string: 'x', new_string: 'y' } }] },
    } as RawMessage;
    // Its own id: a call's diff is cached by id, and `t1` above was a Write.
    const answered = {
      ...result({ [PATCH_KEY]: writePatchFrom(update([HUNK])) }),
      message: { content: [{ type: 'tool_result', tool_use_id: 'an-edit', content: 'ok' }] },
    } as RawMessage;
    const row = rowOf([edit, answered]);
    expect(row).toMatchObject({ whole: false, added: 1, removed: 1 });
    expect(row.patch).toBeUndefined();
  });
});
