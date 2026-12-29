/**
 * The timer fires a reopened transcript went through, put back as the frame
 * the live stream announced them with.
 *
 * **The replay drops the row that says a turn was scheduled.** Measured
 * 2026-10-22 with `scripts/probe-wakeup-source.mjs` on Claude Code 2.1.309:
 * when a `ScheduleWakeup` fires, the CLI writes the scheduled prompt to the
 * transcript as a `user` row with `isMeta: true`, `wakeupSource:
 * 'loop_wakeup'`, `turnOrigin: 'scheduled'` and the fire's own `timestamp` -
 * and `getSessionMessages` returns the turn's reply without that row, so a
 * reopened tab drew the reply hanging under the previous turn exactly as the
 * live one did before `wakeup_source` was read.
 *
 * Live, the line comes from `command_lifecycle` `started` (see
 * `webview-ui/src/session/wakeup.ts`), whose `command_uuid` IS this row's
 * uuid - so the frame is rebuilt in that shape rather than the fold being
 * taught a second one. The prompt itself is left out: the live frame does not
 * carry it, and a line that says more after a reload than it did when the
 * turn happened would be two different lines for one event.
 *
 * Where it goes back is `turnStarters.ts`'s, shared with the other row of
 * this kind: in front of what the fire started, not after what came before.
 *
 * Nothing here imports `vscode` or the SDK.
 */

import { uuidOf } from './apiErrorBranch';
import { inFrontOfWhatTheyStarted } from './turnStarters';

/** A raw transcript row, as `readTranscriptEntries` hands it over. */
type Row = {
  type?: unknown;
  uuid?: unknown;
  isMeta?: unknown;
  wakeupSource?: unknown;
  timestamp?: unknown;
};

type Fire = Row & { uuid: string; wakeupSource: string };

/**
 * The row the CLI writes for a fire, or nothing.
 *
 * Any `wakeupSource` string passes: which values are drawn is decided once,
 * by the webview's `wakeupLine`, so a value a later CLI adds is handled the
 * same way live and restored.
 */
function fireOf(row: Row | undefined): Fire | undefined {
  return row?.type === 'user' && row.isMeta === true && typeof row.wakeupSource === 'string' && uuidOf(row)
    ? (row as Fire)
    : undefined;
}

/**
 * `messages` with a `started` frame in front of every turn a timer began.
 *
 * Returns the same array when there is nothing to do, so a caller can tell -
 * and nearly every reopen is that one.
 */
export function withWakeups(messages: unknown[], entries: unknown[]): unknown[] {
  return inFrontOfWhatTheyStarted(messages, entries, (entry) => {
    const fire = fireOf(entry as Row | undefined);
    return fire
      ? {
          uuid: fire.uuid,
          // The `started` frame the live stream sent for this fire.
          drawn: {
            type: 'command_lifecycle',
            command_uuid: fire.uuid,
            state: 'started',
            wakeup_source: fire.wakeupSource,
            ...(typeof fire.timestamp === 'string' ? { timestamp: fire.timestamp } : {}),
          },
        }
      : undefined;
  });
}
