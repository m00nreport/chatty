import { describe, it, expect } from 'vitest';
import { restoreTranscript } from '../src/restoreTranscript';
import { withWakeups } from '../src/wakeupMarkers';
import { buildSessionView, describeActivity } from '../webview-ui/src/session/reducer';
import { wakeupLine, wakeupText, wakeupTitle } from '../webview-ui/src/session/wakeup';
import { withArrival } from '../webview-ui/src/session/arrival';
import type { ContentItem, RawMessage } from '../webview-ui/src/session/types';

/**
 * A turn the CLI started on a timer, live and after a reload.
 *
 * Every frame and row here is in the shape `scripts/probe-wakeup-source.mjs`
 * recorded against Claude Code 2.1.309 on 2026-10-22: a 60-second
 * `ScheduleWakeup`, armed in one turn and firing as the next. Live, the fire
 * is a `command_lifecycle` `started` frame carrying `wakeup_source` and
 * `scheduled_for` with no echo of the prompt; on disk it is an `isMeta` user
 * row carrying `wakeupSource`, which `getSessionMessages` does not return.
 */

const SCHEDULED_FOR = 1792718880000;
/** When the fire reached the panel: seven minutes late, the session was busy. */
const ARRIVED = '2026-10-23T01:35:12.000Z';
const FIRE_UUID = '00000000-0000-4000-8000-000000000054';
/** A clock that does not depend on the machine's zone or locale. */
const utc = (at: Date) => at.toISOString().slice(11, 16);

const lifecycle = (state: string, extra: Record<string, unknown> = {}): RawMessage => ({
  type: 'command_lifecycle',
  command_uuid: 'c1',
  state,
  uuid: `l-${state}`,
  session_id: 's1',
  ...extra,
});

const armingTurn: RawMessage[] = [
  { type: 'user', parent_tool_use_id: null, message: { content: 'Check the deploy again in a minute.' }, sendUuid: 'c1' },
  lifecycle('queued'),
  lifecycle('started'),
  {
    type: 'assistant',
    parent_tool_use_id: null,
    message: {
      id: 'm1',
      content: [
        {
          type: 'tool_use',
          id: 't1',
          name: 'ScheduleWakeup',
          input: { delaySeconds: 60, prompt: 'Check the deploy status.', reason: 'deploy' },
        },
      ],
    },
  },
  {
    type: 'user',
    parent_tool_use_id: null,
    message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'Next wakeup scheduled' }] },
  },
  {
    type: 'assistant',
    parent_tool_use_id: null,
    message: { id: 'm2', content: [{ type: 'text', text: 'I will look again in a minute.' }] },
  },
  { type: 'result', subtype: 'success', duration_ms: 3900, num_turns: 2 },
  lifecycle('completed'),
];

const fire: RawMessage = {
  type: 'command_lifecycle',
  command_uuid: FIRE_UUID,
  state: 'started',
  wakeup_source: 'loop_wakeup',
  scheduled_for: SCHEDULED_FOR,
  uuid: '00000000-0000-4000-8000-000000000055',
  session_id: 's1',
};

const wokenTurn: RawMessage[] = [
  fire,
  { type: 'system', subtype: 'init', session_id: 's1', model: 'claude-haiku-5-5', tools: [] },
  {
    type: 'assistant',
    parent_tool_use_id: null,
    message: { id: 'm3', content: [{ type: 'text', text: 'The deploy finished.' }] },
  },
  { type: 'result', subtype: 'success', duration_ms: 1600, num_turns: 1 },
];

const kinds = (items: ContentItem[]) => items.map((item) => item.kind);

/** The frames as `App.tsx` appends them, stamped on arrival. */
const arrived = (frames: RawMessage[], now = ARRIVED) => frames.map((frame) => withArrival(frame, now));

describe('a timer firing, live', () => {
  it('draws a line between the turn that set it and the turn it started', () => {
    const main = buildSessionView(arrived([...armingTurn, ...wokenTurn])).main;
    const at = main.findIndex((item) => item.kind === 'wakeup');
    expect(at).toBeGreaterThan(0);
    // Under the arming turn's own "Done", so it reads as the start of the next.
    expect(main[at - 1]).toMatchObject({ kind: 'note', text: 'Done in 4s' });
    expect(main[at - 2]).toMatchObject({ kind: 'text', text: 'I will look again in a minute.' });
    expect(main.slice(at + 1).find((item) => item.kind === 'text')).toMatchObject({ text: 'The deploy finished.' });
    // The time it arrived, which is when the turn started - not
    // `scheduled_for`, which is when it came DUE, and is all a restored
    // frame cannot know.
    expect(main[at]).toEqual({ kind: 'wakeup', id: main[at].id, source: 'loop', at: ARRIVED });
  });

  it('keeps a restored frame’s own time over the arrival', () => {
    const restored = { ...fire, timestamp: '2026-10-23T01:28:00.615Z' };
    expect(withArrival(restored, ARRIVED)).toBe(restored);
    expect(wakeupLine(withArrival(restored, ARRIVED))).toEqual({ source: 'loop', at: '2026-10-23T01:28:00.615Z' });
  });

  it('draws nothing for the lifecycle of an ordinary send', () => {
    const main = buildSessionView(arrived(armingTurn)).main;
    expect(kinds(main)).not.toContain('wakeup');
  });

  it('starts the live strip over at the line, not at the last thing typed', () => {
    // The woken turn has done nothing yet. Counted from the user's message,
    // the strip claimed the arming turn's ScheduleWakeup call as this one's.
    const view = buildSessionView(arrived([...armingTurn, fire]));
    expect(describeActivity(view).toolCount).toBe(0);
    expect(describeActivity(buildSessionView(arrived(armingTurn.slice(0, 5)))).toolCount).toBe(1);
  });

  it('draws nothing for a source that is only an inherited key', () => {
    expect(wakeupLine({ ...fire, wakeup_source: 'constructor' })).toBeUndefined();
    expect(wakeupLine({ ...fire, wakeup_source: 'toString' })).toBeUndefined();
  });

  it('reads the source only off a started frame', () => {
    // It has been seen on no other state; a fire cancelled before it ran
    // started no turn, so nothing may say one was started.
    expect(wakeupLine({ ...fire, state: 'cancelled' })).toBeUndefined();
    expect(wakeupLine({ ...fire, state: 'queued' })).toBeUndefined();
  });

  it('draws nothing for a source it does not know', () => {
    expect(wakeupLine({ ...fire, wakeup_source: 'poll_event' })).toBeUndefined();
  });

  it('draws a scheduled task with no time when the frame carries none', () => {
    const line = wakeupLine({
      type: 'command_lifecycle',
      command_uuid: 'c9',
      state: 'started',
      wakeup_source: 'schedule_wakeup',
    });
    expect(line).toEqual({ source: 'schedule' });
    expect(wakeupText(line!, utc)).toBe('Scheduled task');
    expect(wakeupTitle(line!, utc)).toBe('Started on its own, by a scheduled task.');
  });
});

