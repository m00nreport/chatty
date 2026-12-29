import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  findWorkflowAgentTranscript,
  readWorkflowAgentChunk,
  workflowAgentFrames,
} from '../src/workflowAgentTranscript';
import { buildSessionView } from '../webview-ui/src/session/reducer';
import type { RawMessage } from '../webview-ui/src/session/types';

// Shapes trimmed from a real agent-<id>.jsonl: one content block per
// assistant row, the dispatch prompt as the first user row, results as user
// rows carrying tool_result blocks.
const PROMPT = { type: 'user', uuid: 'u0', isSidechain: true, message: { role: 'user', content: 'Review Task 1' } };
const THINK = {
  type: 'assistant',
  uuid: 'u1',
  isSidechain: true,
  message: { id: 'm1', role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'thinking', thinking: 'Look first.' }], usage: { input_tokens: 9 } },
};
const CALL = {
  type: 'assistant',
  uuid: 'u2',
  isSidechain: true,
  message: { id: 'm1', role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }] },
};
const RESULT = {
  type: 'user',
  uuid: 'u3',
  isSidechain: true,
  toolUseResult: { stdout: 'a\nb\n'.repeat(1000) },
  message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'a\nb\n'.repeat(1000), is_error: false }] },
};
const REMINDER = { type: 'user', uuid: 'u4', message: { role: 'user', content: [{ type: 'text', text: '<system-reminder>x</system-reminder>' }] } };
const line = (entry: unknown) => `${JSON.stringify(entry)}\n`;

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'wf-agent-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("finding a workflow agent's transcript", () => {
  it('looks under every run of the session, by agent id', async () => {
    mkdirSync(path.join(dir, 'workflows', 'wf_aaa'), { recursive: true });
    mkdirSync(path.join(dir, 'workflows', 'wf_bbb'), { recursive: true });
    const file = path.join(dir, 'workflows', 'wf_bbb', 'agent-a000000000000056f.jsonl');
    writeFileSync(file, '');
    expect(await findWorkflowAgentTranscript(dir, 'a000000000000056f')).toBe(file);
    expect(await findWorkflowAgentTranscript(dir, 'a000')).toBeUndefined();
  });

  it('refuses an id that could leave the directory', async () => {
    mkdirSync(path.join(dir, 'workflows', 'wf_aaa'), { recursive: true });
    writeFileSync(path.join(dir, 'agent-x.jsonl'), '');
    expect(await findWorkflowAgentTranscript(dir, '../../agent-x')).toBeUndefined();
    expect(await findWorkflowAgentTranscript(dir, 'a/b')).toBeUndefined();
    expect(await findWorkflowAgentTranscript(dir, '')).toBeUndefined();
  });

  it('finds nothing in a session that never ran a workflow', async () => {
    expect(await findWorkflowAgentTranscript(path.join(dir, 'missing'), 'a1')).toBeUndefined();
  });
});

describe("reading a workflow agent's transcript", () => {
  it('keeps what the fold draws, and drops the prompt, reminders and result bodies', () => {
    const frames = workflowAgentFrames([PROMPT, THINK, CALL, RESULT, REMINDER]) as RawMessage[];
    expect(frames.map((frame) => frame.uuid)).toEqual(['u1', 'u2', 'u3']);
    expect(JSON.stringify(frames)).not.toContain('a\\nb\\n');
    expect(frames[2]).not.toHaveProperty('toolUseResult');
    // The same rows the panel would draw for a subagent: a thought and a tool
    // call that has settled, and no user bubble.
    const view = buildSessionView(frames);
    expect(view.main.map((item) => item.kind)).toEqual(['thinking', 'tool']);
    expect(view.main[1]).toMatchObject({ kind: 'tool', status: 'done' });
  });

  it('carries how a thinking block arrived, which tells Claude talking from reasoning', () => {
    expect(workflowAgentFrames([{ ...THINK, thinkingDurationMs: 1, thinkingDisplay: 'summarized' }])[0]).toMatchObject({
      thinking_duration_ms: 1,
      thinking_display: 'summarized',
    });
  });

  it('reads on from where the last read stopped, complete lines only', async () => {
    const file = path.join(dir, 'agent-a1.jsonl');
    writeFileSync(file, line(PROMPT) + line(THINK) + JSON.stringify(CALL).slice(0, 20));
    const first = await readWorkflowAgentChunk(file, 0);
    expect(first.frames).toHaveLength(1);
    expect(first.reset).toBe(false);
    // The half-written line is not consumed, so the next read gets it whole.
    expect(first.next).toBe(Buffer.byteLength(line(PROMPT) + line(THINK)));

    writeFileSync(file, line(PROMPT) + line(THINK) + line(CALL));
    appendFileSync(file, line(RESULT));
    const second = await readWorkflowAgentChunk(file, first.next);
    expect((second.frames as RawMessage[]).map((frame) => frame.uuid)).toEqual(['u2', 'u3']);

    const idle = await readWorkflowAgentChunk(file, second.next);
    expect(idle).toEqual({ frames: [], next: second.next, reset: false });
  });

  it('starts again from the top when the file got shorter', async () => {
    const file = path.join(dir, 'agent-a1.jsonl');
    writeFileSync(file, line(THINK));
    const chunk = await readWorkflowAgentChunk(file, 1_000_000);
    expect(chunk.reset).toBe(true);
    expect(chunk.frames).toHaveLength(1);
  });
});
