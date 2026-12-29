import { describe, it, expect } from 'vitest';
import { buildSessionView } from '../webview-ui/src/session/reducer';
import type { RawMessage } from '../webview-ui/src/session/types';

/**
 * Code Claude ran in Code Mode that failed or was stopped. The CLI says so in
 * a `system/informational` warning, the shape of a warning about the session,
 * and it is not one: it is a step of the work. The session warnings
 * themselves are test/cliWarning.test.ts.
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

describe('code Claude ran that failed', () => {
  // The frame a failed Code Mode run sends: informational, warning, no tag -
  // the shape of a session warning.
  const failedRun = informational('Code that Claude ran failed with this error: TypeError: parsed.map is not a function', 'warning');
  const stopped = informational('Code that Claude ran was stopped before it finished.', 'warning');

  it('is a failed note of the work, not a warning about the session', () => {
    const view = buildSessionView([said('go'), failedRun, stopped]);
    expect(view.main.filter((item) => item.kind === 'warning')).toEqual([]);
    const notes = view.main.filter((item) => item.kind === 'note');
    expect(notes.map((note) => [note.kind === 'note' && note.text, note.kind === 'note' && note.failed])).toEqual([
      ['Code that Claude ran failed with this error: TypeError: parsed.map is not a function', true],
      ['Code that Claude ran was stopped before it finished.', true],
    ]);
  });

  it('leaves every other warning a warning', () => {
    expect(warnings([informational(SETTINGS, 'warning', 'settings_not_in_effect')])).toHaveLength(1);
    // The same words below warning are not this frame.
    expect(buildSessionView([informational('Code that Claude ran failed with this error: x', 'info')]).main).toEqual([]);
  });
});
