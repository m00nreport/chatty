import { IDLE_MARK } from '../../../src/idleMark';
import { formatTokens } from './usage';
import type { WaitingLine } from './waiting';

/**
 * The line a compaction leaves in the transcript.
 *
 * A compaction is the CLI folding the conversation so far into a summary and
 * carrying on from that. It happens silently today, and it is precisely the
 * moment after which the model stops remembering how the session started - so
 * from the outside it is indistinguishable from a bug. A line at the place it
 * happened is the whole fix: it says the forgetting was deliberate, and where.
 *
 * Everything here comes off `compact_metadata`, and only `pre_tokens` is
 * guaranteed by the typings - so each figure is optional in the sentence
 * rather than assumed into it.
 */

type BoundaryLike = {
  type?: unknown;
  subtype?: unknown;
  compact_metadata?: unknown;
  /**
   * `IDLE_MARK`, set by the host on a compaction the panel itself asked for
   * while the session sat idle (`src/idleCompaction.ts`), live and on a
   * reopened session alike. Its trigger reads `manual`, which would say "by
   * hand".
   */
  [IDLE_MARK]?: unknown;
};

type StatusLike = {
  type?: unknown;
  subtype?: unknown;
  status?: unknown;
  compact_result?: unknown;
  compact_error?: unknown;
};

type MetadataLike = {
  trigger?: unknown;
  pre_tokens?: unknown;
  post_tokens?: unknown;
  duration_ms?: unknown;
  preserved_messages?: unknown;
  preserved_segment?: unknown;
};

export type CompactionLine = {
  /** The divider's own words. */
  text: string;
  /** What it means, for anyone who hovers. */
  title: string;
  /**
   * The uuid of the summary the CLI replays after this boundary, when the
   * boundary named one - so the fold can attach that row by identity instead
   * of by it happening to arrive next.
   *
   * Two fields carry it and the SDK types both optional: `preserved_messages`
   * "supersedes preserved_segment", and each is "unset when compaction
   * summarizes everything". Every boundary on this disk carries both and they
   * agree - 12 of 12, swept 2026-09-21 - so the order between them is
   * untested and the absence is the case to plan for.
   */
  anchorUuid?: string;
};

/** `anchor_uuid` off whichever of the two relink fields the boundary carries. */
function anchorFrom(metadata: MetadataLike): string | undefined {
  for (const field of [metadata.preserved_messages, metadata.preserved_segment]) {
    const anchor = (field as { anchor_uuid?: unknown } | undefined)?.anchor_uuid;
    if (typeof anchor === 'string' && anchor) {
      return anchor;
    }
  }
  return undefined;
}

/**
 * A compaction as it HAPPENS, from the status frame - the boundary above is
 * the receipt, and it arrives when the fold is already over.
 *
 * That gap is the whole reason this exists. A full window folds for as long as
 * it takes to summarise the conversation, and until 2026-08-30 the panel spent
 * that under a strip reading "Thinking" with the context pill sat at 100% -
 * reported as the session doing nothing at all. The frames are measured, not
 * read off the typings (`scripts/probe-compaction-status.mjs`): `/compact` on a
 * live session emits
 *
 *   {type: 'system', subtype: 'status', status: 'compacting'}
 *   {type: 'system', subtype: 'status', status: null, compact_result: 'failed',
 *    compact_error: 'Not enough messages to compact.'}
 *
 * `status: 'requesting'` rides the same frame at the top of every turn and is
 * none of this file's business.
 */
export type CompactionProgress =
  | { kind: 'started' }
  /** Over, and the boundary line says what it did. */
  | { kind: 'finished' }
  /** Over, and it did not happen. The reason is the whole point of the line. */
  | { kind: 'failed'; error?: string };

export function compactionProgress(message: StatusLike): CompactionProgress | undefined {
  if (message.type !== 'system' || message.subtype !== 'status') {
    return undefined;
  }
  if (message.status === 'compacting') {
    return { kind: 'started' };
  }
  if (message.compact_result === 'failed') {
    return {
      kind: 'failed',
      error: typeof message.compact_error === 'string' ? message.compact_error : undefined,
    };
  }
  if (message.compact_result === 'success') {
    return { kind: 'finished' };
  }
  return undefined;
}

