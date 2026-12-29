import { describe, expect, it } from 'vitest';
import {
  agentCallsFrom,
  attachSubagents,
  callIdOf,
  promptOf,
  subagentMessages,
} from '../src/subagentHistory';

const dispatch = (id: string, prompt: string, name = 'Agent') => ({
  type: 'assistant',
  parent_tool_use_id: null,
  message: {
    content: [{ type: 'tool_use', id, name, input: { prompt, description: 'do it' } }],
  },
});

const said = (text: string) => ({
  type: 'assistant',
  message: { content: [{ type: 'text', text }] },
});

const asked = (prompt: string) => ({ type: 'user', message: { content: prompt } });

const result = (toolUseId: string) => ({
  type: 'user',
  message: { content: [{ type: 'tool_result', tool_use_id: toolUseId, content: 'ok' }] },
});

describe('agentCallsFrom', () => {
  it('finds the call and where it was made', () => {
    const calls = agentCallsFrom([
      { type: 'user', message: { content: 'go' } },
      dispatch('t1', 'map the packages'),
    ]);
    expect(calls).toEqual([{ toolUseId: 't1', prompt: 'map the packages', at: 1 }]);
  });

  it('reads the older Task name too', () => {
    expect(agentCallsFrom([dispatch('t1', 'p', 'Task')])).toHaveLength(1);
  });

  it('ignores every other tool', () => {
    expect(agentCallsFrom([dispatch('t1', 'p', 'Bash')])).toEqual([]);
  });

  it('ignores a call with no prompt to match on', () => {
    expect(
      agentCallsFrom([
        { type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'Agent', input: {} }] } },
      ])
    ).toEqual([]);
  });

  it('is unmoved by rubbish', () => {
    expect(agentCallsFrom([undefined, null, 7, 'x', {}, { type: 'assistant' }])).toEqual([]);
  });
});

describe('promptOf', () => {
  it('takes the first user message', () => {
    expect(promptOf([asked('  do the thing  '), said('working')])).toBe('do the thing');
  });

  it('reads past an image to the text block', () => {
    expect(
      promptOf([
        {
          type: 'user',
          message: {
            content: [
              { type: 'image', source: { data: 'x' } },
              { type: 'text', text: 'do the thing' },
            ],
          },
        },
      ])
    ).toBe('do the thing');
  });

  it('gives nothing for a transcript that opens on anything else', () => {
    expect(promptOf([said('hello')])).toBe('');
    expect(promptOf([])).toBe('');
  });
});

describe('subagentMessages', () => {
  it('keeps what the agent said, under the call that started it', () => {
    const out = subagentMessages([asked('go'), said('found it')], 't1');
    expect(out).toEqual([
      { type: 'assistant', message: { content: [{ type: 'text', text: 'found it' }] }, parent_tool_use_id: 't1' },
    ]);
  });

  it('keeps a tool_result, because that is what settles a tool row', () => {
    const out = subagentMessages([asked('go'), result('inner')], 't1');
    expect(out).toHaveLength(1);
    expect((out[0] as { parent_tool_use_id: string }).parent_tool_use_id).toBe('t1');
  });

  it('drops a plain-text user message, which would draw as if someone typed', () => {
    expect(subagentMessages([asked('go'), asked('a reminder')], 't1')).toEqual([]);
  });

  // The file and the stream name these two differently, and the fold reads
  // the stream's: they tell Claude talking from Claude reasoning.
  it('carries how a thinking block arrived, under the names the stream uses', () => {
    const entry = { ...said('found it'), thinkingDurationMs: 1, thinkingDisplay: 'summarized' };
    expect(subagentMessages([entry], 't1')[0]).toMatchObject({ thinking_duration_ms: 1, thinking_display: 'summarized' });
  });

  it('drops frames that are neither', () => {
    expect(subagentMessages([{ type: 'system', subtype: 'init' }], 't1')).toEqual([]);
  });
});

