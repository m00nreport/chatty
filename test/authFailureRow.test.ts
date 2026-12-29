import { describe, it, expect } from 'vitest';
import { isAuthFailure } from '../src/authFailure';
import { withErrorTags } from '../src/errorTags';
import { restoreTranscript } from '../src/restoreTranscript';
import { buildSessionView, createSessionFold } from '../webview-ui/src/session/reducer';
import type { RawMessage, SessionView } from '../webview-ui/src/session/types';

/**
 * The CLI's "Failed to authenticate" answer, and how long it stays on screen.
 *
 * Reported 2026-09-29: the sign-in went through, the same prompt was sent
 * again and answered, and the failure still sat in the transcript above the
 * answer as though Claude had said it. It came back on every reopen too,
 * because the row is in the file.
 *
 * The rule: the row is drawn while it is the latest word on the matter, and
 * goes as soon as anything proves the sign-in works - a real reply, or the
 * panel's own sign-in landing (that half is `App.tsx`, on `signedIn`, and
 * uses the same predicate tested here).
 */

const FAILED = 'Failed to authenticate: OAuth session expired and could not be refreshed';

/** The frame as the live stream delivers it: synthetic, and tagged. */
const authFailure = (): RawMessage => ({
  type: 'assistant',
  parent_tool_use_id: null,
  error: 'authentication_failed',
  message: { role: 'assistant', content: [{ type: 'text', text: FAILED }] },
});
const say = (body: string): RawMessage => ({
  type: 'user',
  parent_tool_use_id: null,
  message: { content: body },
});
const reply = (body: string): RawMessage => ({
  type: 'assistant',
  parent_tool_use_id: null,
  message: { content: [{ type: 'text', text: body }] },
});

const texts = (view: SessionView) =>
  view.main.flatMap((item) => (item.kind === 'text' ? [item.text] : []));

describe('isAuthFailure', () => {
  it('reads a panel-side message as well as an SDK frame', () => {
    expect(isAuthFailure(authFailure())).toBe(true);
    expect(isAuthFailure(reply('hi'))).toBe(false);
    expect(isAuthFailure({ ...authFailure(), error: 'rate_limit' })).toBe(false);
    expect(isAuthFailure({ ...authFailure(), parent_tool_use_id: 'toolu_1' })).toBe(false);
  });
});

describe('an auth failure in the transcript', () => {
  it('is drawn while nothing has answered since', () => {
    expect(texts(buildSessionView([say('go'), authFailure()]))).toEqual([FAILED]);
  });

  it('goes once a real reply arrives', () => {
    const view = buildSessionView([say('go'), authFailure(), say('go'), reply('on it')]);
    expect(texts(view)).toEqual(['on it']);
  });

  it('stays through another failure, which proves nothing about the sign-in', () => {
    const limited: RawMessage = { ...reply('You have hit your limit'), error: 'rate_limit' };
    const view = buildSessionView([say('go'), authFailure(), say('go'), limited]);
    expect(texts(view)).toEqual([FAILED, 'You have hit your limit']);
  });

  it('stays through an untagged answer the CLI wrote itself', () => {
    const synthetic: RawMessage = {
      type: 'assistant',
      parent_tool_use_id: null,
      message: { model: '<synthetic>', content: [{ type: 'text', text: 'No response requested.' }] },
    };
    const view = buildSessionView([say('go'), authFailure(), synthetic]);
    expect(texts(view)).toEqual([FAILED, 'No response requested.']);
  });

  it('is removed the same way by the incremental fold as by the full one', () => {
    // The drop reaches back into the bucket, which is the class of change
    // `test/sessionFold.test.ts` exists for - held here at every prefix too.
    const stream = [say('go'), authFailure(), say('go'), reply('on it'), reply('done')];
    const fold = createSessionFold();
    for (let length = 1; length <= stream.length; length += 1) {
      const prefix = stream.slice(0, length);
      expect(JSON.parse(JSON.stringify(fold.view(prefix)))).toEqual(
        JSON.parse(JSON.stringify(buildSessionView(prefix)))
      );
    }
  });
});

describe('an auth failure in a reopened session', () => {
  // Rows as the file holds them, from the session the report was made in:
  // the tag is on the file's row, and `getSessionMessages` drops it.
  const row = (uuid: string, type: string, message: unknown, extra: object = {}) => ({
    type,
    uuid,
    sessionId: 's1',
    message,
    ...extra,
  });
  const entries = [
    row('u1', 'user', { role: 'user', content: 'go' }),
    row(
      'a1',
      'assistant',
      { role: 'assistant', model: '<synthetic>', content: [{ type: 'text', text: FAILED }] },
      { error: 'authentication_failed', isApiErrorMessage: true }
    ),
    row('u2', 'user', { role: 'user', content: 'go' }),
    row('a2', 'assistant', { role: 'assistant', content: [{ type: 'text', text: 'on it' }] }),
  ];
  /** What the SDK's replay hands back: the same rows, with `error` stripped. */
  const replay = entries.map(({ uuid, type, message }) => ({
    type,
    uuid,
    session_id: 's1',
    message,
    parent_tool_use_id: null,
    parent_agent_id: null,
  }));

  it('gets its tag back from the file', () => {
    const out = restoreTranscript(replay, entries) as Record<string, unknown>[];
    expect(out[1].error).toBe('authentication_failed');
    expect(out[3].error).toBeUndefined();
  });

  it('is not drawn when the session carried on after it', () => {
    const view = buildSessionView(restoreTranscript(replay, entries) as RawMessage[]);
    expect(texts(view)).toEqual(['on it']);
  });

  it('is still drawn when it is the last thing the session did', () => {
    const view = buildSessionView(
      restoreTranscript(replay.slice(0, 2), entries.slice(0, 2)) as RawMessage[]
    );
    expect(texts(view)).toEqual([FAILED]);
  });

  it('hands back the same array when nothing in the file is tagged', () => {
    const plain = replay.filter((_, index) => index !== 1);
    expect(withErrorTags(plain, entries.filter((_, index) => index !== 1))).toBe(plain);
  });
});
