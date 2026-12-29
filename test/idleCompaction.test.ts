import { describe, it, expect } from 'vitest';
import {
  IDLE_MARK,
  idleCompactThreshold,
  idleCompactionsFor,
  lastRequestIn,
  markIdleCompactions,
  withIdleCompaction,
} from '../src/idleCompaction';
import { restoreTranscript } from '../src/restoreTranscript';
import {
  CACHE_HOUR_MS,
  IDLE_CLOCK,
  IDLE_LEAD_MS,
  LATE_LIMIT_MS,
  cacheTtlOf,
  RESUME_GRACE_MS,
  clockFromHistory,
  idleCompactionAt,
  idleNow,
  nextIdleClock,
  stillWarm,
} from '../webview-ui/src/session/idleCompaction';
import { compactionLine } from '../webview-ui/src/session/compaction';
import type { RawMessage } from '../webview-ui/src/session/types';

/**
 * Compacting a long session while it sits idle. The CLI does it in VS Code and
 * Claude Desktop and not in a session this panel starts - measured 2026-11-01,
 * `scripts/probe-idle-compaction.mjs` - so the panel asks for `/compact`
 * itself, by rules of its own that honour the same documented settings.
 */

const reply = (cache_creation: Record<string, number> | undefined, extra: Record<string, unknown> = {}): RawMessage => ({
  type: 'assistant',
  parent_tool_use_id: null,
  message: { content: [], usage: { cache_creation }, model: 'claude-opus-5-5' },
  ...extra,
});
const HOUR_WRITE = { ephemeral_1h_input_tokens: 215901, ephemeral_5m_input_tokens: 0 };

describe('the clock', () => {
  it('reads the cache lifetime off the API usage, and nothing from a read-only turn', () => {
    expect(cacheTtlOf(reply(HOUR_WRITE))).toBe('1h');
    expect(cacheTtlOf(reply({ ephemeral_1h_input_tokens: 0, ephemeral_5m_input_tokens: 900 }))).toBe('5m');
    expect(cacheTtlOf(reply({ ephemeral_1h_input_tokens: 0, ephemeral_5m_input_tokens: 0 }))).toBeUndefined();
    expect(cacheTtlOf(reply(undefined))).toBeUndefined();
    expect(cacheTtlOf({ type: 'result' })).toBeUndefined();
  });

  it('fires eight minutes before the hour is up, and only for an hour-long cache', () => {
    expect(idleCompactionAt(1000, '1h')).toBe(1000 + CACHE_HOUR_MS - IDLE_LEAD_MS);
    expect(idleCompactionAt(1000, '5m')).toBeUndefined();
    expect(idleCompactionAt(1000, undefined)).toBeUndefined();
    expect(idleCompactionAt(undefined, '1h')).toBeUndefined();
  });

  it('arms at a turn’s end, from the last request rather than the end', () => {
    let clock = nextIdleClock(IDLE_CLOCK, reply(HOUR_WRITE), 1000);
    expect(clock.at).toBeUndefined();
    clock = nextIdleClock(clock, { type: 'result' }, 5000);
    expect(clock.at).toBe(1000 + CACHE_HOUR_MS - IDLE_LEAD_MS);
  });

  it('is not moved by a turn that made no request, such as /cost', () => {
    const armed = nextIdleClock(nextIdleClock(IDLE_CLOCK, reply(HOUR_WRITE), 1000), { type: 'result' }, 5000);
    // Half an hour later: a local command's result, and no reply from the API.
    expect(nextIdleClock(armed, { type: 'result' }, 1000 + 30 * 60_000)).toBe(armed);
    // Nor by a reply the CLI wrote itself, nor by a subagent's request.
    expect(nextIdleClock(armed, reply(HOUR_WRITE, { message: { content: [], usage: {}, model: '<synthetic>' } }), 9e6)).toBe(armed);
    expect(nextIdleClock(armed, reply(HOUR_WRITE, { parent_tool_use_id: 'toolu_agent' }), 9e6)).toBe(armed);
  });

  it('keeps the last known lifetime through a turn that only read the cache', () => {
    let clock = nextIdleClock(IDLE_CLOCK, reply(HOUR_WRITE), 1000);
    clock = nextIdleClock(clock, reply({ ephemeral_1h_input_tokens: 0, ephemeral_5m_input_tokens: 0 }), 2000);
    expect(nextIdleClock(clock, { type: 'result' }, 3000).at).toBe(2000 + CACHE_HOUR_MS - IDLE_LEAD_MS);
  });

  it('remembers the plan limit status, and changes nothing for the same one', () => {
    const near = nextIdleClock(IDLE_CLOCK, { type: 'rate_limit_event', rate_limit_info: { status: 'allowed_warning' } }, 0);
    expect(near.limitStatus).toBe('allowed_warning');
    expect(nextIdleClock(near, { type: 'rate_limit_event', rate_limit_info: { status: 'allowed_warning' } }, 1)).toBe(near);
  });

  it('stands down when it fires too late to find the cache warm', () => {
    expect(stillWarm(10_000, 10_000 + LATE_LIMIT_MS)).toBe(true);
    // A laptop asleep through the hour: compacting a cold cache saves nothing.
    expect(stillWarm(10_000, 10_000 + LATE_LIMIT_MS + 1)).toBe(false);
  });

  it('counts the session idle only when nothing at all is going on', () => {
    const quiet = { busy: false, queued: 0, waitingOnReader: 0, subagentsWorking: false, limitStatus: 'allowed' };
    expect(idleNow(quiet)).toBe(true);
    expect(idleNow({ ...quiet, limitStatus: undefined })).toBe(true);
    expect(idleNow({ ...quiet, busy: true })).toBe(false);
    expect(idleNow({ ...quiet, queued: 1 })).toBe(false);
    expect(idleNow({ ...quiet, waitingOnReader: 1 })).toBe(false);
    expect(idleNow({ ...quiet, subagentsWorking: true })).toBe(false);
    expect(idleNow({ ...quiet, limitStatus: 'allowed_warning' })).toBe(false);
  });
});

