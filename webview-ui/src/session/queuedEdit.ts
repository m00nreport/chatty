import { splitReply } from '../../../src/replyQuote';
import type { RawMessage, SentImage } from './types';

/**
 * Taking a send back out of the CLI's queue, and putting it back in the
 * composer to be changed.
 *
 * The CLI does the taking: `cancel_async_message` by the uuid the webview
 * minted for the send (`sessionManager.cancelQueued`). It answers `true` only
 * while the message is still waiting; once it has been taken into a turn the
 * answer is `false` and the message stays, because the model is already
 * reading it. So nothing here happens on the click - only on that answer.
 */

/** What a taken-back bubble held: enough to put it back in the composer. */
export type TakenBack = { text: string; images?: SentImage[] };

/**
 * What goes back into the composer for the sends given back since it last
 * took some, as one refill: a batch the CLI dropped together comes a frame
 * per send, and the composer has one slot that each refill replaced.
 *
 * One send gives its quote back to the strip it was picked into
 * (`draftFromSent`). Several keep each quote in their own text, as the
 * lines it was sent with: the strip holds one, and the others were lost.
 */
export function joinedTakenBack(taken: readonly TakenBack[]): TakenBack & { quote?: string } {
  const images = taken.flatMap((one) => one.images ?? []);
  const withImages = images.length > 0 ? { images } : {};
  if (taken.length === 1) {
    const { draft, quote } = draftFromSent(taken[0]!.text);
    return { text: draft, ...withImages, ...(quote === undefined ? {} : { quote }) };
  }
  const text = taken
    .map((one) => withoutEditorContext(one.text))
    .filter(Boolean)
    .join('\n\n');
  return { text, ...withImages };
}

/**
 * The transcript without the bubble of a send the CLI gave back. The bubble is
 * one this panel invented on send (`sendUuid`), and the transcript on disk
 * never had it: a send dropped while still waiting leaves only the CLI's own
 * `queue-operation` rows, which nothing draws, so a reload agrees with this.
 * One whose turn was stopped IS stored, and never comes here - see
 * `cancelledSend`. The same array when no bubble carries the uuid.
 */
export function withoutSend(messages: RawMessage[], uuid: string): RawMessage[] {
  const index = messages.findIndex((message) => message.type === 'user' && message.sendUuid === uuid);
  return index === -1 ? messages : [...messages.slice(0, index), ...messages.slice(index + 1)];
}

/**
 * The composer's own additions taken off again: the line naming the file open
 * in the editor (`activeFileLine`), which the composer adds by itself and would
 * add a second time on the next send, and a reply's quote, which goes back to
 * the strip it was picked into rather than into the text as `>` lines.
 * `@` references the person attached stay: they are part of what was asked.
 */
export function draftFromSent(text: string): { draft: string; quote?: string } {
  const { quote, rest } = splitReply(text);
  const draft = withoutEditorContext(rest);
  return quote === undefined ? { draft } : { draft, quote };
}

/** A sent text without the line naming the file open in the editor. */
function withoutEditorContext(text: string): string {
  return text
    .split('\n')
    .filter((line) => !EDITOR_CONTEXT.test(line))
    .join('\n')
    .trim();
}

/** The tail `activeFileLine` puts on the file it names. */
const EDITOR_CONTEXT = / \((?:open|selected) in the editor\)$/;
