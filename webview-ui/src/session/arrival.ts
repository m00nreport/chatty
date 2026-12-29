/**
 * A frame with the time it reached the panel, when it brings none of its own.
 *
 * Two lines in the transcript print a time - the one `/clear` leaves and the
 * one a timer's turn starts under - and the live frame behind each can arrive
 * without one, where the restored one carries the transcript row's. The SDK
 * says as much of `assistant`, `user` and `conversation_reset` alike: a
 * timestamp is there when the emitter wrote one.
 *
 * One rule, applied in `App.tsx` to every frame it keeps, rather than a stamp
 * per frame kind: until 0.6.5 `/clear` stamped its own frame inside
 * `afterReset` and the timer line had a second copy of the same expression.
 * Arrival is the right fallback for both because a frame is drawn the moment
 * it arrives - the time the panel saw it is the time the thing happened, to
 * within the round trip.
 */

import type { RawMessage } from './types';

export function withArrival(message: RawMessage, now: string): RawMessage {
  return typeof message.timestamp === 'string' ? message : { ...message, timestamp: now };
}
