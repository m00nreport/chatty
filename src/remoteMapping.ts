import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { IMAGE_MEDIA_TYPES, type ImageAttachment, type ImageMediaType } from './types';

/**
 * Whether a panel that has just come up should be on claude.ai, as which
 * session, and when.
 *
 * Three inputs and they are not equal in weight. A tab that was connected when
 * the window went away comes back connected whatever else is true - that is
 * what makes a reload a reload. Otherwise an explicit off in THIS tab beats the
 * setting, because a switch that the next reload undoes is not a switch.
 *
 * The setting waits for the first message rather than firing when the tab
 * opens, and the reason is the session NAME. The CLI takes it once, when it
 * opens the session on claude.ai, so connecting at open would list every
 * session on the phone as "Chatty" - the tab's title before
 * anything has been typed into it. Waiting also keeps tabs
 * that were opened and never used off claude.ai entirely, which is the right
 * answer for a session with nothing in it.
 */
export function remoteOnOpen(state: {
  /** The `remoteAtStartup` setting. */
  atStartup: boolean;
  /** This tab's own off, remembered across the reload. */
  declined: boolean;
  /** A session on claude.ai this tab was attached to before the reload. */
  resume?: string;
}): { when: 'never' } | { when: 'now'; resume: string } | { when: 'first-message' } {
  if (state.resume) {
    return { when: 'now', resume: state.resume };
  }
  if (state.declined || !state.atStartup) {
    return { when: 'never' };
  }
  return { when: 'first-message' };
}

/** A message typed on the phone: what the panel draws of it. */
export type RemotePrompt = { text: string; images: ImageAttachment[] };

/**
 * A message typed on the phone, as text and images.
 *
 * Measured 2026-08-25, and the CLI's echo carries the same shape on
 * 2026-10-13: an iOS message arrives with `content` as a plain string. The
 * block form is handled too, because an attachment cannot arrive any other
 * way. Only for drawing - the CLI has already taken the message itself - so an
 * image format the panel cannot show is simply left out.
 */
export function inboundPrompt(message: SDKMessage): RemotePrompt | undefined {
  if (message.type !== 'user') {
    return undefined;
  }
  const content = (message as { message?: { content?: unknown } }).message?.content;
  if (typeof content === 'string') {
    return content.trim() ? { text: content, images: [] } : undefined;
  }
  if (!Array.isArray(content) || content.length === 0) {
    return undefined;
  }
  const text: string[] = [];
  const images: ImageAttachment[] = [];
  for (const block of content as {
    type?: string;
    text?: string;
    source?: Record<string, unknown>;
  }[]) {
    if (block.type === 'text' && typeof block.text === 'string') {
      text.push(block.text);
    }
    if (block.type === 'image' && block.source?.type === 'base64') {
      const mediaType = block.source.media_type as ImageMediaType;
      if (IMAGE_MEDIA_TYPES.includes(mediaType) && typeof block.source.data === 'string') {
        images.push({ mediaType, data: block.source.data });
      }
    }
  }
  return { text: text.join('\n'), images };
}

/**
 * Whether the CLI echoed this frame back under `--replay-user-messages`.
 *
 * Every message the panel queued comes back that way, and none of them is new
 * to the panel - `ownEcho` names those, and they are dropped. A phone message
 * comes back the same way and IS new - `remotePrompt` picks it out. The CLI
 * also marks some notices of its own as replays, with or without the flag,
 * and those carry on as they always did.
 */
export function isReplay(message: SDKMessage): boolean {
  return message.type === 'user' && (message as { isReplay?: unknown }).isReplay === true;
}

/**
 * The CLI handing back something this side queued, by the uuid it went with.
 *
 * `echoes` is every uuid pushed into the CLI's input - the user's sends AND
 * the host's own notes (`notify`), which `sentUuids` leaves out on purpose.
 */
export function ownEcho(message: SDKMessage, echoes: ReadonlySet<string>): boolean {
  const uuid = (message as { uuid?: unknown }).uuid;
  return isReplay(message) && typeof uuid === 'string' && echoes.has(uuid);
}

/**
 * A message typed on the phone, out of the CLI's echo of everything it took.
 *
 * Measured 2026-10-13: the panel's own send comes back under the uuid it was
 * sent with and no `origin`; a phone message comes back under a uuid the panel
 * never minted and `origin: { kind: 'human' }`. Since SDK 0.3.346 the panel
 * stamps that origin on its own sends too (`sendMessage`'s `byPerson`), so
 * the origin alone no longer tells them apart: the uuid check in `ownEcho`,
 * asked first, is what keeps the panel's echo out.
 */
export function remotePrompt(message: SDKMessage, echoes: ReadonlySet<string>): RemotePrompt | undefined {
  if (!isReplay(message) || ownEcho(message, echoes)) {
    return undefined;
  }
  return (message as { origin?: { kind?: unknown } }).origin?.kind === 'human'
    ? inboundPrompt(message)
    : undefined;
}