/**
 * The key both compaction lines are filed under, so the whole life of one
 * occupies a single row: started, then failed, is one line replaced rather
 * than two lines stacked. Exported because the fold clears by it.
 */
export const COMPACTING_KEY = 'compacting';

/**
 * What a compaction says while it runs, in the same shape a pause says it.
 *
 * A `WaitingLine` rather than a kind of its own: it is a line in the
 * transcript AND the heading the live strip shows, which is exactly the pair
 * `waiting.ts` already defines, and reusing it means the fold has one path for
 * both. What makes it a pause in the panel's sense is not that the CLI is
 * idle - it is busy - but that the turn is spending time on something other
 * than the answer, with nothing else on screen to say so.
 *
 * Nothing for `finished`: `compactionLine` below draws the boundary with the
 * numbers on it moments later, which is the better record.
 */
export function compactingLine(progress: CompactionProgress): WaitingLine | undefined {
  if (progress.kind === 'started') {
    return {
      key: COMPACTING_KEY,
      text: 'Folding the conversation into a summary',
      label: 'Compacting',
      title:
        'Summarizing the conversation to make room. Claude keeps the summary, not every detail.',
      tone: 'quiet',
      busy: true,
    };
  }
  if (progress.kind === 'failed') {
    // The reason is the whole point of this one: there is no boundary line
    // when a fold does not happen, and a window still full afterwards has
    // nothing else explaining it.
    return {
      key: COMPACTING_KEY,
      text: progress.error
        ? `The conversation could not be compacted: ${progress.error}`
        : 'The conversation could not be compacted',
      label: 'Compaction failed',
      title: 'Nothing was summarized, so the conversation is still as full.',
      tone: 'warn',
    };
  }
  return undefined;
}

/** A token count worth printing: real, finite and above zero. */
function counted(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

/** A duration as a person would say it. Sub-second is not worth a clause. */
function took(value: unknown): string | undefined {
  const ms = counted(value);
  if (ms === undefined || ms < 1000) {
    return undefined;
  }
  const seconds = Math.round(ms / 1000);
  return seconds < 60 ? `${seconds}s` : `${Math.round(seconds / 60)}m`;
}

/**
 * The line, or nothing when the message is not a compaction boundary.
 *
 * A boundary with no readable metadata still gets a line: the fact that a
 * compaction HAPPENED is the part worth showing, and the numbers are the
 * detail.
 */
/**
 * Each cause's words. The reason is the part a line alone cannot carry, and
 * it is the answer to the question the compaction itself raises.
 */
const BY_CAUSE = {
  idle: {
    opening: 'Context compacted while idle',
    why: 'The chat above was summarized while you were away, so your next message costs less. To turn this off, set "idleCompaction": false in settings.json.',
  },
  manual: {
    opening: 'Context compacted by hand',
    why: 'The chat above was summarized because you asked.',
  },
  full: {
    opening: 'Context compacted',
    why: 'The chat above was summarized because the conversation was full.',
  },
};

export function compactionLine(message: BoundaryLike): CompactionLine | undefined {
  if (message.type !== 'system' || message.subtype !== 'compact_boundary') {
    return undefined;
  }
  const metadata: MetadataLike =
    typeof message.compact_metadata === 'object' && message.compact_metadata !== null
      ? (message.compact_metadata as MetadataLike)
      : {};

  const { opening, why } =
    BY_CAUSE[
      message[IDLE_MARK] === true ? 'idle' : metadata.trigger === 'manual' ? 'manual' : 'full'
    ];
  const before = counted(metadata.pre_tokens);
  const after = counted(metadata.post_tokens);

  let text = opening;
  if (before !== undefined && after !== undefined) {
    text = `${opening}, ${formatTokens(before)} to ${formatTokens(after)}`;
  } else if (before !== undefined) {
    text = `${opening} at ${formatTokens(before)}`;
  }

  const elapsed = took(metadata.duration_ms);
  const title = elapsed ? `${why} It took ${elapsed}.` : why;

  const anchorUuid = anchorFrom(metadata);
  return { text, title, ...(anchorUuid ? { anchorUuid } : {}) };
}
