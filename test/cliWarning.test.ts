import { describe, it, expect } from 'vitest';
import { buildSessionView, isSessionEmpty, openingWarnings } from '../webview-ui/src/session/reducer';
import type { RawMessage } from '../webview-ui/src/session/types';

/**
 * A warning the CLI sends about the session itself: settings that did not
 * load, hooks that could not answer, a permission rule it could not save.
 *
 * The frame is `system/informational`, in the shape `sdk.d.ts` declares for
 * 0.3.330 (`SDKInformationalMessage`). The CLI keeps none of them in the
 * transcript - a sweep of every transcript on this machine on 2026-11-20 found
 * no such row - so the stream is the only place one is ever seen.
 */

const SETTINGS =
  'Some settings did not load or were skipped, so they are not in effect, though environment variables they already set can stay.';

const informational = (
  content: string,
  level: string,
  tag?: string
): RawMessage =>
  ({
    type: 'system',
    subtype: 'informational',
    content,
    level,
    ...(tag ? { tag } : {}),
    uuid: `u-${content.length}-${level}`,
    session_id: 's1',
  }) as unknown as RawMessage;

const said = (text: string): RawMessage =>
  ({ type: 'user', parent_tool_use_id: null, message: { content: text } }) as unknown as RawMessage;

const warnings = (messages: RawMessage[]) =>
  buildSessionView(messages).main.filter((item) => item.kind === 'warning');

describe('a warning from the CLI', () => {
  it('lands in the transcript with the CLI own words', () => {
    const found = warnings([informational(SETTINGS, 'warning', 'settings_not_in_effect')]);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ kind: 'warning', text: SETTINGS });
  });

  /**
   * The lower levels are mostly lines the panel already draws its own way -
   * "Compacting conversation...", a task started in the background - so
   * drawing them as well would say each thing twice.
   */
  it('draws nothing for the levels below a warning', () => {
    expect(
      warnings([
        informational('Compacting conversation...', 'notice'),
        informational('Session completed successfully', 'info'),
        informational('Try the other thing.', 'suggestion'),
      ])
    ).toHaveLength(0);
  });

  it('draws nothing for a warning with no words in it', () => {
    expect(warnings([informational('', 'warning')])).toHaveLength(0);
  });

  /**
   * One line per tag, the newest kept. A warning about the session's set-up
   * is re-sent when the set-up is read again, and the same sentence twice in
   * a transcript says nothing new the second time.
   */
  it('keeps one line per tag, the newest, even with a turn between', () => {
    const found = warnings([
      informational('First reading.', 'warning', 'settings_not_in_effect'),
      said('hello'),
      informational('Second reading.', 'warning', 'settings_not_in_effect'),
    ]);
    expect(found.map((item) => item.text)).toEqual(['Second reading.']);
  });

  it('keeps warnings with different tags side by side', () => {
    const found = warnings([
      informational('Settings.', 'warning', 'settings_not_in_effect'),
      informational('A hook.', 'warning', 'hook_no_verdict'),
    ]);
    expect(found.map((item) => item.text)).toEqual(['Settings.', 'A hook.']);
  });

  it('treats an untagged warning as the same one only when the words match', () => {
    const found = warnings([
      informational('Git Bash was not found.', 'warning'),
      informational('A permission rule could not be saved.', 'warning'),
      informational('Git Bash was not found.', 'warning'),
    ]);
    expect(found.map((item) => item.text)).toEqual([
      'A permission rule could not be saved.',
      'Git Bash was not found.',
    ]);
  });

  /**
   * The memory-recall regression, one kind over: a line that arrives before
   * anybody has said anything must not take the Recent Sessions list off the
   * opening screen. It waits at the top of the transcript instead.
   */
  it('leaves an unstarted tab on its opening screen', () => {
    expect(
      isSessionEmpty(buildSessionView([informational(SETTINGS, 'warning', 'settings_not_in_effect')]))
    ).toBe(true);
  });

  it('is at the top of the transcript once the conversation starts', () => {
    const view = buildSessionView([
      informational(SETTINGS, 'warning', 'settings_not_in_effect'),
      said('hello'),
    ]);
    expect(isSessionEmpty(view)).toBe(false);
    expect(view.main[0]?.kind).toBe('warning');
  });
});

describe('a warning on the opening screen', () => {
  /**
   * The opening screen does not draw the transcript, so a warning that came
   * before anybody typed would wait there unseen until the first message had
   * already gone - and the one that says permission rules or sandbox
   * settings did not load is the one to read BEFORE that message. Raised by
   * a security review of the commit that hid it.
   */
  it('is offered to the opening screen to draw above its title', () => {
    const view = buildSessionView([
      informational(SETTINGS, 'warning', 'settings_not_in_effect'),
    ]);
    expect(isSessionEmpty(view)).toBe(true);
    expect(openingWarnings(view).map((item) => item.text)).toEqual([SETTINGS]);
  });

  it('offers nothing when there is no warning', () => {
    expect(openingWarnings(buildSessionView([]))).toEqual([]);
  });
});
