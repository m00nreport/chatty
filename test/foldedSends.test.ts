import { describe, it, expect, afterEach } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { foldedSendsFrom, readTranscriptEntries, withFoldedSends } from '../src/foldedSends';
import { resetLogSink, setLogSink } from '../src/log';
import { buildSessionView } from '../webview-ui/src/session/reducer';
import type { RawMessage } from '../webview-ui/src/session/types';

/**
 * A message sent into a running turn survives a reload.
 *
 * The rows below are the real shape, copied from a transcript this repo's own
 * panel wrote: the CLI files a folded message as an `attachment` carrying a
 * `queued_command`, and `getSessionMessages` returns `user` and `assistant`
 * rows only - so the reopened conversation showed the model answering
 * something nobody could see it had been asked.
 */

/** What the SDK hands back, which is the file minus everything else. */
const REPLAY: unknown[] = [
  { type: 'user', uuid: 'u1', message: { role: 'user', content: 'add the button' } },
  {
    type: 'assistant',
    uuid: 'a1',
    message: { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Edit' }] },
  },
  {
    type: 'user',
    uuid: 'u2',
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1' }] },
  },
  {
    type: 'assistant',
    uuid: 'a2',
    message: { role: 'assistant', content: [{ type: 'text', text: 'done, reverted' }] },
  },
];

/** The same session as it is on disk, attachment rows and all. */
const RAW: unknown[] = [
  REPLAY[0],
  { type: 'queue-operation', operation: 'enqueue', content: 'actually revert it' },
  REPLAY[1],
  REPLAY[2],
  {
    type: 'attachment',
    uuid: 'x1',
    parentUuid: 'u2',
    attachment: {
      type: 'queued_command',
      commandMode: 'prompt',
      prompt: 'actually revert it',
      source_uuid: 'send-1',
    },
  },
  { type: 'queue-operation', operation: 'remove', reason: 'absorbed_mid_turn' },
  REPLAY[3],
];

describe('foldedSendsFrom', () => {
  it('reads the folded send and anchors it to the last replayed row above it', () => {
    expect(foldedSendsFrom(RAW)).toEqual([
      { afterUuid: 'u2', uuid: 'send-1', text: 'actually revert it' },
    ]);
  });

  it('reads a prompt stored as content blocks, which is over half of them', () => {
    const blocks = [
      {
        type: 'attachment',
        uuid: 'x1',
        parentUuid: 'u1',
        attachment: {
          type: 'queued_command',
          commandMode: 'prompt',
          prompt: [
            { type: 'text', text: 'stop, ' },
            { type: 'text', text: 'do the other one' },
          ],
          source_uuid: 'send-2',
        },
      },
    ];
    expect(foldedSendsFrom([REPLAY[0], ...blocks])[0].text).toBe('stop, do the other one');
  });

  it('leaves the queued task notifications alone, since their own path replays them', () => {
    const notification = {
      type: 'attachment',
      uuid: 'x2',
      parentUuid: 'u1',
      attachment: {
        type: 'queued_command',
        commandMode: 'task-notification',
        prompt: '<task-notification>\n<task-id>b1</task-id>\n</task-notification>',
        source_uuid: 'send-3',
      },
    };
    expect(foldedSendsFrom([REPLAY[0], notification])).toEqual([]);
  });

  it('ignores every other attachment type', () => {
    const other = {
      type: 'attachment',
      uuid: 'x3',
      parentUuid: 'u1',
      attachment: { type: 'output_style', commandMode: 'prompt', prompt: 'concise' },
    };
    expect(foldedSendsFrom([REPLAY[0], other])).toEqual([]);
  });
});

describe('withFoldedSends', () => {
  it('puts the message back between the tool result and the reply it provoked', () => {
    const restored = withFoldedSends(REPLAY, foldedSendsFrom(RAW)) as RawMessage[];
    expect(restored.map((message) => message.uuid)).toEqual(['u1', 'a1', 'u2', 'send-1', 'a2']);
    expect(restored[3].message?.content).toBe('actually revert it');
    expect(restored[3].isQueuedCommand).toBe(true);
  });

  it('hands back the same array when there is nothing to put back', () => {
    expect(withFoldedSends(REPLAY, [])).toBe(REPLAY);
  });

  /**
   * SDK 0.3.274 returns a folded send itself, and one that carried a
   * screenshot comes back as blocks - `[image, text]`. The fold draws a user
   * row's words only from string content, so after a reload those vanished:
   * 4 of 25 in one transcript here, measured 2026-09-22.
   */
  it('draws the words of a folded send the SDK returned with a screenshot', () => {
    const returned = {
      type: 'user',
      uuid: 'send-1',
      isQueuedCommand: true,
      parent_tool_use_id: null,
      message: {
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } },
          { type: 'text', text: 'actually revert it' },
        ],
      },
    };
    const restored = withFoldedSends([...REPLAY, returned], foldedSendsFrom(RAW)) as RawMessage[];
    expect(restored.filter((message) => message.uuid === 'send-1')).toHaveLength(1);
    const view = buildSessionView(restored);
    const users = view.main.filter((item) => item.kind === 'user') as { text: string; turn?: number }[];
    expect(users.map((item) => item.text)).toContain('actually revert it');
    expect(users.find((item) => item.text === 'actually revert it')?.turn).toBeUndefined();
  });

  it('leaves a folded screenshot with no words as it came', () => {
    const imageOnly = {
      type: 'user',
      uuid: 'send-2',
      isQueuedCommand: true,
      parent_tool_use_id: null,
      message: {
        role: 'user',
        content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }],
      },
    };
    const replay = [...REPLAY, imageOnly];
    expect(withFoldedSends(replay, [])).toBe(replay);
  });

  it('skips a send that is already in the replay, so nothing is drawn twice', () => {
    const alsoStored = [
      ...REPLAY,
      { type: 'user', uuid: 'send-1', message: { role: 'user', content: 'actually revert it' } },
    ];
    expect(withFoldedSends(alsoStored, foldedSendsFrom(RAW))).toBe(alsoStored);
  });
});

