/**
 * A stored session as the panel reads it back: the SDK's replay of the whole
 * conversation, compactions included, and one read of the file beside it.
 *
 * One function so that the two readers that number turns - the reopened tab
 * and the Rewind command - count the same list. They did not: the tab drew
 * the stretch before a compaction live and the picker read only what came
 * after it, and `targetForTurn` falls back to a turn's POSITION when its text
 * is not unique, which can name a different turn's files.
 */

import { getSessionMessages } from '@anthropic-ai/claude-agent-sdk';
import { withEarlierStretches } from './compactedHistory';
import { readTranscriptEntries } from './foldedSends';
import { logError } from './log';
import { isOversize, slimRow } from './oversizeTranscript';
import { transcriptPath } from './sessionEntrypoint';

export async function storedConversation(
  sessionId: string,
  dir: string
): Promise<{ messages: unknown[]; entries: unknown[] }> {
  // Started together: both open the same file and neither needs the other.
  const [messages, entries] = await Promise.all([
    getSessionMessages(sessionId, { dir }),
    readTranscriptEntries(dir, sessionId),
  ]);
  // The SDK reads the last stretch itself, bodies and all, and it goes into
  // the same one message as the rest.
  if (await isOversize(transcriptPath(dir, sessionId))) {
    messages.forEach(slimRow);
  }
  // Never fails the reopen: what came after the last compaction is still a
  // session to open, as it was before the earlier stretches were read.
  try {
    const whole = await withEarlierStretches(messages as unknown[], entries, async (earlier) =>
      // The SDK's own reading of the rows before a compaction. The store only
      // ever loads; `getSessionMessages` never writes through it.
      (await getSessionMessages(sessionId, {
        dir,
        sessionStore: {
          load: async () => earlier as never,
          append: async () => {},
        },
      })) as unknown[]
    );
    return { messages: whole, entries };
  } catch (error) {
    logError('could not read the conversation before a compaction', error);
    return { messages: messages as unknown[], entries };
  }
}
