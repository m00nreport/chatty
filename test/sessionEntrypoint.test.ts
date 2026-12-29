import { describe, it, expect, afterEach } from 'vitest';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';

import {
  PANEL_ENTRYPOINT,
  readSessionMarks,
  startedElsewhere,
  transcriptPath,
  writtenByAnAgent,
} from '../src/sessionEntrypoint';

/**
 * The Recent Sessions list drew sessions nobody ever opened.
 *
 * Reported 2026-08-28 with a screenshot: five of the eleven rows were
 * `/security-review` subagents ("Send queue badges", "sendQueue security
 * review"), because they leave a transcript in the project directory beside
 * the owner's and `listSessions()` returns every transcript there.
 */
describe('who wrote a session', () => {
  it('drops a headless SDK process that is not this panel', () => {
    // Half the transcripts of a project can be ones nobody typed into: the
    // security-review skill runs its own Python SDK process.
    expect(writtenByAnAgent('sdk-py')).toBe(true);
    expect(writtenByAnAgent('sdk-cli')).toBe(true);
  });

  it('keeps the panel: its own sessions are programmatic too', () => {
    // This is the whole reason `includeProgrammatic: false` cannot be the fix.
    // It would drop this value, and with it the whole history of this panel.
    expect(writtenByAnAgent(PANEL_ENTRYPOINT)).toBe(false);
    expect(PANEL_ENTRYPOINT).toBe('sdk-ts');
  });

  it('keeps every entrypoint a person sits in front of', () => {
    expect(writtenByAnAgent('cli')).toBe(false);
    expect(writtenByAnAgent('claude-vscode')).toBe(false);
    expect(writtenByAnAgent('claude-desktop')).toBe(false);
  });

  it('keeps what it cannot identify, rather than hiding it', () => {
    // Failing open is not symmetry for its own sake: an agent's session shown
    // is a row of clutter, the owner's session hidden is his work made
    // unreachable from the screen a new tab opens on.
    expect(writtenByAnAgent(undefined)).toBe(false);
    expect(writtenByAnAgent('')).toBe(false);
    expect(writtenByAnAgent('some-future-editor')).toBe(false);
  });
});

describe('where a transcript lives', () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env.CLAUDE_CONFIG_DIR = env.CLAUDE_CONFIG_DIR;
    process.env.CLAUDE_CODE_PROJECT_DIR_NAME = env.CLAUDE_CODE_PROJECT_DIR_NAME;
  });

  it('encodes the directory the way the CLI does', () => {
    // Every non-alphanumeric character becomes a hyphen (measured, see
    // `projectSlug` in `src/memoryStore.ts`). The real directory for this checkout is `c--m00nsolutions-claude-code-companion`.
    process.env.CLAUDE_CONFIG_DIR = path.join('/tmp', 'cfg');
    delete process.env.CLAUDE_CODE_PROJECT_DIR_NAME;
    const file = transcriptPath('c:\\m00nsolutions\\claude-code-companion', 'abc');
    expect(file).toContain(path.join('projects', 'c--m00nsolutions-claude-code-companion'));
    expect(path.basename(file)).toBe('abc.jsonl');
  });

  it('honours both of the environment overrides the CLI honours', () => {
    process.env.CLAUDE_CONFIG_DIR = path.join('/tmp', 'elsewhere');
    process.env.CLAUDE_CODE_PROJECT_DIR_NAME = 'named-by-hand';
    expect(transcriptPath('/anything', 'abc')).toBe(
      path.join('/tmp', 'elsewhere', 'projects', 'named-by-hand', 'abc.jsonl')
    );
  });
});

describe('reading the entrypoint out of a transcript', () => {
  let dir: string | undefined;
  afterEach(async () => {
    if (dir) {
      await rm(dir, { recursive: true, force: true });
      dir = undefined;
    }
  });

  const write = async (lines: unknown[]): Promise<string> => {
    dir = await mkdtemp(path.join(tmpdir(), 'companion-entrypoint-'));
    const file = path.join(dir, 'session.jsonl');
    await writeFile(file, lines.map((line) => JSON.stringify(line)).join('\n'));
    return file;
  };

  it('finds it past the leading entries that do not carry it', async () => {
    // A real transcript opens with `queue-operation`, which has no entrypoint;
    // the field arrives on the first `user` entry.
    const file = await write([
      { type: 'queue-operation', operation: 'clear' },
      { type: 'user', entrypoint: 'sdk-py', message: { role: 'user', content: 'Review this' } },
    ]);
    expect((await readSessionMarks(file)).entrypoint).toBe('sdk-py');
  });

  it('is not fooled by the field appearing inside a message', async () => {
    // This session's own transcript quotes the field while discussing it, and
    // an escaped `\"entrypoint\"` inside a string must not be mistaken for the
    // session's own.
    const file = await write([
      { type: 'user', message: { role: 'user', content: 'grep for "entrypoint":"sdk-py" please' } },
      { type: 'assistant', entrypoint: 'sdk-ts', message: { role: 'assistant', content: 'ok' } },
    ]);
    expect((await readSessionMarks(file)).entrypoint).toBe('sdk-ts');
  });

  it('reaches the tail when the head is one enormous attachment', async () => {
    // 41 of this repo's 608 transcripts put their first entrypoint past 64 KB,
    // the furthest at 519 KB, all of them behind a large opening attachment.
    const file = await write([
      { type: 'attachment', content: 'x'.repeat(200_000) },
      { type: 'user', entrypoint: 'sdk-py', message: { role: 'user', content: 'hi' } },
    ]);
    expect((await readSessionMarks(file)).entrypoint).toBe('sdk-py');
  });

  it('answers undefined for a file that is not there', async () => {
    expect(
      (await readSessionMarks(path.join(tmpdir(), 'companion-no-such-session.jsonl'))).entrypoint
    ).toBe(undefined);
  });
});


