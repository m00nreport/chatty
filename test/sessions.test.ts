import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';

const listSessionsMock = vi.fn();
const getSessionInfoMock = vi.fn();
vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  listSessions: (...args: unknown[]) => listSessionsMock(...args),
  getSessionInfo: (...args: unknown[]) => getSessionInfoMock(...args),
}));

import { recentSessions, sessionLists, sessionTitle } from '../src/sessions';

describe('sessions in a group', () => {
  const marks = async () => ({}) as never;
  const session = (sessionId: string, lastModified: number, more = {}) => ({ sessionId, firstPrompt: sessionId, lastModified, ...more });
  const many = Array.from({ length: 30 }, (_, index) => session(`s${index}`, 1000 - index));

  it('are listed beside the ten recent ones, however old', async () => {
    listSessionsMock.mockResolvedValue(many);
    getSessionInfoMock.mockImplementation(async (id: string) => (id === 'ancient' ? session('ancient', 1) : undefined));
    const { recent } = await sessionLists('/some/dir', marks, new Set(), new Set(['s0', 's25', 'ancient', 'deleted']));
    const ids = recent.map(({ sessionId }) => sessionId);
    expect(ids).toEqual(['s0', ...Array.from({ length: 10 }, (_, index) => `s${index + 1}`), 's25', 'ancient']);
    expect(getSessionInfoMock).toHaveBeenCalledTimes(2);
  });

  it('are in the archive when they are archived, and one that cannot be read costs nothing else', async () => {
    listSessionsMock.mockResolvedValue([session('a', 3, { archived: true }), session('b', 2)]);
    getSessionInfoMock.mockRejectedValue(new Error('unreadable'));
    const lists = await sessionLists('/some/dir', marks, new Set(), new Set(['a', 'gone']));
    expect(lists.recent.map(({ sessionId }) => sessionId)).toEqual(['b']);
    expect(lists.archived.map(({ sessionId }) => sessionId)).toEqual(['a']);
  });
});

describe('recentSessions', () => {
  it('offers ten, so the list fits above the fold on a small screen', async () => {
    // Cut from fifteen on 2026-08-28: this list IS the opening screen of a new
    // tab, and on a laptop or a narrow side panel the last rows sat below the
    // fold with the composer pushed off. Pinned as a number because it is a
    // layout decision, not a preference - a later edit that raises it should
    // have to look at this test and at a small screen.
    listSessionsMock.mockResolvedValue(
      Array.from({ length: 30 }, (_, index) => ({
        sessionId: `s${index}`,
        summary: undefined,
        firstPrompt: `prompt ${index}`,
        customTitle: undefined,
        // Descending, so the ten that survive are the ten most recent.
        lastModified: 10_000 - index,
        gitBranch: 'main',
      }))
    );
    const sessions = await recentSessions('/some/dir');
    expect(sessions).toHaveLength(10);
    // `summary` on the way out is the RESOLVED title - see `sessionTitle`.
    expect(sessions[0]?.summary).toBe('prompt 0');
    expect(sessions[9]?.summary).toBe('prompt 9');
  });

  it('shows the stable first prompt, not the CLI-side summary that drifted to the last message', async () => {
    // The shape a session on disk had: the CLI's own `summary`
    // (on a CLI that wrote no title, it fell through to the last prompt) had
    // drifted to be byte-for-byte the last user message, while `firstPrompt` - documented
    // as a set-once field - still held what the conversation actually opened
    // with.
    listSessionsMock.mockResolvedValue([
      {
        sessionId: 'abc',
        summary: 'commit it',
        firstPrompt: 'what is next on the list?',
        customTitle: undefined,
        lastModified: 1000,
        gitBranch: 'main',
      },
    ]);

    const [session] = await recentSessions('/some/dir');

    expect(session.summary).toBe('what is next on the list?');
  });

  it('still prefers a user-set customTitle over the first prompt', async () => {
    listSessionsMock.mockResolvedValue([
      {
        sessionId: 'abc',
        summary: 'whatever the CLI computed',
        firstPrompt: 'the opening message',
        customTitle: 'Renamed by the user',
        lastModified: 1000,
        gitBranch: 'main',
      },
    ]);

    const [session] = await recentSessions('/some/dir');

    expect(session.summary).toBe('Renamed by the user');
  });

  it('falls back to the CLI summary when there is no first prompt to anchor to', async () => {
    listSessionsMock.mockResolvedValue([
      {
        sessionId: 'abc',
        summary: 'only the CLI summary exists',
        firstPrompt: undefined,
        customTitle: undefined,
        lastModified: 1000,
        gitBranch: 'main',
      },
    ]);

    const [session] = await recentSessions('/some/dir');

    expect(session.summary).toBe('only the CLI summary exists');
  });
});