describe('readTranscriptEntries', () => {
  const env = { ...process.env };
  let temp: string | undefined;
  afterEach(async () => {
    process.env.CLAUDE_CONFIG_DIR = env.CLAUDE_CONFIG_DIR;
    process.env.CLAUDE_CODE_PROJECT_DIR_NAME = env.CLAUDE_CODE_PROJECT_DIR_NAME;
    if (temp) {
      await rm(temp, { recursive: true, force: true });
      temp = undefined;
    }
  });

  /** A session on disk, written where `transcriptPath` will look for it. */
  async function store(sessionId: string, raw: string): Promise<string> {
    temp = await mkdtemp(path.join(tmpdir(), 'folded-'));
    process.env.CLAUDE_CONFIG_DIR = temp;
    process.env.CLAUDE_CODE_PROJECT_DIR_NAME = 'proj';
    const dir = path.join(temp, 'projects', 'proj');
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, `${sessionId}.jsonl`), raw, 'utf8');
    return dir;
  }

  it('keeps the sends that follow a line it cannot read', async () => {
    // The case that decided the policy. A process killed mid-write leaves a
    // line that will never parse, and the CLI resumes by appending after it
    // rather than truncating it - so stopping there would lose every steering
    // message from the crash to the end of the conversation, while the model's
    // answers to them stayed on screen. That is the exact report this module
    // was written to answer.
    const rows = RAW.map((row) => `${JSON.stringify(row)}\n`);
    rows.splice(1, 0, '{"type":"queue-oper\n');
    await store('sess-torn', rows.join(''));
    expect(foldedSendsFrom(await readTranscriptEntries('/repo', 'sess-torn'))).toEqual([
      { afterUuid: 'u2', uuid: 'send-1', text: 'actually revert it' },
    ]);
  });

  it('is none, rather than a throw, for a session with no transcript', async () => {
    await store('sess-here', '');
    const said: string[] = [];
    setLogSink((entry) => said.push(entry));
    try {
      expect(await readTranscriptEntries('/repo', 'sess-gone')).toEqual([]);
    } finally {
      resetLogSink();
    }
    expect(said).toHaveLength(1);
  });
});

describe('the restored bubble in the transcript', () => {
  const view = buildSessionView(
    withFoldedSends(REPLAY, foldedSendsFrom(RAW)) as RawMessage[]
  );
  const bubbles = view.main.filter((item) => item.kind === 'user');

  it('is drawn, saying what was typed', () => {
    expect(bubbles.map((item) => (item as { text: string }).text)).toEqual([
      'add the button',
      'actually revert it',
    ]);
  });

  it('is not offered as a rewind point, having never begun a turn', () => {
    // `rewindTargets` reads the untouched transcript, so a numbered bubble
    // here would also push every later turn out of step with it.
    expect((bubbles[0] as { turn?: number }).turn).toBe(0);
    expect((bubbles[1] as { turn?: number }).turn).toBeUndefined();
  });
});