describe('the rules the host applies', () => {
  it('is on unless a setting or a variable turns it off, as the CLI reads them', () => {
    expect(idleCompactThreshold({}, {})).toBe(200_000);
    expect(idleCompactThreshold({ idleCompaction: false }, {})).toBeUndefined();
    expect(idleCompactThreshold({ autoCompactEnabled: false }, {})).toBeUndefined();
    expect(idleCompactThreshold({}, { DISABLE_COMPACT: '1' })).toBeUndefined();
    expect(idleCompactThreshold({}, { DISABLE_AUTO_COMPACT: 'true' })).toBeUndefined();
    // A settings file's own env block counts too.
    expect(idleCompactThreshold({ env: { DISABLE_COMPACT: 'yes' } }, {})).toBeUndefined();
    expect(idleCompactThreshold({}, { DISABLE_COMPACT: '0' })).toBe(200_000);
  });

  it('leaves a session under 200K alone, and never goes under 100K', () => {
    expect(idleCompactThreshold({}, { CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS: '300000' })).toBe(300_000);
    expect(idleCompactThreshold({ env: { CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS: '300000' } }, {})).toBe(300_000);
    expect(idleCompactThreshold({}, { CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS: '5000' })).toBe(100_000);
    expect(idleCompactThreshold({}, { CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS: 'lots' })).toBe(200_000);
  });

  it('remembers boundaries per session, newest last, under the per-session store’s cap', () => {
    let store = withIdleCompaction(undefined, 's1', 'b1');
    store = withIdleCompaction(store, 's2', 'b2');
    store = withIdleCompaction(store, 's1', 'b3');
    expect(store).toEqual({ s2: ['b2'], s1: ['b1', 'b3'] });
    expect(Object.keys(store)).toEqual(['s2', 's1']);
    for (let n = 0; n < 300; n += 1) {
      store = withIdleCompaction(store, `s${n + 10}`, 'b');
    }
    expect(Object.keys(store).length).toBe(200);
  });

  it('reads a store some other version wrote as empty rather than throwing', () => {
    expect(idleCompactionsFor({ s1: 'not a list' } as never, 's1')).toEqual([]);
    expect(idleCompactionsFor(undefined, 's1')).toEqual([]);
    expect(withIdleCompaction({ s1: { odd: true } } as never, 's1', 'b')).toEqual({ s1: ['b'] });
  });
});