/**
 * The tab title had the same bug as the Recent Sessions list, from the same
 * field, and was missed when that one was fixed.
 *
 * `SDKSessionInfo.summary` is NOT a raw field: the SDK resolves it from
 * several, and on a CLI that wrote no title it fell through to the last
 * prompt. Reading it straight is how a reopened tab came back named after the
 * last thing that was typed into it.
 */
describe('what a session is called', () => {
  it('reaches past the CLI summary to the first prompt, which does not drift', () => {
    // Reported: a tab reopened after a window reload was titled with the last
    // message rather than with what the conversation opened with.
    expect(
      sessionTitle({
        summary: 'let us go',
        firstPrompt: 'show the cost and tokens live',
        customTitle: undefined,
      })
    ).toBe('show the cost and tokens live');
  });

  it('still prefers a title the user set by hand', () => {
    // The rename is the one title nothing may override: it is the only one a
    // person chose on purpose.
    expect(
      sessionTitle({
        summary: 'drifted to the last message',
        firstPrompt: 'the opening message',
        customTitle: 'Renamed by the user',
      })
    ).toBe('Renamed by the user');
  });

  it('falls back to the CLI summary when there is no first prompt at all', () => {
    expect(
      sessionTitle({ summary: 'only the CLI summary exists', firstPrompt: undefined })
    ).toBe('only the CLI summary exists');
  });

  it('never answers with nothing, which would leave a tab with no name', () => {
    expect(sessionTitle({})).toBe('Untitled');
    expect(sessionTitle({ summary: '', firstPrompt: '', customTitle: '' })).toBe('Untitled');
  });

  it('is the rule the history list uses too, rather than a second copy of it', async () => {
    // Both callers were wrong in the same way once. A rule written twice is a
    // rule that drifts, so this pins them to one function.
    listSessionsMock.mockResolvedValue([
      {
        sessionId: 'abc',
        summary: 'commit it',
        firstPrompt: 'what is next on the list?',
        lastModified: 1000,
      },
    ]);
    const [session] = await recentSessions('/some/dir');
    expect(session.summary).toBe(
      sessionTitle({ summary: 'commit it', firstPrompt: 'what is next on the list?' })
    );
  });

  it('is what the tab title is set from, not the raw drifting field', () => {
    // `resume()` needs a real VS Code window, so the wiring cannot be
    // exercised here - read from source instead, the same way
    // settingsSwitches.test.ts guards the switches it cannot render.
    const panel = readFileSync(
      path.join(__dirname, '..', 'src', 'sessionPanel', 'index.ts'),
      'utf8'
    );
    expect(panel).toContain('this.setTitle(sessionTitle(known))');
    expect(panel, 'the raw SDK summary is back on the tab title').not.toContain(
      'this.setTitle(known.summary)'
    );
  });
});

/**
 * The list drew sessions nobody ever opened.
 *
 * Reported 2026-08-28 with a screenshot: five of the eleven rows were
 * `/security-review` subagents. An agent that spawns its own headless CLI
 * leaves a transcript in the same project directory, and `listSessions()`
 * returns every transcript there, sorted by mtime alongside the owner's own.
 * Which one wrote it is in the transcript's `entrypoint` and nowhere on
 * `SDKSessionInfo`, so `recentSessions` reads it - see `sessionEntrypoint.ts`,
 * which also records why `includeProgrammatic: false` is not the fix.
 */
