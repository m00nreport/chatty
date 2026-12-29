/**
 * Finding a message another session sent, in time to draw it.
 *
 * **The stream is too late and there is no second opinion on it.** Measured
 * 2026-08-31 with `scripts/probe-peer-message.mjs`, twice: when a peer message
 * arrives, the CLI emits `command_lifecycle`, `system/init`, the whole reply,
 * and then a `result` - and the ONLY one of those carrying `origin` is the
 * result. So a card built from the stream cannot appear until the turn is
 * over, which on a turn that greps for a minute means the panel shows an
 * answer to nothing for that minute. Reported exactly that way the first time
 * it was tried live, and the card appeared the moment Stop was pressed.
 *
 * The transcript does not have that problem: the row is written when the
 * message is DELIVERED, ahead of the turn it starts. So the panel reads its
 * own transcript once at the top of each turn and draws what it finds there,
 * and keeps the result frame as the fallback for the case this read is too
 * early - each of them alone is enough, and `msg_id` keeps them from drawing
 * the same message twice.
 *
 * `vscode`-free, so the deciding is a unit test rather than something only the
 * dev-host window can see.
 */

/** What the panel posts for one incoming message, folded by `fold/peer.ts`. */
export type PeerFrame = {
  type: 'companion_peer';
  origin: Record<string, unknown>;
};

type Origin = { kind?: unknown; msg_id?: unknown; name?: unknown; body?: unknown };

type Row = {
  type?: unknown;
  uuid?: unknown;
  origin?: Origin | undefined;
  attachment?: { type?: unknown; prompt?: unknown; origin?: Origin | undefined } | undefined;
  message?: { content?: unknown };
};

/**
 * What identifies one incoming message across the two carriers.
 *
 * `msg_id` is the harness's own and is on both - the sender's tool result
 * reports the same value it stamps on the receiver's row. The fallback exists
 * for a sender too old to send one, where drawing twice is still worse than
 * the small chance that two identical messages from one sender collapse into
 * one card.
 */
export function peerKey(origin: Record<string, unknown>, text = ''): string {
  const id = origin.msg_id;
  if (typeof id === 'string' && id) {
    return id;
  }
  const name = typeof origin.name === 'string' ? origin.name : '';
  const body = typeof origin.body === 'string' ? origin.body : text;
  return `${name}\u0000${body}`;
}

/**
 * The value of `origin.kind` on a message from another session.
 *
 * Exported because the panel scans raw transcript BYTES for this word before
 * decoding a slice, and a third spelling of it would be the expensive kind of
 * drift: that scan is an early `return`, so a disagreement does not draw a
 * wrong card, it draws no live peer card ever again, with nothing on screen
 * and nothing in a log. The panel builds its needle from this.
 *
 * A string and not a `Buffer`, because this module has no imports on purpose -
 * the webview reducer imports `peerKey` from it, and `test/
 * webviewBundleBoundary.test.ts` names this file. `Buffer` here would compile,
 * pass the unit suite, and break the panel in the browser.
 */
export const PEER_KIND = 'peer';

/**
 * The `origin` of a row, wherever the CLI happened to put it.
 *
 * **There are two storage shapes and only the first is obvious.** A message
 * delivered while the session was IDLE is a `type: 'user'` row carrying
 * `origin`. One delivered while a turn was RUNNING is queued instead, and is
 * filed as an `attachment` of `queued_command` with the origin nested inside
 * it - measured 2026-09-01, after the second kind came back as a raw envelope
 * on a reload. `foldedSends.ts` reads that same row for the user's own
 * mid-turn sends, which is why it now skips the ones that are somebody else's.
 */
function originOf(entry: unknown): Record<string, unknown> | undefined {
  const row = entry as Row | undefined;
  const origin = row?.origin ?? row?.attachment?.origin;
  if (!origin || origin.kind !== PEER_KIND) {
    return undefined;
  }
  return origin as Record<string, unknown>;
}