describe('the words on the line', () => {
  const line = { source: 'loop' as const, at: '2026-10-23T01:28:00.615Z' };

  it('names a wakeup and the time it started', () => {
    expect(wakeupText(line, utc)).toBe('Scheduled wakeup · 01:28');
    expect(wakeupTitle(line, utc)).toBe('Started on its own at 01:28, by a wakeup Claude scheduled.');
  });

  it('leaves the time out when it cannot be read', () => {
    expect(wakeupText({ source: 'loop', at: 'not a time' }, utc)).toBe('Scheduled wakeup');
  });
});

/** The transcript rows, as `readTranscriptEntries` hands them over. */
type Row = Record<string, unknown>;

const user = (uuid: string, parentUuid: string | null, content: unknown, extra: Row = {}): Row => ({
  type: 'user',
  uuid,
  parentUuid,
  sessionId: 's1',
  message: { role: 'user', content },
  ...extra,
});

const assistant = (uuid: string, parentUuid: string, text: string): Row => ({
  type: 'assistant',
  uuid,
  parentUuid,
  sessionId: 's1',
  message: { role: 'assistant', content: [{ type: 'text', text }] },
});

describe('a timer firing, after a reload', () => {
  const asked = user('u1', null, 'Check the deploy again in a minute.', { promptSource: 'sdk' });
  const armed = assistant('a1', 'u1', 'I will look again in a minute.');
  const stopHook: Row = { type: 'system', subtype: 'stop_hook_summary', uuid: 'h1', parentUuid: 'a1' };
  const fired = user(FIRE_UUID, 'h1', 'Check the deploy status.', {
    isMeta: true,
    promptSource: 'system',
    wakeupSource: 'loop_wakeup',
    turnOrigin: 'scheduled',
    timestamp: '2026-10-23T01:28:00.615Z',
  });
  // The probe's chain had three of these between the fire and the reply.
  const context: Row = { type: 'attachment', uuid: 'x1', parentUuid: FIRE_UUID, attachment: { type: 'date' } };
  const answered = assistant('a2', 'x1', 'The deploy finished.');
  const entries = [asked, armed, stopHook, fired, context, answered];
  // What `getSessionMessages` returned for the probe's session: the meta row
  // is not among them.
  const replay = [asked, armed, answered];

  it('puts the started frame back in front of the turn it started', () => {
    const rows = withWakeups(replay, entries);
    expect(rows).toEqual([
      asked,
      armed,
      {
        type: 'command_lifecycle',
        command_uuid: FIRE_UUID,
        state: 'started',
        wakeup_source: 'loop_wakeup',
        timestamp: '2026-10-23T01:28:00.615Z',
      },
      answered,
    ]);
  });

  it('draws the same line the live stream did, at the time the turn started', () => {
    const main = buildSessionView(restoreTranscript(replay, entries) as RawMessage[]).main;
    expect(kinds(main)).toEqual(['user', 'text', 'wakeup', 'text']);
    expect(main[2]).toMatchObject({ kind: 'wakeup', source: 'loop', at: '2026-10-23T01:28:00.615Z' });
  });

  it('hands back the same array when no timer fired', () => {
    expect(withWakeups(replay, [asked, armed, answered])).toBe(replay);
  });

  it('leaves every other meta row alone', () => {
    // A skill's own document is the commonest `isMeta` user row on disk.
    const skillDoc = user('m1', 'a1', 'Base directory for this skill: ...', { isMeta: true });
    expect(withWakeups(replay, [asked, armed, skillDoc, answered])).toBe(replay);
  });

  it('draws no line for a turn the replay did not keep', () => {
    // After a compaction the replay starts at the summary, so a fire from
    // before it started a turn that is not on screen. Anchored on the row
    // above, it went to the very top of the tab.
    const summary = user('s1', 'b1', 'This session is being continued from a previous conversation...');
    const after = assistant('a9', 's1', 'Continuing.');
    const compacted = [summary, after];
    expect(withWakeups(compacted, [...entries, summary, after])).toBe(compacted);
  });

  it('draws one line for a fire whose turn was retried', () => {
    const retried = assistant('a3', 'x1', 'The deploy finished, second try.');
    const rows = withWakeups([asked, armed, answered, retried], [...entries, retried]);
    expect(rows.filter((row) => (row as Row).type === 'command_lifecycle')).toHaveLength(1);
  });
});