describe('sessions nobody sat in front of', () => {
  const agentWritten = (ids: string[]) => async (_dir: string, sessionId: string) => ({
    entrypoint: ids.includes(sessionId) ? 'sdk-py' : 'sdk-ts',
    human: false,
  });

  it('leaves out a session an agent spawned', async () => {
    listSessionsMock.mockResolvedValue([
      { sessionId: 'mine', firstPrompt: 'what is next', lastModified: 3000 },
      { sessionId: 'review', firstPrompt: 'Review this change for security', lastModified: 2000 },
      { sessionId: 'also-mine', firstPrompt: 'привет', lastModified: 1000 },
    ]);

    const sessions = await recentSessions('/some/dir', agentWritten(['review']));

    expect(sessions.map((session) => session.sessionId)).toEqual(['mine', 'also-mine']);
  });

  it('still fills the list to ten when the top of it is a fan-out', async () => {
    // The reported shape: one /security-review fan-out took five of the rows.
    // Dropping them must pull the owner's older sessions up, not leave five
    // blanks - so the walk goes past the limit rather than filtering a slice.
    listSessionsMock.mockResolvedValue([
      ...Array.from({ length: 5 }, (_, index) => ({
        sessionId: `agent${index}`,
        firstPrompt: 'Review this change for security',
        lastModified: 10_000 - index,
      })),
      ...Array.from({ length: 12 }, (_, index) => ({
        sessionId: `mine${index}`,
        firstPrompt: `prompt ${index}`,
        lastModified: 9_000 - index,
      })),
    ]);

    const sessions = await recentSessions(
      '/some/dir',
      agentWritten(['agent0', 'agent1', 'agent2', 'agent3', 'agent4'])
    );

    expect(sessions).toHaveLength(10);
    expect(sessions[0]?.sessionId).toBe('mine0');
  });

  it('keeps the one a person typed into, however it was launched', async () => {
    // A session started from a phone is spawned headless by `claude rc` and
    // stamped `sdk-cli`, exactly like a /code-review fan-out - so the
    // entrypoint alone hid it, reported 2026-08-30 minutes after the device
    // shipped. What separates them is `origin.kind: human` on a user entry:
    // measured over this project's 40 newest transcripts, the seven agent
    // `sdk-cli` files carry no origin at all.
    listSessionsMock.mockResolvedValue([
      { sessionId: 'phone', firstPrompt: 'how is the list', lastModified: 3000 },
      { sessionId: 'review', firstPrompt: 'Review this change', lastModified: 2000 },
    ]);

    const sessions = await recentSessions('/some/dir', async (_dir, sessionId) => ({
      entrypoint: 'sdk-cli',
      human: sessionId === 'phone',
    }));

    expect(sessions.map((session) => session.sessionId)).toEqual(['phone']);
  });

  it('says which rows were started somewhere else, and says nothing on the rest', async () => {
    listSessionsMock.mockResolvedValue([
      { sessionId: 'phone', firstPrompt: 'from the app', lastModified: 3000 },
      { sessionId: 'here', firstPrompt: 'from this window', lastModified: 2000 },
    ]);

    const sessions = await recentSessions('/some/dir', async (_dir, sessionId) =>
      sessionId === 'phone'
        ? { entrypoint: 'sdk-cli', human: true }
        : { entrypoint: 'sdk-ts', human: false }
    );

    expect(sessions[0]).toMatchObject({ sessionId: 'phone', startedRemotely: true });
    // Absent rather than false, so an ordinary row carries no field at all.
    expect('startedRemotely' in sessions[1]).toBe(false);
  });

  it('keeps a session whose transcript could not be read', async () => {
    // Fail open: a session shown that might not have been is clutter, a
    // session hidden is the owner's own work made unreachable.
    listSessionsMock.mockResolvedValue([
      { sessionId: 'unknown', firstPrompt: 'no transcript found', lastModified: 1000 },
    ]);

    const sessions = await recentSessions('/some/dir', async () => ({ human: false }));

    expect(sessions.map((session) => session.sessionId)).toEqual(['unknown']);
  });
});

