import { describe, it, expect } from 'vitest';
import {
  describeMemoryRecall,
  memoryBasename,
  memoryProse,
  memoryRecallLine,
} from '../webview-ui/src/session/memoryRecall';

const recall = (mode: unknown, memories: unknown) => ({
  type: 'system',
  subtype: 'memory_recall',
  mode,
  memories,
});

describe('memoryRecallLine', () => {
  it('carries mode and memories through for a select recall', () => {
    const line = memoryRecallLine(
      recall('select', [
        { path: '/home/user/.claude/memory/user_role.md', scope: 'personal' },
        { path: '/home/user/.claude/memory/team_convention.md', scope: 'team', content: 'Ship on Fridays.' },
      ])
    );
    expect(line?.mode).toBe('select');
    expect(line?.memories).toEqual([
      { path: '/home/user/.claude/memory/user_role.md', scope: 'personal', content: undefined },
      {
        path: '/home/user/.claude/memory/team_convention.md',
        scope: 'team',
        content: 'Ship on Fridays.',
      },
    ]);
  });

  it('carries a synthesize recall, sentinel path and all', () => {
    const line = memoryRecallLine(
      recall('synthesize', [
        {
          path: '<synthesis:/home/user/.claude/memory>',
          scope: 'personal',
          content: 'A distilled paragraph.',
        },
      ])
    );
    expect(line?.mode).toBe('synthesize');
    expect(line?.memories).toEqual([
      {
        path: '<synthesis:/home/user/.claude/memory>',
        scope: 'personal',
        content: 'A distilled paragraph.',
      },
    ]);
  });

  it('ignores everything that is not a memory recall', () => {
    expect(memoryRecallLine({ type: 'system', subtype: 'init' })).toBeUndefined();
    expect(memoryRecallLine({ type: 'result', subtype: 'success' })).toBeUndefined();
    expect(memoryRecallLine({ type: 'assistant' })).toBeUndefined();
    // The right subtype on the wrong frame type is not a recall either.
    expect(memoryRecallLine({ type: 'user', subtype: 'memory_recall' })).toBeUndefined();
  });

  it('rejects a mode outside the two the SDK documents', () => {
    expect(memoryRecallLine(recall('summarize', [{ path: 'x', scope: 'personal' }]))).toBeUndefined();
    expect(memoryRecallLine(recall(undefined, [{ path: 'x', scope: 'personal' }]))).toBeUndefined();
  });

  it('drops a memory entry missing a usable path or scope, keeping the rest', () => {
    const line = memoryRecallLine(
      recall('select', [
        { path: '', scope: 'personal' },
        { scope: 'personal' },
        { path: '/keep/this.md', scope: 'nonsense' },
        { path: '/keep/this.md', scope: 'team' },
      ])
    );
    expect(line?.memories).toEqual([{ path: '/keep/this.md', scope: 'team', content: undefined }]);
  });

  it('treats non-string content as absent rather than rendering it', () => {
    const line = memoryRecallLine(
      recall('select', [{ path: '/keep/this.md', scope: 'personal', content: 42 }])
    );
    expect(line?.memories[0]?.content).toBeUndefined();
  });

  it('is undefined when memories is missing or not an array', () => {
    expect(memoryRecallLine(recall('select', undefined))).toBeUndefined();
    expect(memoryRecallLine(recall('select', 'nope'))).toBeUndefined();
  });

  it('is undefined once every entry turns out unusable', () => {
    expect(memoryRecallLine(recall('select', [{ path: '', scope: 'personal' }]))).toBeUndefined();
    expect(memoryRecallLine(recall('select', []))).toBeUndefined();
  });
});

describe('memoryBasename', () => {
  it('takes the last segment of a real path, either slash style', () => {
    expect(memoryBasename('/home/user/.claude/memory/user_role.md')).toBe('user_role.md');
    expect(memoryBasename('C:\\Users\\user\\.claude\\memory\\user_role.md')).toBe('user_role.md');
  });

  it('names a synthesis sentinel by what it is, not its wire format', () => {
    expect(memoryBasename('<synthesis:/home/user/.claude/memory>')).toBe('Synthesized summary');
  });

  it('drops bidi controls from the name it draws', () => {
    expect(memoryBasename('/home/u/.claude/memory/a\u202Edm.txt')).toBe('adm.txt');
  });

  it('falls back to the whole string when there is no segment to take', () => {
    expect(memoryBasename('just-a-name')).toBe('just-a-name');
  });
});

describe('describeMemoryRecall', () => {
  it('lists the recalled files by name for a select recall', () => {
    const text = describeMemoryRecall({
      mode: 'select',
      memories: [
        { path: '/a/user_role.md', scope: 'personal' },
        { path: '/a/feedback_testing.md', scope: 'personal' },
      ],
    });
    expect(text).toBe('user_role.md, feedback_testing.md');
  });

  it('names a synthesize recall by what it is rather than its sentinel path', () => {
    const text = describeMemoryRecall({
      mode: 'synthesize',
      memories: [{ path: '<synthesis:/a>', scope: 'personal', content: 'A paragraph.' }],
    });
    expect(text).toBe('Synthesized summary');
  });
});

describe('memoryProse', () => {
  it('drops the front matter and keeps the Markdown below it', () => {
    const file = '---\nname: a\ndescription: "b"\nmetadata:\n  type: project\n---\n\n**Bold** and `code`.\n';
    expect(memoryProse(file)).toBe('**Bold** and `code`.\n');
  });

  it('handles CRLF files, which is what this machine writes', () => {
    expect(memoryProse('---\r\nname: a\r\n---\r\nBody\r\n')).toBe('Body\r\n');
  });

  it('leaves a body with no front matter alone', () => {
    expect(memoryProse('Just prose.\n\n---\n\nA rule above.')).toBe('Just prose.\n\n---\n\nA rule above.');
  });

  it('closes on a fence line, not on a dash run inside a value', () => {
    const file = '---\nname: a\ndescription: x\n---- not a fence\n---\nBody';
    expect(memoryProse(file)).toBe('Body');
  });

  it('takes an empty front matter too', () => {
    expect(memoryProse('---\n---\nBody')).toBe('Body');
  });
});