/**
 * Whether a stored row is a message from another session.
 *
 * Exported for `apiErrorBranch.ts`, which must leave these rows alone: they
 * are `type: 'user'` rows like any other, so a splice that restores them by
 * their shape would hand the fold the raw `<cross-session-message>` envelope
 * AND put the uuid in the replay - which is what `withPeerMessages` below
 * skips on, so the card would never be built at all. One predicate rather than
 * a second reading of `origin`, because the two have to agree about what a
 * peer row is and a rule written twice is a rule that drifts.
 */
export function isPeerRow(entry: unknown): boolean {
  return originOf(entry) !== undefined;
}

/**
 * The readable text of a row that is a message from another session, or
 * nothing when it is not one.
 *
 * `rewind.ts` asks, because the picker lists this row too - it is a real
 * `type: 'user'` row with a uuid, so the CLI can rewind to it - and it was
 * labelling it with the raw wire text: `Another Claude session sent a message:
 * <cross-session-message from="uds:...`. The body is the same sentence the
 * card draws.
 */
export function peerBodyOf(entry: unknown): string | undefined {
  const origin = originOf(entry);
  const body = origin?.body;
  return typeof body === 'string' && body.trim() ? body.trim() : undefined;
}

/**
 * Whether a queued attachment is somebody else's message rather than the
 * user's own send. `foldedSends.ts` asks, so the two do not both draw it.
 */
export function isPeerAttachment(attachment: unknown): boolean {
  return originOf({ attachment }) !== undefined;
}

/**
 * The row a peer entry should be REPLAYED as.
 *
 * A queued attachment is not a shape the transcript fold reads, so it is
 * turned into the user row the idle path would have written - with
 * `isQueuedCommand`, the SDK's own flag for a folded row and what stops it
 * being counted as a turn: it is not one
 * in `rewind.ts`'s reading of the file either, since that walks `type: 'user'`
 * rows and an attachment is not one.
 */
function replayRow(entry: unknown): unknown {
  const row = entry as Row | undefined;
  if (row?.origin) {
    return entry;
  }
  const attachment = row?.attachment;
  return {
    type: 'user',
    parent_tool_use_id: null,
    uuid: row?.uuid,
    isQueuedCommand: true,
    origin: attachment?.origin,
    message: { role: 'user', content: attachment?.prompt ?? '' },
  };
}

/** When the CLI wrote the row, in epoch ms, or 0 when it does not say. */
function writtenAt(entry: unknown): number {
  const stamp = (entry as { timestamp?: unknown } | undefined)?.timestamp;
  if (typeof stamp !== 'string') {
    return 0;
  }
  const at = Date.parse(stamp);
  return Number.isFinite(at) ? at : 0;
}

function textOf(entry: unknown): string {
  const content = (entry as Row | undefined)?.message?.content;
  return typeof content === 'string' ? content : '';
}

/**
 * Every peer row in a transcript that has not been drawn yet, marking each as
 * drawn.
 *
 * `seen` is the panel's own set for the life of the tab, and it is SEEDED from
 * the stored transcript on resume - without that, reopening a conversation
 * that already contains one would post it again on the next turn and stack a
 * second card on top of the one the history already drew.
 */
export function unseenPeerFrames(
  entries: unknown[],
  seen: Set<string>,
  after = 0
): PeerFrame[] {
  const frames: PeerFrame[] = [];
  for (const entry of entries) {
    const origin = originOf(entry);
    if (!origin) {
      continue;
    }
    const key = peerKey(origin, textOf(entry));
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    // Older than the tab itself, so it belongs to the conversation's history
    // and the history post has already drawn it where it happened. Marked seen
    // rather than skipped, so a later read cannot change its mind. A row with
    // no readable timestamp is treated as new: the fallback would draw it
    // anyway, and a card in the wrong place beats a message that vanishes.
    const written = writtenAt(entry);
    if (after > 0 && written > 0 && written < after) {
      continue;
    }
    frames.push({ type: 'companion_peer', origin });
  }
  return frames;
}