describe('archived sessions', () => {
  const person = async () => ({ entrypoint: 'sdk-ts', human: true });

  /**
   * `archived` is the SDK's own reading of the mark `archiveSession` leaves
   * beside the transcript (0.3.325). It reads false again once a prompt is
   * sent in the session, so a reopened and used session comes back by itself.
   */
  it('leaves an archived session off the recent list and pulls the next one up', async () => {
    listSessionsMock.mockResolvedValue(
      Array.from({ length: 12 }, (_, index) => ({
        sessionId: `s${index}`,
        firstPrompt: `prompt ${index}`,
        lastModified: 10_000 - index,
        ...(index === 0 ? { archived: true } : {}),
      }))
    );

    const { recent } = await sessionLists('/some/dir', person);

    expect(recent).toHaveLength(10);
    expect(recent[0]?.sessionId).toBe('s1');
    expect(recent.map((session) => session.sessionId)).not.toContain('s0');
  });

  it('lists the archived ones on their own, newest first', async () => {
    listSessionsMock.mockResolvedValue([
      { sessionId: 'old', firstPrompt: 'old one', lastModified: 1000, archived: true },
      { sessionId: 'kept', firstPrompt: 'still here', lastModified: 2000 },
      { sessionId: 'new', firstPrompt: 'new one', lastModified: 3000, archived: true },
      { sessionId: 'back', firstPrompt: 'unarchived', lastModified: 4000, archived: false },
    ]);

    const { recent, archived } = await sessionLists('/some/dir', person);

    expect(archived.map((session) => session.sessionId)).toEqual(['new', 'old']);
    expect(archived[0]?.summary).toBe('new one');
    expect(recent.map((session) => session.sessionId)).toEqual(['back', 'kept']);
  });

  /**
   * The walk used to stop at the tenth recent row, which is exactly where an
   * archived session older than ten others would be missed.
   */
  it('finds an archived session below the tenth recent one', async () => {
    listSessionsMock.mockResolvedValue([
      ...Array.from({ length: 15 }, (_, index) => ({
        sessionId: `s${index}`,
        firstPrompt: `prompt ${index}`,
        lastModified: 10_000 - index,
      })),
      { sessionId: 'deep', firstPrompt: 'far down', lastModified: 100, archived: true },
    ]);

    const { archived } = await sessionLists('/some/dir', person);

    expect(archived.map((session) => session.sessionId)).toEqual(['deep']);
  });

  it('keeps an agent-written session off the archived list too', async () => {
    listSessionsMock.mockResolvedValue([
      { sessionId: 'review', firstPrompt: 'Review this', lastModified: 2000, archived: true },
      { sessionId: 'mine', firstPrompt: 'mine', lastModified: 1000, archived: true },
    ]);

    const { archived } = await sessionLists('/some/dir', async (_dir, sessionId) => ({
      entrypoint: sessionId === 'review' ? 'sdk-py' : 'sdk-ts',
      human: false,
    }));

    expect(archived.map((session) => session.sessionId)).toEqual(['mine']);
  });

  it('is what recentSessions answers with, so the picker hides them too', async () => {
    listSessionsMock.mockResolvedValue([
      { sessionId: 'gone', firstPrompt: 'archived', lastModified: 2000, archived: true },
      { sessionId: 'here', firstPrompt: 'kept', lastModified: 1000 },
    ]);

    const sessions = await recentSessions('/some/dir', person);

    expect(sessions.map((session) => session.sessionId)).toEqual(['here']);
  });
});

describe('a session just brought back from the archive', () => {
  const person = async () => ({ entrypoint: 'sdk-ts', human: true });

  /**
   * Unarchiving reads `archived: false`, and the session goes back to its
   * place by date - which for one archived weeks ago is below the tenth row,
   * so it vanished from both lists at the press. Found by a review of
   * 8702171. Kept on the list it was brought back to, however old.
   */
  it('stays on the recent list however far down it sits', async () => {
    listSessionsMock.mockResolvedValue(
      Array.from({ length: 14 }, (_, index) => ({
        sessionId: `s${index}`,
        firstPrompt: `prompt ${index}`,
        lastModified: 10_000 - index,
      }))
    );

    const { recent } = await sessionLists('/some/dir', person, new Set(['s13']));

    expect(recent).toHaveLength(11);
    expect(recent[10]?.sessionId).toBe('s13');
  });

  it('changes nothing when the session is within the ten anyway', async () => {
    listSessionsMock.mockResolvedValue(
      Array.from({ length: 14 }, (_, index) => ({
        sessionId: `s${index}`,
        firstPrompt: `prompt ${index}`,
        lastModified: 10_000 - index,
      }))
    );

    const { recent } = await sessionLists('/some/dir', person, new Set(['s3']));

    expect(recent).toHaveLength(10);
  });

  it('keeps the first one when a second is brought back', async () => {
    // One id, passed only on the refresh that unarchived it, lost the first
    // the moment the second was brought back. Found by the review of
    // 588e6f9..c73fe05.
    listSessionsMock.mockResolvedValue(
      Array.from({ length: 14 }, (_, index) => ({
        sessionId: `s${index}`,
        firstPrompt: `prompt ${index}`,
        lastModified: 10_000 - index,
      }))
    );

    const { recent } = await sessionLists('/some/dir', person, new Set(['s12', 's13']));

    expect(recent.map((row) => row.sessionId).slice(10)).toEqual(['s12', 's13']);
  });
});
