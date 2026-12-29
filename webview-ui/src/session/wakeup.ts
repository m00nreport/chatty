/**
 * A turn the CLI started on a timer rather than on a message.
 *
 * A `ScheduleWakeup` (dynamic `/loop`) or a `CronCreate` job fires inside the
 * CLI, and the turn it starts has no message above it: the CLI does not echo
 * the scheduled prompt, even under `--replay-user-messages`. So until this
 * line the reply simply appeared under the previous turn, as if the model had
 * started talking on its own.
 *
 * Read off the frame rather than worked out. SDK 0.3.307 added
 * `wakeup_source` to the `started` frame of `command_lifecycle` - in the
 * CHANGELOG, and in no type in `sdk.d.ts`. Measured with
 * `scripts/probe-wakeup-source.mjs` against Claude Code 2.1.309 (2026-10-22):
 * a 60-second `ScheduleWakeup` fired as
 *
 *   command_lifecycle  state: 'started'  wakeup_source: 'loop_wakeup'
 *                      scheduled_for: <epoch ms, equal to the tool's scheduledFor>
 *
 * and then an init, the reply and a result - nothing else. `schedule_wakeup`
 * is the CLI's word for every other scheduled-task fire, and carries no
 * `scheduled_for`.
 *
 * A reopened tab gets the same frame from `src/wakeupMarkers.ts`, built from
 * the row the CLI writes to the transcript for the fire, carrying that row's
 * `timestamp` - the time the live one is stamped with on arrival.
 */

import type { RawMessage } from './types';

export type WakeupSource = 'loop' | 'schedule';

export type WakeupLine = {
  source: WakeupSource;
  /** ISO time, kept raw so the clock is read where it is drawn. */
  at?: string;
};

// A Map, not an object literal: `wakeup_source: 'constructor'` must not find
// an inherited key and draw a line for a source nobody named.
const SOURCES = new Map<unknown, WakeupSource>([
  ['loop_wakeup', 'loop'],
  ['schedule_wakeup', 'schedule'],
]);

/**
 * The line a frame draws, or nothing.
 *
 * Only `started`: the one state it has been seen on, and a `cancelled` frame
 * must not draw a turn that never ran even if it did carry one. An unknown source is not drawn either: a later CLI may add values, and
 * a line naming the wrong thing is worse than none.
 */
export function wakeupLine(message: RawMessage): WakeupLine | undefined {
  if (message.type !== 'command_lifecycle' || message.state !== 'started') {
    return undefined;
  }
  const source = SOURCES.get(message.wakeup_source);
  if (!source) {
    return undefined;
  }
  // When the turn started: the time it arrived, live (`arrival.ts`), and the
  // transcript row's own after a reload. Not `scheduled_for`, which is when
  // the wakeup came DUE - later than the start whenever the session was busy,
  // so it drew one time live and another after a reload.
  return typeof message.timestamp === 'string' ? { source, at: message.timestamp } : { source };
}

function clockOf(at: string | undefined, time: (at: Date) => string): string | undefined {
  const when = at ? new Date(at) : undefined;
  return when && !Number.isNaN(when.getTime()) ? time(when) : undefined;
}

/**
 * The words on the line, with the time when there is one.
 *
 * `time` is handed in so the clock and the locale stay out of this file and
 * out of its tests.
 */
export function wakeupText(line: WakeupLine, time: (at: Date) => string): string {
  const what = line.source === 'loop' ? 'Scheduled wakeup' : 'Scheduled task';
  const clock = clockOf(line.at, time);
  return clock ? `${what} · ${clock}` : what;
}

/** The hover: that nobody typed this turn, and what started it. */
export function wakeupTitle(line: WakeupLine, time: (at: Date) => string): string {
  const clock = clockOf(line.at, time);
  const when = clock ? ` at ${clock}` : '';
  return line.source === 'loop'
    ? `Started on its own${when}, by a wakeup Claude scheduled.`
    : `Started on its own${when}, by a scheduled task.`;
}