describe('a reopened session', () => {
  // The rows a stored `/compact` leaves, in the order a reopened tab gets
  // them - measured with `scripts/probe-compact-uuid.mjs`: the replies the
  // compaction kept sit between the summary and the command.
  const after = (uuid: string) => [
    { type: 'system', subtype: 'compact_boundary', uuid },
    { type: 'user', uuid: `${uuid}-summary`, message: { content: 'This session is being continued...' } },
    { type: 'assistant', uuid: `${uuid}-kept`, message: { content: [{ type: 'text', text: 'ok' }] } },
    {
      type: 'user',
      uuid: `${uuid}-command`,
      message: {
        content: '<command-name>/compact</command-name>\n<command-message>compact</command-message>\n<command-args></command-args>',
      },
    },
    { type: 'user', uuid: `${uuid}-out`, message: { content: '<local-command-stdout>Compacted </local-command-stdout>' } },
  ];

  it('marks the boundaries the panel started, and drops the command the reader never typed', () => {
    const rows = markIdleCompactions([...after('ours'), ...after('theirs')], ['ours']) as Array<Record<string, unknown>>;
    expect(rows.map((row) => row.uuid)).toEqual([
      'ours',
      'ours-summary',
      'ours-kept',
      'ours-out',
      'theirs',
      'theirs-summary',
      'theirs-kept',
      'theirs-command',
      'theirs-out',
    ]);
    expect(rows[0][IDLE_MARK]).toBe(true);
    expect(rows[4][IDLE_MARK]).toBeUndefined();
  });

  it('changes nothing for a session with no idle compactions', () => {
    const rows = after('theirs');
    expect(markIdleCompactions(rows, [])).toBe(rows);
  });

  it('is marked by restoreTranscript itself, after the boundaries are put back', () => {
    // The replay drops every boundary; `withCompactBoundaries` puts it back
    // from the file, and only then can it be marked.
    const boundary = {
      type: 'system',
      subtype: 'compact_boundary',
      uuid: 'b1',
      timestamp: '2026-11-01T00:00:00Z',
      compactMetadata: { trigger: 'manual', preTokens: 233000 },
      logicalParentUuid: null,
    };
    const summary = {
      type: 'user',
      uuid: 's1',
      parentUuid: 'b1',
      isCompactSummary: true,
      message: { role: 'user', content: 'This session is being continued...' },
    };
    const restored = restoreTranscript([{ ...summary }], [boundary, summary], ['b1']) as Array<Record<string, unknown>>;
    const marked = restored.find((row) => row.subtype === 'compact_boundary');
    expect(marked?.[IDLE_MARK]).toBe(true);
  });
});

describe('the line it leaves', () => {
  const boundary = (extra: Record<string, unknown>) => ({
    type: 'system',
    subtype: 'compact_boundary',
    compact_metadata: { trigger: 'manual', pre_tokens: 233_000, post_tokens: 18_000 },
    ...extra,
  });

  it('says while idle, not by hand, and how to turn it off', () => {
    const line = compactionLine(boundary({ [IDLE_MARK]: true }));
    expect(line?.text).toMatch(/^Context compacted while idle, /);
    expect(line?.title).toContain('"idleCompaction": false');
  });

  it('still says by hand for a compaction the reader asked for, and nothing more for a full window', () => {
    expect(compactionLine(boundary({}))?.text).toMatch(/^Context compacted by hand, /);
    expect(
      compactionLine({ ...boundary({}), compact_metadata: { trigger: 'auto', pre_tokens: 967_000 } })?.text
    ).toMatch(/^Context compacted at /);
  });
});

/**
 * The clock across a window reload. It is read off live frames, and a reload
 * takes those: a warm conversation came back with no timer, the hour ran out
 * uncompacted, and the next message wrote the whole context again.
 */
