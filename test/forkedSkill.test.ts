import { describe, it, expect } from 'vitest';
import {
  forkAnchorFrame,
  forkAnchorId,
  forkFrames,
  forkResultFrame,
  skillOf,
} from '../src/forkedSkill';
import { buildSessionView } from '../webview-ui/src/session/reducer';
import type { RawMessage } from '../webview-ui/src/session/types';

/**
 * The entries are copied from a real fork transcript rather than invented -
 * `scripts/probe-skill-fork.mjs` wrote them, and the field names here
 * (`attributionSkill`, `isMeta`, `isSidechain`, `agentId`) are that file's,
 * not this repo's.
 */
const META = {
  type: 'user',
  isSidechain: true,
  agentId: 'a000000000000049f',
  isMeta: true,
  message: {
    role: 'user',
    content: 'Base directory for this skill: C:\\repo\\.claude\\skills\\forkquiet\n\n# Quiet...',
  },
};

const ATTACHMENT = {
  type: 'attachment',
  isSidechain: true,
  agentId: 'a000000000000049f',
  attachment: { type: 'queued_command' },
};

const THINKING = {
  type: 'assistant',
  agentId: 'a000000000000049f',
  attributionSkill: 'code-review',
  message: { role: 'assistant', content: [{ type: 'thinking', thinking: 'looking' }] },
};

const CALL = {
  type: 'assistant',
  agentId: 'a000000000000049f',
  attributionSkill: 'code-review',
  message: {
    role: 'assistant',
    content: [{ type: 'tool_use', id: 'toolu_01a', name: 'Read', input: { file_path: 'a.ts' } }],
  },
};

const RESULT = {
  type: 'user',
  agentId: 'a000000000000049f',
  message: {
    role: 'user',
    content: [{ type: 'tool_result', tool_use_id: 'toolu_01a', content: 'ok' }],
  },
};

describe('skillOf', () => {
  it('reads the skill name off attributionSkill', () => {
    expect(skillOf([META, ATTACHMENT, THINKING])).toBe('code-review');
  });

  it('says nothing for an ordinary Task subagent transcript', () => {
    // Those already arrive on the stream and must not be drawn a second time.
    expect(skillOf([{ type: 'assistant', message: { content: [] } }])).toBeUndefined();
  });

  it('says nothing for a Task subagent that merely ran while a skill was active', () => {
    // The case that would have doubled most of this machine's subagents: 94 of
    // 339 real transcripts carry `attributionSkill` and are NOT forks. They
    // open with the prompt the model wrote, not with the skill's own document,
    // so the first entry is not meta - which is the only thing telling them
    // apart. Shape copied from a real `simplify` subagent transcript.
    const subagent = [
      {
        type: 'user',
        isSidechain: true,
        message: { role: 'user', content: 'You are reviewing a diff in the repo at c:/repo...' },
      },
      {
        type: 'assistant',
        attributionSkill: 'simplify',
        message: { role: 'assistant', content: [{ type: 'text', text: 'looking' }] },
      },
    ];
    expect(skillOf(subagent)).toBeUndefined();
  });

  it('needs the attribution too, not just a meta opening', () => {
    expect(
      skillOf([
        { type: 'user', isMeta: true, message: { role: 'user', content: 'something' } },
        { type: 'assistant', message: { role: 'assistant', content: [] } },
      ])
    ).toBeUndefined();
  });
});

describe('forkFrames', () => {
  const entries = [META, ATTACHMENT, THINKING, CALL, RESULT];

  it('drops the skill document the fork was handed as its prompt', () => {
    const frames = forkFrames(entries, 'a1', 0) as RawMessage[];
    expect(frames.every((frame) => !JSON.stringify(frame).includes('Base directory'))).toBe(true);
  });

  it('nests every conversational entry under the anchor', () => {
    const frames = forkFrames(entries, 'a1', 0) as RawMessage[];
    expect(frames).toHaveLength(3);
    expect(frames.every((frame) => frame.parent_tool_use_id === forkAnchorId('a1'))).toBe(true);
    expect(frames.map((frame) => frame.type)).toEqual(['assistant', 'assistant', 'user']);
  });

  it('forwards only what is new, so a tick does not repeat the box', () => {
    expect(forkFrames(entries, 'a1', 3)).toHaveLength(2);
    expect(forkFrames(entries, 'a1', entries.length)).toEqual([]);
  });

  // What the fold tells Claude's words to the user from reasoning by: a second
  // thinking block of one response, or one that arrived whole.
  it('draws a progress update as text, as the stream would', () => {
    const said = (thinking: string) => ({
      type: 'assistant',
      thinkingDurationMs: 1,
      message: { id: 'msg_1', role: 'assistant', content: [{ type: 'thinking', thinking }] },
    });
    const frames = forkFrames([said('Two callers.'), said('Checking both callers.')], 'a1', 0) as RawMessage[];
    expect(frames[1]).toMatchObject({ thinking_duration_ms: 1, message: { id: 'msg_1' } });
    const view = buildSessionView([forkAnchorFrame('a1', 'code-review') as RawMessage, ...frames]);
    expect(view.agents[0]!.items.map((item) => item.kind)).toEqual(['thinking', 'text']);
  });

  it('skips entries with nothing to draw', () => {
    expect(forkFrames([ATTACHMENT], 'a1', 0)).toEqual([]);
    expect(
      forkFrames([{ type: 'assistant', message: { role: 'assistant', content: [] } }], 'a1', 0)
    ).toEqual([]);
  });
});

describe('the frames a user-typed fork produces, folded', () => {
  // The point of the shapes above: they go through the SAME fold the
  // model-invoked path does, so there is one box and one renderer for both.
  const entries = [META, ATTACHMENT, THINKING, CALL, RESULT];

  it('draws a box named after the command, with the fork inside it', () => {
    const view = buildSessionView([
      { type: 'user', parent_tool_use_id: null, message: { content: '/code-review' } },
      forkAnchorFrame('a1', 'code-review'),
      ...forkFrames(entries, 'a1', 0),
    ] as RawMessage[]);

    expect(view.agents).toHaveLength(1);
    expect(view.agents[0]).toMatchObject({
      label: '/code-review',
      subagentType: 'forked skill',
      skill: 'code-review',
      status: 'running',
    });
    expect(view.agents[0].items.map((item) => item.kind)).toEqual(['thinking', 'tool']);
    // The Read the fork made is settled by the fork's own tool_result.
    expect(view.agents[0].items[1]).toMatchObject({ name: 'Read', status: 'done' });
    expect(view.main.map((item) => item.kind)).toEqual(['user', 'agent']);
  });

  it('settles the box when the fork ends', () => {
    const view = buildSessionView([
      forkAnchorFrame('a1', 'code-review'),
      ...forkFrames(entries, 'a1', 0),
      forkResultFrame('a1', 'code-review'),
    ] as RawMessage[]);
    expect(view.agents[0].status).toBe('done');
  });

  it('is still a plain row if the fork never produced a conversational entry', () => {
    // Nothing nested means nothing to promote, and a bare anchor must not
    // leave an empty box on screen claiming to be running.
    const view = buildSessionView([forkAnchorFrame('a1', 'code-review')] as RawMessage[]);
    expect(view.agents).toEqual([]);
    expect(view.main).toHaveLength(1);
    expect(view.main[0].kind).toBe('tool');
  });
});
