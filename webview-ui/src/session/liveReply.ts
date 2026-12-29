/**
 * Whether a finished frame is the one the live reply buffer stood in for.
 *
 * The buffer holds MAIN-thread text only - `streamSignal.ts` says it outright:
 * the SDK forwards token deltas for the main session and never for a subagent.
 * But the host forwards every SDK frame verbatim, so a subagent's own
 * `assistant` frame arrives on the same channel carrying text blocks, as does
 * a forked skill's, restamped onto its anchor every 1500ms while it runs.
 *
 * Clearing on one of those emptied the buffer while the text replacing it went
 * into an agent bucket the main transcript does not draw. What the reader saw
 * was the answer losing everything written so far, mid-sentence, and staying
 * short until the turn's own block landed at the end and restored it. It only
 * happens while a subagent is working, which is why it looked intermittent.
 *
 * Which blocks count is `isReplyText`, shared with the fold so the two cannot
 * disagree: a buffer cleared for a row the fold never pushes loses the answer.
 *
 * Claude's words between calls stream through the OTHER buffer, as thinking,
 * and land as text too: `replacesLiveThought` is their half.
 */

import { asBlocks, isProgressUpdate, isReplyText, text } from './reducer/blocks';
import type { RawMessage } from './types';

export function replacesLiveReply(message: RawMessage): boolean {
  if (message.type !== 'assistant') {
    return false;
  }
  if ((message.parent_tool_use_id ?? null) !== null) {
    return false;
  }
  return asBlocks(message.message?.content).some(isReplyText);
}

/**
 * Whether a finished frame is a progress update the thinking buffer held.
 *
 * It is a row of text in the transcript now. Left in the buffer it was in the
 * live strip as well, under "Thinking", and came back there after every call
 * until the next reply. By arrival alone: a frame does not say which block it
 * follows, and that catches all but a few. Clearing one too many costs
 * nothing, since a finished thought is a row of its own.
 */
export function replacesLiveThought(message: RawMessage): boolean {
  if (message.type !== 'assistant' || (message.parent_tool_use_id ?? null) !== null) {
    return false;
  }
  return (
    asBlocks(message.message?.content).some((block) => block.type === 'thinking' && text(block.thinking) !== '') &&
    isProgressUpdate(message, { afterThought: false, timed: true })
  );
}
