import { createReadStream } from 'node:fs';
import { isPeerAttachment } from './peerMessages';
import { logError } from './log';
import { transcriptPath } from './sessionEntrypoint';
import { isOversize, slimRow } from './oversizeTranscript';
import { readTranscriptStream } from './transcriptLines';

/**
 * Putting back the messages the user sent in the MIDDLE of a running turn.
 *
 * Reported 2026-08-29, from the question card: text was already in the
 * composer, the card came up, it was sent anyway - and after the next window
 * reload it was not in the chat, while the model's answer to it still was.
 *
 * The card is not the cause. Measured with
 * `scripts/probe-send-during-question.mjs`: on the wire nothing is lost. A
 * send with no priority sits in the CLI's queue until the turn reaches a tool
 * boundary - which, with a question open, is the moment the card is answered -
 * and is then FOLDED into that same turn. The model reads it and replies to it.
 *
 * **What the CLI writes down for a folded message is not a `user` row.** It is
 *
 *   {"type":"attachment","parentUuid":"<the row it lands after>",
 *    "attachment":{"type":"queued_command","commandMode":"prompt",
 *                  "prompt":"...","source_uuid":"<the uuid we sent it with>"}}
 *
 * with `queue-operation` rows either side of it (`enqueue`, then `remove` with
 * `reason: "absorbed_mid_turn"`). And `getSessionMessages`, which is where
 * `resume()` gets the transcript, returns `user` and `assistant` rows and
 * nothing else - measured on a real session of this repo, 342 rows in the file
 * and the same 342 back, with the folded message in neither.
 *
 * **SDK 0.3.274 changed that half.** `getSessionMessages` now returns a folded
 * send itself, as a `user` row with `isQueuedCommand: true` and the uuid we
 * sent it with - 52 of 54 across three transcripts here, measured 2026-09-22.
 * `withFoldedSends` skips those as already present, so what this module still
 * puts back is the remainder, and the rewind rule lives on the SDK's flag too
 * (`isRewindPoint`, `rewindTargets`).
 *
 * So the message reached the model, was answered, and then vanished from the
 * panel at the next reload. Swept every transcript on this machine to size it:
 * **476 of them, across 81 of 1177 session transcripts** (re-derived
 * 2026-08-30; this read 469 across 100 of 1893 when it was written, and the
 * denominator does not reproduce - counted here as files that are not
 * `agent-*.jsonl`, and why the two disagree was not chased). Not a
 * question-card case at all - it is every steering message anyone has ever
 * typed mid-turn.
 *
 * This reads those rows straight out of the session's own `.jsonl` and splices
 * them back in. The precedent is `subagentHistory.ts`, which reads what
 * `getSessionMessages` does not return for the same reason.
 */

/** One message the CLI folded into a turn, and where it belongs. */
export type FoldedSend = {
  /** The uuid of the replayed message this goes back in after. */
  afterUuid: string;
  /** The uuid the send was made with, which is what says it is not a duplicate. */
  uuid: string;
  text: string;
};

type Row = {
  type?: unknown;
  uuid?: unknown;
  attachment?: { type?: unknown; commandMode?: unknown; prompt?: unknown; source_uuid?: unknown };
};

/** The two row types `getSessionMessages` gives back, which are the ones to anchor to. */
const REPLAYED = new Set(['user', 'assistant']);

/**
 * The text of a folded send, from either shape the CLI stores it in.
 *
 * `prompt` is a plain string on some and an array of content blocks on others -
 * 341 and 380 of the 469 on this machine, so neither is the odd case and
 * reading only the string form would drop more than half of them.
 */
function promptText(prompt: unknown): string {
  if (typeof prompt === 'string') {
    return prompt.trim();
  }
  if (!Array.isArray(prompt)) {
    return '';
  }
  return prompt
    .map((block) => {
      const text = (block as { type?: unknown; text?: unknown })?.text;
      return typeof text === 'string' ? text : '';
    })
    .join('')
    .trim();
}

/**
 * Every folded send in a raw transcript, in the order they were absorbed.
 *
 * **`commandMode` is what separates a person from the plumbing.** The same
 * attachment carries backgrounded-task notifications, which the CLI queues the
 * identical way: 252 of the 721 on this machine, every one of them
 * `commandMode: 'task-notification'` and every one of the other 469
 * `'prompt'`. The two sets do not overlap, so this is the whole filter - and
 * the notifications are already replayed through their own path in
 * `reducer/fold/user.ts`, so taking them too would double them.
 *
 * **The anchor is the nearest preceding `user` or `assistant` row**, which is
 * where the tool result that the fold interrupted sits, and therefore just
 * ahead of the reply the message provoked. The CLI's own `parentUuid` chain
 * says the same thing - checked, both rules agree on all 469 - but 33 of those
 * point at another `attachment`, a row the replay does not contain, so walking
 * back through what IS replayed is the rule that needs no second case.
 */
