/**
 * A terminal command's late end, put back where it started a turn.
 *
 * `SessionManager.notify` sends it marked `isSynthetic`, which SDK 0.3.332
 * asks of text that is not the user's. Measured 2026-11-28 with
 * `scripts/probe-late-end-synthetic.ts`, the mark changes what the CLI stores:
 *
 * - folded into a running turn, it is the usual `queued_command` attachment,
 *   now with `isMeta: true` and the text unchanged, which `foldedSends.ts`
 *   already puts back;
 * - sent to an idle session, it is a `user` row with `isMeta: true` whose
 *   text the CLI has prefixed with a line of its own
 *   (`[MESSAGE FROM NON-USER SOURCE - NOT USER INPUT]`), and
 *   `getSessionMessages` drops it - so a reopened tab drew the model's answer
 *   under a note that was no longer there.
 *
 * The CLI's line is matched by its shape, one bracketed first line, rather
 * than by its words, and left off: the fold recognises the row by our own tag
 * and draws its first line, which would otherwise be the CLI's.
 *
 * Nothing here imports `vscode` or the SDK.
 */

import { isTerminalLateEnd } from './terminalNames';
import { inFrontOfWhatTheyStarted } from './turnStarters';

/** The CLI's own first line on a marked send: one line, in brackets. */
const CLI_LABEL = /^\[[^\]\n]*\]\r?\n/;

/** A late end's text without the CLI's line, or nothing when it is not one. */
export function lateEndText(content: unknown): string | undefined {
  const text =
    typeof content === 'string'
      ? content
      : Array.isArray(content)
        ? content.map((block) => ((block as { text?: unknown })?.text ?? '')).join('')
        : '';
  const body = text.trimStart().replace(CLI_LABEL, '');
  return isTerminalLateEnd(body) ? body : undefined;
}

type Row = { type?: unknown; uuid?: unknown; isMeta?: unknown; message?: { content?: unknown } };

/**
 * `messages` with every idle late end back in front of the turn it started,
 * in the shape the fold already draws as a note: a synthetic `user` row.
 */
export function withLateEnds(messages: unknown[], entries: unknown[]): unknown[] {
  return inFrontOfWhatTheyStarted(messages, entries, (entry) => {
    const row = entry as Row | undefined;
    if (row?.type !== 'user' || row.isMeta !== true || typeof row.uuid !== 'string') {
      return undefined;
    }
    const text = lateEndText(row.message?.content);
    return text === undefined
      ? undefined
      : {
          uuid: row.uuid,
          drawn: {
            type: 'user',
            uuid: row.uuid,
            parent_tool_use_id: null,
            isSynthetic: true,
            message: { role: 'user', content: text },
          },
        };
  });
}
