import { describe, it, expect } from 'vitest';
import { lateEndText, withLateEnds } from '../src/lateEndRows';
import { restoreTranscript } from '../src/restoreTranscript';
import { describeLateEnd, type RunFinished } from '../src/terminalRun';
import { buildSessionView } from '../webview-ui/src/session/reducer';
import type { RawMessage } from '../webview-ui/src/session/types';

/**
 * The shapes `scripts/probe-late-end-synthetic.ts` measured on 2026-11-28 for
 * a late end sent `isSynthetic` to an idle session: a `user` row with
 * `isMeta: true`, its text behind a line the CLI adds, which
 * `getSessionMessages` does not return.
 */

type Row = Record<string, unknown>;

const LABEL = '[MESSAGE FROM NON-USER SOURCE - NOT USER INPUT]';
const lateEnd = describeLateEnd({
  kind: 'finished',
  exitCode: 0,
  id: 4,
  commandLine: 'npm run build',
  text: 'built in 2.1s',
  trimmed: false,
} as unknown as RunFinished);

const user = (uuid: string, parentUuid: string | null, content: unknown, more: Row = {}): Row => ({
  type: 'user',
  uuid,
  parentUuid,
  sessionId: 's1',
  message: { role: 'user', content },
  ...more,
});
const assistant = (uuid: string, parentUuid: string, text: string): Row => ({
  type: 'assistant',
  uuid,
  parentUuid,
  sessionId: 's1',
  message: { role: 'assistant', content: [{ type: 'text', text }] },
});

const asked = user('u1', null, 'start the build');
const ok = assistant('a1', 'u1', 'OK');
const ended = user('m1', 'a1', `${LABEL}\n${lateEnd}`, { isMeta: true, origin: { kind: 'unclassified' } });
const answer = assistant('a2', 'm1', 'The build passed.');
const entries = [asked, ok, ended, answer];
/** What the replay returns: the late end missing. */
const replay = [asked, ok, answer];

describe('a late end that started a turn', () => {
  it('goes back in front of the turn, without the line the CLI added', () => {
    const out = withLateEnds(replay, entries) as Row[];
    expect(out.map((row) => row.uuid)).toEqual(['u1', 'a1', 'm1', 'a2']);
    expect(out[2]).toMatchObject({ type: 'user', isSynthetic: true, message: { content: lateEnd } });
  });

  it('is drawn as a note, not as something the user typed, and is not a turn', () => {
    const view = buildSessionView([
      ...(restoreTranscript(replay, entries) as RawMessage[]),
      { type: 'companion_history_end' },
    ]);
    const note = view.main.find((item) => item.kind === 'note');
    expect(note).toMatchObject({ text: expect.stringMatching(/^`npm run build` finished in /) });
    const typed = view.main.filter((item) => item.kind === 'user');
    expect(typed).toHaveLength(1);
    expect(JSON.stringify(view.main)).not.toContain(LABEL);
  });

  it('is found with the line or without it, and not in other meta rows', () => {
    expect(lateEndText(`${LABEL}\n${lateEnd}`)).toBe(lateEnd);
    expect(lateEndText(lateEnd)).toBe(lateEnd);
    expect(lateEndText([{ type: 'text', text: `${LABEL}\r\n${lateEnd}` }])).toBe(lateEnd);
    expect(lateEndText(`${LABEL}\nA terminal command finished.`)).toBeUndefined();
    expect(lateEndText(`[one]\n[two]\n${lateEnd}`)).toBeUndefined();
  });

  it('hands back what it was given when there is none', () => {
    const skill = user('m1', 'a1', `${LABEL}\nThe skill's document`, { isMeta: true });
    expect(withLateEnds(replay, [asked, ok, skill, answer])).toBe(replay);
    // The plain row a late end was before the mark: kept by the replay itself.
    const plain = user('m1', 'a1', lateEnd);
    expect(withLateEnds([asked, ok, plain, answer], [asked, ok, plain, answer])).toEqual([asked, ok, plain, answer]);
  });
});