/**
 * The other session's name, said the way a person would.
 *
 * Reported twice, both times within a minute of reaching the screen.
 * `claude-code-companion-a8` tells a reader nothing about who sent it, and
 * every session working in this repository is called that. It is the CLI's own
 * name for a session - the working directory's last segment, plus a couple of
 * hex characters to tell two of them apart - and it is ALL there is: a local
 * sender stamps no session id and the address is a named pipe.
 *
 * So the folder is the only real information in it, and it is worth saying
 * only when it is a DIFFERENT folder. The hex suffix was shown beside it for
 * one round and taken straight back out: it distinguishes two sessions in one
 * folder, but a reader cannot know that, and an identifier nobody can read is
 * noise on the card. It stays in the tooltip, where the full name is.
 *
 * **The same-folder case says "another session" and nothing more.** It read
 * "another session here" for one round, and the first question it got was
 * whether "here" meant this MACHINE - a fair reading, and one this comparison
 * cannot support: it knows which folder the sender is in and nothing about
 * where it is running. Saying less is the honest fix.
 */
export function describeSender(name: string, folder: string): string {
  const trimmed = name.trim();
  const match = /^(.*)-[0-9a-f]{2,}$/i.exec(trimmed);
  if (!match) {
    return trimmed;
  }
  const slug = match[1];
  const here = folder
    .replace(/[\\/]+$/, '')
    .split(/[\\/]/)
    .pop();
  const same = here !== undefined && slug.toLowerCase() === here.toLowerCase();
  return same ? 'another session' : slug;
}

/**
 * The replayed transcript with the incoming messages put back into it.
 *
 * **`getSessionMessages` does not return them at all.** Not the `origin`
 * field - the whole row. Measured 2026-09-01 across three real sessions: four
 * peer rows on disk, `0 with a peer origin` and `0 rows carrying the envelope`
 * in the replay of every one. So a message from another session vanished from
 * the conversation on the next window reload, which is how it was reported.
 * `foldedSends.ts` exists for the same reason and says so in as many words;
 * this is that pattern applied to the other row the reader drops.
 *
 * The anchor is the nearest row ABOVE it that the replay did keep, rather than
 * its own `parentUuid`: of those same four rows, three pointed at an
 * `assistant` row that is in the replay and one pointed at a `system` row that
 * is not. Walking back needs no second case for that.
 */
export function withPeerMessages(messages: unknown[], entries: unknown[]): unknown[] {
  const uuids = new Set(
    messages.map((message) => (message as { uuid?: unknown })?.uuid).filter(Boolean)
  );
  const leading: unknown[] = [];
  const after = new Map<unknown, unknown[]>();
  // One forward pass carrying the last surviving uuid seen, rather than a walk
  // back from each peer row: the anchor is the same either way and this cannot
  // degrade to a scan of the whole prefix per row.
  let anchor: unknown;
  for (const entry of entries) {
    const uuid = (entry as { uuid?: unknown })?.uuid;
    if (!originOf(entry) || uuids.has(uuid)) {
      if (uuid && uuids.has(uuid)) {
        anchor = uuid;
      }
      continue;
    }
    const row = replayRow(entry);
    if (anchor === undefined) {
      leading.push(row);
    } else {
      const bucket = after.get(anchor);
      if (bucket) {
        bucket.push(row);
      } else {
        after.set(anchor, [row]);
      }
    }
  }
  if (leading.length === 0 && after.size === 0) {
    return messages;
  }
  const out: unknown[] = [...leading];
  for (const message of messages) {
    out.push(message);
    const behind = after.get((message as { uuid?: unknown })?.uuid);
    if (behind) {
      out.push(...behind);
    }
  }
  return out;
}

/** Mark everything a stored transcript already holds, drawing nothing. */
export function markPeerRows(entries: unknown[], seen: Set<string>): void {
  // The same walk with its answer thrown away, rather than a second copy of
  // it: with no floor, `unseenPeerFrames` marks every row it sees. Written out
  // twice at first, which put the key rule - the thing both halves of the
  // panel have to agree on - in two places that could drift apart.
  void unseenPeerFrames(entries, seen);
}