describe('the idle clock of a reopened conversation', () => {
  const row = (timestamp: string, usage: unknown, extra: Record<string, unknown> = {}) => ({
    type: 'assistant',
    timestamp,
    message: { model: 'claude-opus', usage },
    ...extra,
  });
  const WROTE_HOUR = { cache_creation: { ephemeral_1h_input_tokens: 1200, ephemeral_5m_input_tokens: 0 } };
  const READ_ONLY = { cache_creation: { ephemeral_1h_input_tokens: 0, ephemeral_5m_input_tokens: 0 } };

  it('takes the time of the newest request and the lifetime of the newest one that wrote', () => {
    const last = lastRequestIn([
      row('2026-11-21T10:00:00.000Z', WROTE_HOUR),
      { type: 'user', timestamp: '2026-11-21T10:01:00.000Z' },
      row('2026-11-21T10:05:00.000Z', READ_ONLY),
    ]);
    expect(last).toEqual({ at: Date.parse('2026-11-21T10:05:00.000Z'), ttl: '1h' });
  });

  it('skips a reply the CLI wrote itself and a subagent row', () => {
    const last = lastRequestIn([
      row('2026-11-21T10:00:00.000Z', WROTE_HOUR),
      row('2026-11-21T10:30:00.000Z', WROTE_HOUR, { isSidechain: true }),
      { type: 'assistant', timestamp: '2026-11-21T10:40:00.000Z', message: { model: '<synthetic>', usage: {} } },
      { type: 'assistant', timestamp: '2026-11-21T10:50:00.000Z', message: {} },
    ]);
    expect(last?.at).toBe(Date.parse('2026-11-21T10:00:00.000Z'));
  });

  it('ignores a time in the future, which would arm a timer that fires at once', () => {
    // A timer more than 24.8 days out overflows and fires immediately, so a
    // transcript from a machine whose clock ran ahead compacted on reopen.
    const now = Date.parse('2026-11-21T10:00:00.000Z');
    expect(lastRequestIn([row('2026-12-30T10:00:00.000Z', WROTE_HOUR)], now)).toBeUndefined();
    expect(lastRequestIn([row('2026-11-21T09:00:00.000Z', WROTE_HOUR)], now)?.ttl).toBe('1h');
  });

  it('counts a reply whose usage is null as no request, as the live clock does', () => {
    expect(lastRequestIn([{ type: 'assistant', timestamp: '2026-11-21T10:00:00.000Z', message: { model: 'claude-opus', usage: null } }])).toBeUndefined();
  });

  it('says nothing for a transcript with no request, or one whose time cannot be read', () => {
    expect(lastRequestIn([])).toBeUndefined();
    expect(lastRequestIn([{ type: 'user' }, null, 'junk'])).toBeUndefined();
    expect(lastRequestIn([row('not a date', WROTE_HOUR)])).toBeUndefined();
  });

  it('reports no lifetime when nothing in the transcript wrote the cache', () => {
    expect(lastRequestIn([row('2026-11-21T10:00:00.000Z', READ_ONLY)])).toEqual({
      at: Date.parse('2026-11-21T10:00:00.000Z'),
    });
  });

  it('arms the clock at the same moment a live turn would have', () => {
    const at = Date.parse('2026-11-21T10:05:00.000Z');
    const clock = clockFromHistory({ at, ttl: '1h' }, undefined);
    expect(clock.at).toBe(at + CACHE_HOUR_MS - IDLE_LEAD_MS);
    expect(clock.requestAt).toBe(at);
  });

  it('moves a time already due past the resume, while the cache is still warm', () => {
    // `history` is posted before the resumed CLI starts, and the host turns
    // an ask down while there is no session: a timer firing at once was lost.
    const requestAt = Date.parse('2026-11-21T10:00:00.000Z');
    const due = requestAt + CACHE_HOUR_MS - IDLE_LEAD_MS;
    const now = due + 60_000;
    expect(clockFromHistory({ at: requestAt, ttl: '1h' }, undefined, now).at).toBe(now + RESUME_GRACE_MS);
    // And still inside the hour, which is the point of asking at all.
    expect(now + RESUME_GRACE_MS).toBeLessThan(requestAt + CACHE_HOUR_MS);
    // Too late to be warm: left as it was, and the timer stands down.
    const cold = due + LATE_LIMIT_MS + 1;
    expect(clockFromHistory({ at: requestAt, ttl: '1h' }, undefined, cold).at).toBe(due);
    // Not yet due: untouched.
    expect(clockFromHistory({ at: requestAt, ttl: '1h' }, undefined, requestAt).at).toBe(due);
  });

  it('leaves it unarmed for a five-minute cache, as a live turn does', () => {
    expect(clockFromHistory({ at: 1, ttl: '5m' }, undefined).at).toBeUndefined();
    expect(clockFromHistory({ at: 1 }, undefined).at).toBeUndefined();
  });

  it('replaces the clock of the conversation that was on screen and keeps the account status', () => {
    // A timer armed for the conversation being left must not ask to compact
    // the one that replaced it.
    expect(clockFromHistory(undefined, undefined)).toBe(IDLE_CLOCK);
    expect(clockFromHistory(undefined, 'allowed_warning')).toEqual({ limitStatus: 'allowed_warning' });
    expect(clockFromHistory({ at: 5, ttl: '1h' }, 'allowed').limitStatus).toBe('allowed');
  });
});
