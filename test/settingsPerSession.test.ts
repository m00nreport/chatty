import { describe, it, expect } from 'vitest';
import {
  REMEMBERED_SESSIONS,
  rememberForSession,
  rememberable,
  settingsForSession,
} from '../src/sessionState';
import type { RememberedSettings } from '../src/sessionState';
import { defaultSettings } from '../src/sessionManager/settingsStore';

/**
 * Settings belong to a conversation, not to the extension.
 *
 * Reported 2026-08-28: a conversation set to Opus came back on Haiku after a
 * reload, because another tab had chosen Haiku last.
 *
 * There was ONE stored entry. Every panel wrote it on every change and every
 * panel read it back on construction, so the last choice made anywhere
 * re-pointed every open conversation the moment the window reloaded. The tab
 * had never been asked.
 *
 * The global entry is kept and still seeds a NEW tab - that half was never
 * wrong, and it is what makes a choice stick without being re-made every time.
 * These helpers are the half that was missing.
 */
const settings = (model: string): RememberedSettings =>
  rememberable({ ...defaultSettings(), model });

describe('remembering one session settings', () => {
  it('keeps each conversation apart', () => {
    let stored = rememberForSession(undefined, 'opus-tab', settings('opus'));
    stored = rememberForSession(stored, 'haiku-tab', settings('haiku'));

    // The reported scenario, in two lines: choosing in the second tab must not
    // reach into the first.
    expect(settingsForSession(stored, 'opus-tab')?.model).toBe('opus');
    expect(settingsForSession(stored, 'haiku-tab')?.model).toBe('haiku');
  });

  it('replaces a session own entry rather than accumulating', () => {
    let stored = rememberForSession(undefined, 'tab', settings('opus'));
    stored = rememberForSession(stored, 'tab', settings('sonnet'));
    expect(Object.keys(stored)).toEqual(['tab']);
    expect(settingsForSession(stored, 'tab')?.model).toBe('sonnet');
  });

  it('answers nothing for a session it has never seen', () => {
    // The ordinary case for every session that predates this, and the caller
    // then keeps what the global entry gave it - so nobody's existing tabs
    // change shape on the upgrade.
    const stored = rememberForSession(undefined, 'tab', settings('opus'));
    expect(settingsForSession(stored, 'other')).toBeUndefined();
    expect(settingsForSession(stored, undefined)).toBeUndefined();
    expect(settingsForSession(undefined, 'tab')).toBeUndefined();
  });

  it('survives a stored value that is not the shape it expects', () => {
    // globalState outlives the code that wrote it.
    expect(settingsForSession({ tab: 'not settings' } as never, 'tab')).toBeUndefined();
    expect(settingsForSession('nonsense' as never, 'tab')).toBeUndefined();
  });

  it('evicts the stalest session once it is full, and only then', () => {
    let stored: ReturnType<typeof rememberForSession> | undefined;
    for (let n = 0; n < REMEMBERED_SESSIONS + 3; n += 1) {
      stored = rememberForSession(stored, `s${n}`, settings(`m${n}`));
    }
    expect(Object.keys(stored!)).toHaveLength(REMEMBERED_SESSIONS);
    expect(settingsForSession(stored, 's0')).toBeUndefined();
    expect(settingsForSession(stored, 's2')).toBeUndefined();
    expect(settingsForSession(stored, 's3')?.model).toBe('m3');
  });

  it('counts a re-write as recent use, so a tab in daily use is never evicted', () => {
    // The reason the record is rebuilt rather than mutated: insertion order IS
    // the recency order. Without this the first session ever opened would be
    // the first evicted however often it was touched.
    let stored = rememberForSession(undefined, 'old', settings('opus'), 3);
    stored = rememberForSession(stored, 'a', settings('a'), 3);
    stored = rememberForSession(stored, 'old', settings('sonnet'), 3);
    stored = rememberForSession(stored, 'b', settings('b'), 3);
    stored = rememberForSession(stored, 'c', settings('c'), 3);

    expect(settingsForSession(stored, 'old')?.model).toBe('sonnet');
    // `a` was the stalest by the time the cap bit.
    expect(settingsForSession(stored, 'a')).toBeUndefined();
  });

  it('carries the whole remembered set, not just the model', () => {
    // The bug was reported about the model and is not about the model: the
    // owner asked for "the model and everything else to do with the session".
    const full = rememberable({ ...defaultSettings(), model: 'opus', effort: 'low', planning: false });
    const stored = rememberForSession(undefined, 'tab', full);
    expect(settingsForSession(stored, 'tab')).toEqual(full);
  });
});
