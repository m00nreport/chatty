/**
 * The partial, token-level half of the stream.
 *
 * Its own file because none of it reaches the transcript. These events are
 * read message by message and spent on the live strip immediately, so they
 * never enter the fold, never become a `ContentItem`, and are gone by the time
 * the finished blocks arrive.
 */

import type { RawMessage } from '../types';

/**
 * What a partial (token-level) event carries for the live strip. Only the main
 * session emits these - the SDK does not forward token deltas from subagents.
 */
export type StreamSignal = {
  /** Reply text produced since the last event, to append. */
  textDelta?: string;
  /** Thinking text produced since the last event, to append. */
  thinkingDelta?: string;
  /** A new thinking block began, so a separator belongs before what follows. */
  thinkingStarted?: boolean;
  /** Running estimate of thinking tokens spent this turn. */
  thinkingTokens?: number;
  /** The model began writing a tool call. See `session/toolDraft.ts`. */
  toolStarted?: { index: number; id: string; name: string };
  /** More of that call's input, as a piece of JSON. */
  toolInput?: { index: number; json: string };
  /** A content block closed - a tool call's input is complete at this point. */
  blockStopped?: number;
  /**
   * A new API call began. Block indexes start again at 0 with it, so a call
   * cut off by a dropped connection and retried would otherwise never be
   * matched by a stop and stay on screen for the rest of the turn.
   */
  messageStarted?: boolean;
};

/**
 * Read a raw message for live-progress signal. Returns an empty object for
 * anything that carries none, so callers can treat every message the same way.
 */
export function readStreamSignal(message: RawMessage): StreamSignal {
  if (message.type === 'system' && message.subtype === 'thinking_tokens') {
    const tokens = message.estimated_tokens;
    return typeof tokens === 'number' ? { thinkingTokens: tokens } : {};
  }

  if (message.type !== 'stream_event') {
    return {};
  }

  const event = message.event as {
    type?: string;
    index?: unknown;
    delta?: { type?: string; thinking?: unknown; text?: unknown; partial_json?: unknown };
    content_block?: { type?: string; id?: unknown; name?: unknown };
  };
  // A tool call being written. Main thread only, said rather than assumed:
  // the draft stands in for a row in the main transcript, and a subagent's
  // call would never arrive there to replace it.
  const index = event?.index;
  const main = (message.parent_tool_use_id ?? null) === null;
  if (event?.type === 'message_start' && main) {
    return { messageStarted: true };
  }
  if (typeof index === 'number' && main) {
    const block = event.content_block;
    if (event.type === 'content_block_start' && block?.type === 'tool_use') {
      return typeof block.id === 'string' && typeof block.name === 'string'
        ? { toolStarted: { index, id: block.id, name: block.name } }
        : {};
    }
    if (event.type === 'content_block_delta' && event.delta?.type === 'input_json_delta') {
      const json = event.delta.partial_json;
      return typeof json === 'string' ? { toolInput: { index, json } } : {};
    }
    if (event.type === 'content_block_stop') {
      return { blockStopped: index };
    }
  }
  // Deliberately NOT cleared on content_block_stop: thinking blocks close within
  // a moment of opening, so clearing there made the text flash and vanish before
  // it could be read. It accumulates for the turn instead, and the turn resets it.
  if (event?.type === 'content_block_start' && event.content_block?.type === 'thinking') {
    return { thinkingStarted: true };
  }
  if (event?.type === 'content_block_delta' && event.delta?.type === 'thinking_delta') {
    const delta = event.delta.thinking;
    return typeof delta === 'string' ? { thinkingDelta: delta } : {};
  }
  if (event?.type === 'content_block_delta' && event.delta?.type === 'text_delta') {
    const delta = event.delta.text;
    return typeof delta === 'string' ? { textDelta: delta } : {};
  }
  return {};
}