/**
 * The second mark, added 2026-08-30 for the device.
 *
 * A session started from a phone is spawned headless and stamped `sdk-cli`,
 * so the entrypoint alone put it in the same bucket as a /code-review fan-out
 * and the history list hid it. `origin.kind: human` on a user entry is what
 * separates them: measured over the 40 newest transcripts of this project, the
 * seven agent-written `sdk-cli` files carry no `origin` at all, and the one
 * that does is the session that came off the phone.
 */
describe('whether a person typed into a session', () => {
  let dir: string | undefined;

  afterEach(async () => {
    if (dir) {
      await rm(dir, { recursive: true, force: true });
      dir = undefined;
    }
  });

  const write = async (lines: unknown[]): Promise<string> => {
    dir = await mkdtemp(path.join(tmpdir(), 'companion-marks-'));
    const file = path.join(dir, 'session.jsonl');
    await writeFile(file, lines.map((line) => JSON.stringify(line)).join(String.fromCharCode(10)));
    return file;
  };

  it('is read in the same pass as the entrypoint', async () => {
    const file = await write([
      { type: 'queue-operation', operation: 'enqueue', content: 'hi' },
      {
        type: 'user',
        entrypoint: 'sdk-cli',
        origin: { kind: 'human' },
        message: { role: 'user', content: 'hi' },
      },
    ]);
    expect(await readSessionMarks(file)).toEqual({ entrypoint: 'sdk-cli', human: true });
  });

  it('is false for the headless session an agent spawned', async () => {
    const file = await write([
      { type: 'user', entrypoint: 'sdk-cli', message: { role: 'user', content: 'Review this' } },
    ]);
    expect(await readSessionMarks(file)).toEqual({ entrypoint: 'sdk-cli', human: false });
  });

  it('is not fooled by the field appearing inside a message', async () => {
    // This very conversation quotes it, so the transcript beside this file has
    // the escaped form in it.
    const file = await write([
      {
        type: 'user',
        entrypoint: 'sdk-cli',
        message: { role: 'user', content: 'grep for "origin":{"kind":"human"} please' },
      },
    ]);
    expect((await readSessionMarks(file)).human).toBe(false);
  });

  it('reaches the tail when the head is one enormous attachment', async () => {
    const file = await write([
      { type: 'attachment', content: 'x'.repeat(200_000) },
      {
        type: 'user',
        entrypoint: 'sdk-cli',
        origin: { kind: 'human' },
        message: { role: 'user', content: 'hi' },
      },
    ]);
    expect(await readSessionMarks(file)).toEqual({ entrypoint: 'sdk-cli', human: true });
  });

  it('answers no for a file that is not there, which keeps the session', async () => {
    const marks = await readSessionMarks(path.join(tmpdir(), 'companion-no-such-marks.jsonl'));
    expect(marks).toEqual({ human: false });
    expect(writtenByAnAgent(marks.entrypoint, marks.human)).toBe(false);
  });

  it('overrides the entrypoint that would have hidden it', () => {
    expect(writtenByAnAgent('sdk-cli', false)).toBe(true);
    expect(writtenByAnAgent('sdk-cli', true)).toBe(false);
    expect(writtenByAnAgent('sdk-py', true)).toBe(false);
  });

  it('marks a row as started elsewhere only when this panel did not launch it', () => {
    expect(startedElsewhere({ entrypoint: 'sdk-cli', human: true })).toBe(true);
    expect(startedElsewhere({ entrypoint: 'sdk-cli', human: false })).toBe(false);
    // Ours, however it came by a human origin.
    expect(startedElsewhere({ entrypoint: PANEL_ENTRYPOINT, human: true })).toBe(false);
  });

  // A human origin is no longer the phone's alone: the panel stamps its own
  // sends since SDK 0.3.346, and Desktop and the official extension stamp
  // theirs, so an interactive session a person typed into is not "Remote".
  it('does not mark an interactive session a person typed into', () => {
    expect(startedElsewhere({ entrypoint: 'cli', human: true })).toBe(false);
    expect(startedElsewhere({ entrypoint: 'claude-desktop', human: true })).toBe(false);
    expect(startedElsewhere({ entrypoint: 'claude-vscode', human: true })).toBe(false);
    expect(startedElsewhere({ human: true })).toBe(false);
    expect(startedElsewhere({ entrypoint: 'sdk-py', human: true })).toBe(true);
  });
});
