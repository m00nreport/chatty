/**
 * The two questions every reader in this folder opens with.
 *
 * Its own file because `RawMessage` is `[key: string]: unknown` nearly all the
 * way down, so each fold below starts by asking whether a value is a string
 * and whether some content is an array of blocks. Answering both once is what
 * keeps the casts out of the folds themselves.
 */

import type { RawMessage } from '../types';

/** A content block, before anything has looked at what kind it is. */
export type Block = { type?: string; [key: string]: unknown };

export function asBlocks(content: unknown): Block[] {
  return Array.isArray(content) ? (content as Block[]) : [];
}

export function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/**
 * A reply block that becomes a transcript row.
 *
 * Empty text draws nothing, which is why the emptiness test belongs with the
 * type test rather than beside it. Two readers need to agree on this exactly:
 * `foldAssistant`, which pushes the row, and `replacesLiveReply`, which clears
 * the buffer the row replaces - and a buffer cleared for a row that is never
 * pushed loses the answer. One function so they cannot drift.
 */
export function isReplyText(block: Block): boolean {
  return block.type === 'text' && text(block.text) !== '';
}

/**
 * The longest a progress update may take to arrive, first byte to last. It is
 * sent whole, where reasoning is timed while Claude thinks. Of 24k blocks on
 * this machine since 2026-12-01, 99.8% of the updates standing second in
 * their response took 100 ms or less; the shortest reasoning took 125 ms, and
 * 368 among blocks with words. A narrow gap: do not raise it to catch the
 * few slower updates.
 */
const ARRIVED_WHOLE_MS = 100;

/** Whether this frame's thinking block took time to arrive, as reasoning does. */
export function tookTime(message: RawMessage): boolean {
  const took = message.thinking_duration_ms;
  return typeof took === 'number' && took > ARRIVED_WHOLE_MS;
}

/**
 * Whether a `thinking` block is Claude talking to the user rather than
 * reasoning: a "progress update" in the API's words, written between calls
 * and sent as a thinking block of its own right before the call it
 * introduces, after any reasoning. What Claude says to a message sent
 * mid-turn mostly comes this way, and drawn as Thinking it was folded away
 * (reported 2026-12-21).
 *
 * Under `summarized`, which the panel asks for so that reasoning can be read,
 * the API marks the two alike. So it is told by where it stands and how it
 * came: a second thinking block straight after the first in one response
 * (`afterThought`; 2468 of 2468 were updates), or one that arrived whole.
 * The second only once a thought in this session has taken time (`timed`):
 * behind a proxy that hands a response over in one piece, reasoning arrives
 * whole too. Under `updates` reasoning is empty, so any text is an update.
 *
 * The block's `signature` is not read: the API says it is opaque and not to
 * be parsed.
 */
export function isProgressUpdate(message: RawMessage, { afterThought, timed }: { afterThought: boolean; timed: boolean }): boolean {
  const whole = typeof message.thinking_duration_ms === 'number' && !tookTime(message);
  return afterThought || message.thinking_display === 'updates' || (timed && whole);
}