describe('attachSubagents', () => {
  it('puts the output back where the agent was dispatched', () => {
    const messages = [
      { type: 'user', message: { content: 'go' } },
      dispatch('t1', 'map the packages'),
      said('done'),
    ];
    const out = attachSubagents(messages, [
      { entries: [asked('map the packages'), said('there are six')] },
    ]);
    expect(out).toHaveLength(4);
    expect(out[2]).toMatchObject({ parent_tool_use_id: 't1' });
    // The reply that followed the dispatch is still after it.
    expect(out[3]).toBe(messages[2]);
  });

  it('matches each transcript to its own call, not to the first one', () => {
    const messages = [dispatch('t1', 'first job'), dispatch('t2', 'second job')];
    const out = attachSubagents(messages, [
      { entries: [asked('second job'), said('B')] },
      { entries: [asked('first job'), said('A')] },
    ]);
    const parents = out
      .filter((m) => (m as { parent_tool_use_id?: string }).parent_tool_use_id)
      .map((m) => [
        (m as { parent_tool_use_id: string }).parent_tool_use_id,
        ((m as { message: { content: { text: string }[] } }).message.content[0]).text,
      ]);
    expect(parents).toEqual([
      ['t1', 'A'],
      ['t2', 'B'],
    ]);
  });

  it('gives two agents sent the same prompt one transcript each', () => {
    const messages = [dispatch('t1', 'same job'), dispatch('t2', 'same job')];
    const out = attachSubagents(messages, [
      { entries: [asked('same job'), said('A')] },
      { entries: [asked('same job'), said('B')] },
    ]);
    const parents = new Set(
      out
        .filter((m) => (m as { parent_tool_use_id?: string }).parent_tool_use_id)
        .map((m) => (m as { parent_tool_use_id: string }).parent_tool_use_id)
    );
    expect(parents).toEqual(new Set(['t1', 't2']));
  });

  it('fills an agent that dispatched an agent of its own', () => {
    const messages = [dispatch('t1', 'outer job')];
    const out = attachSubagents(messages, [
      { entries: [asked('outer job'), dispatch('t2', 'inner job')] },
      { entries: [asked('inner job'), said('inner answer')] },
    ]);
    const inner = out.find(
      (m) => (m as { parent_tool_use_id?: string }).parent_tool_use_id === 't2'
    );
    expect(inner).toBeDefined();
  });

  it('leaves a transcript that matches nothing out, rather than guessing', () => {
    const messages = [dispatch('t1', 'a job')];
    const out = attachSubagents(messages, [{ entries: [asked('some other job'), said('x')] }]);
    expect(out).toEqual(messages);
  });

  it('leaves the conversation alone when there is nothing to attach', () => {
    const messages = [{ type: 'user', message: { content: 'go' } }];
    expect(attachSubagents(messages, [])).toEqual(messages);
    expect(attachSubagents(messages, [{ entries: [] }])).toEqual(messages);
  });

  it('does not attach the same transcript twice', () => {
    const messages = [dispatch('t1', 'a job')];
    const out = attachSubagents(messages, [{ entries: [asked('a job'), said('once')] }]);
    const said_once = out.filter(
      (m) => (m as { parent_tool_use_id?: string }).parent_tool_use_id === 't1'
    );
    expect(said_once).toHaveLength(1);
  });

  it('pairs by the id the transcript names, over a prompt another call shares', () => {
    const messages = [dispatch('t1', 'same job'), dispatch('t2', 'same job')];
    const out = attachSubagents(messages, [
      { entries: [asked('same job'), said('B'), metadata('t2')] },
    ]);
    const attached = out.filter((m) => (m as { parent_tool_use_id?: string }).parent_tool_use_id);
    expect(attached).toEqual([expect.objectContaining({ parent_tool_use_id: 't2' })]);
  });

  it('waits for a nested call its id names, rather than taking a shared prompt early', () => {
    const messages = [dispatch('t1', 'same job'), dispatch('t2', 'outer job')];
    const out = attachSubagents(messages, [
      { entries: [asked('outer job'), dispatch('t3', 'same job')] },
      // Names t3, which only exists once the outer transcript is attached.
      { entries: [asked('same job'), said('inner'), metadata('t3')] },
    ]);
    const inner = out.find((m) => JSON.stringify(m).includes('"inner"'));
    expect(inner).toMatchObject({ parent_tool_use_id: 't3' });
  });
});

/**
 * A fork subagent's transcript, in the shape CLI 2.1.302 wrote on 2026-10-18
 * (`scripts/probe-fork-subagent.mjs`, trimmed to the fields read here). It
 * does not open on the prompt: first a reference to the parent's history,
 * then a copy of the Agent call that started it with its "started" result,
 * and the prompt only inside the boilerplate after that. What names the call
 * is the `agent_metadata` row the SDK hands over from `<agent>.meta.json`.
 */
const FORK = 'toolu_example52';

function metadata(toolUseId: string, extra: Record<string, unknown> = {}) {
  return { type: 'agent_metadata', toolUseId, ...extra };
}

function forkTranscript(): unknown[] {
  return [
    { type: 'fork-context-ref', agentId: 'a000000000000053f', contextLength: 20 },
    {
      type: 'assistant',
      message: {
        content: [
          { type: 'tool_use', id: FORK, name: 'Agent', input: { subagent_type: 'fork', prompt: 'count the lines' } },
        ],
      },
    },
    {
      type: 'user',
      message: {
        content: [
          { type: 'tool_result', tool_use_id: FORK, content: [{ type: 'text', text: 'Fork started' }] },
          { type: 'text', text: '<fork-boilerplate>\nYou are a worker fork.\n</fork-boilerplate>\n\nYour directive: count the lines' },
        ],
      },
    },
    {
      type: 'assistant',
      message: { content: [{ type: 'tool_use', id: 'toolu_bash', name: 'Bash', input: { command: 'wc -l notes.txt' } }] },
    },
    result('toolu_bash'),
    said('3'),
    metadata(FORK, { agentType: 'fork', isFork: true }),
  ];
}

describe('a fork subagent', () => {
  it('names its call through the metadata row', () => {
    expect(callIdOf(forkTranscript())).toBe(FORK);
    expect(callIdOf([asked('go'), said('x')])).toBe('');
  });

  it('comes back under the call that started it, though it does not open on the prompt', () => {
    const messages = [
      { type: 'user', message: { content: 'go' } },
      {
        type: 'assistant',
        parent_tool_use_id: null,
        message: {
          content: [
            { type: 'tool_use', id: FORK, name: 'Agent', input: { subagent_type: 'fork', prompt: 'count the lines' } },
          ],
        },
      },
    ];
    const out = attachSubagents(messages, [{ entries: forkTranscript() }]);
    const attached = out.slice(2) as { parent_tool_use_id: string; message: { content: { type: string; name?: string }[] } }[];
    expect(attached.every((m) => m.parent_tool_use_id === FORK)).toBe(true);
    // Its own work only: the Bash call, its result, and the answer. The copy
    // of the parent's Agent call and its "Fork started" result are the
    // parent's rows, and kept they would draw an Agent row inside its own box.
    expect(attached.map((m) => m.message.content[0].name ?? m.message.content[0].type)).toEqual([
      'Bash',
      'tool_result',
      'text',
    ]);
  });
});