export function foldedSendsFrom(entries: unknown[]): FoldedSend[] {
  const folded: FoldedSend[] = [];
  entries.forEach((entry, index) => {
    const row = entry as Row;
    const attachment = row?.attachment;
    if (
      row?.type !== 'attachment' ||
      attachment?.type !== 'queued_command' ||
      attachment.commandMode !== 'prompt'
    ) {
      return;
    }
    // Not everything queued mid-turn was typed by the user. A message from
    // another session lands in this exact row, with its own `origin` nested
    // inside the attachment - and drawn as a send it put the raw
    // `<cross-session-message>` envelope in the transcript as though the user
    // had written it, which is how it was reported after a reload. It is
    // `peerMessages.ts`'s row, not this one's.
    if (isPeerAttachment(attachment)) {
      return;
    }
    const text = promptText(attachment.prompt);
    const uuid = typeof attachment.source_uuid === 'string' ? attachment.source_uuid : '';
    if (!text || !uuid) {
      return;
    }
    for (let before = index - 1; before >= 0; before -= 1) {
      const candidate = (entries[before] as Row)?.type;
      const anchor = (entries[before] as Row)?.uuid;
      if (typeof candidate === 'string' && REPLAYED.has(candidate) && typeof anchor === 'string') {
        folded.push({ afterUuid: anchor, uuid, text });
        return;
      }
    }
    // No message ahead of it in the transcript, so there is nothing to put it
    // after. A send folded into the very first turn cannot produce this - that
    // turn's own user row is above it - so this is the corrupt-file case, and
    // since `readFoldedSends` reads PAST a line it cannot parse, a single bad
    // line that happened to be the anchor row reaches here too.
  });
  return folded;
}

/**
 * The replayed transcript with the folded sends back in their places.
 *
 * `isQueuedCommand` is what stops the restored bubble from being offered as a
 * rewind point - the SDK's own flag for the same row, since 0.3.274 returns
 * most folded sends itself, so a row put back here and a row the SDK returned
 * read identically to everything downstream. A folded message never began a turn, so the CLI took no
 * checkpoint for it and there is nothing to undo back to - and counting it
 * would also shift every later turn index away from `rewindTargets()`, which
 * reads the untouched transcript.
 *
 * A send whose uuid is already a message in the replay is skipped: the
 * attachment is written when the message is ENQUEUED, so one that went on to
 * get a turn of its own would be in the transcript twice. None of the 469 on
 * this machine are - the CLI appears to write the row only once it is absorbed
 * - which is exactly why the guard is here rather than in a comment.
 */
export function withFoldedSends(replay: unknown[], folded: FoldedSend[]): unknown[] {
  const messages = withQueuedSendText(replay);
  if (folded.length === 0) {
    return messages;
  }
  const already = new Set(
    messages.map((message) => (message as { uuid?: unknown })?.uuid).filter(Boolean)
  );
  const wanted = folded.filter((send) => !already.has(send.uuid));
  if (wanted.length === 0) {
    return messages;
  }
  const out: unknown[] = [];
  for (const message of messages) {
    out.push(message);
    const uuid = (message as { uuid?: unknown })?.uuid;
    for (const send of wanted) {
      if (send.afterUuid === uuid) {
        out.push({
          type: 'user',
          parent_tool_use_id: null,
          uuid: send.uuid,
          isQueuedCommand: true,
          message: { role: 'user', content: send.text },
        });
      }
    }
  }
  return out;
}

/**
 * The folded sends the SDK now returns itself, drawn the way this module
 * always drew them: as their words.
 *
 * SDK 0.3.274 returns a folded send as a `user` row flagged `isQueuedCommand`,
 * and one that carried a screenshot comes back with its content as blocks -
 * `[image, text]`. The fold reads a user row's words only from string content
 * (a block array there is injected material, `fold/user.ts`), and the copy
 * `withFoldedSends` would have drawn is skipped as already present - so those
 * sends drew nothing at all. Measured 2026-09-22: 4 of 25 in one transcript
 * here vanished after a reload, which is the very defect this module exists
 * for. The words are kept and the image is not, which is exactly what this
 * module put back before the SDK started returning them; a screenshot with no
 * words is left as it came, as it was before.
 *
 * The same array back when there is nothing to rewrite.
 */
function withQueuedSendText(messages: unknown[]): unknown[] {
  let changed = false;
  const out = messages.map((entry) => {
    const row = entry as {
      type?: unknown;
      isQueuedCommand?: unknown;
      message?: { content?: unknown };
    };
    if (
      row?.type !== 'user' ||
      row.isQueuedCommand !== true ||
      !Array.isArray(row.message?.content)
    ) {
      return entry;
    }
    const text = promptText(row.message.content);
    if (!text) {
      return entry;
    }
    changed = true;
    return { ...row, message: { ...row.message, content: text } };
  });
  return changed ? out : messages;
}

/**
 * One stored session's transcript as rows, or none when anything goes wrong.
 *
 * Read once and handed to every reader that wants what `getSessionMessages`
 * throws away - the sends folded into a running turn (`foldedSendsFrom` below)
 * and the messages from other sessions (`peerMessages.ts`). It used to be one
 * read each, and the second of them was `readFileSync` on the extension host's
 * thread for a file that runs to megabytes.
 *
 * Failing to none is how a reopened session behaved before this, so a transcript
 * that cannot be read or parsed costs nothing beyond what it already cost.
 *
 * A line that cannot be read costs one send rather than the rest of the file,
 * which is `transcriptLines.ts`'s decision and matters most here: these sends
 * sit at the median halfway through their transcript, so stopping at a bad
 * line would silently lose about half a conversation's steering messages and
 * leave the model's answers to them in place. That is the exact report this
 * module was written to answer.
 *
 * Read as a stream because a long session outgrows one string, and past that
 * size the largest bodies are cut on the way in (`slimRow`).
 */
export async function readTranscriptEntries(dir: string, sessionId: string): Promise<unknown[]> {
  try {
    const file = transcriptPath(dir, sessionId);
    const oversize = await isOversize(file);
    const chunks = createReadStream(file, { highWaterMark: 1024 * 1024 });
    return (await readTranscriptStream(chunks, oversize ? slimRow : undefined)).entries;
  } catch (error) {
    logError('could not read the transcript of a session', error);
    return [];
  }
}
