/**
 * The compaction a reopened transcript went through, put back where the SDK's
 * replay lost it.
 *
 * **The replay keeps the summary and drops everything that says what it is.**
 * Measured 2026-09-21 on a real `/compact` and then across every compacted
 * transcript on disk, 12 of 12: the file holds the `compact_boundary` row and,
 * on the very next line, the summary as a `user` row carrying
 * `isCompactSummary: true` with the boundary's uuid as its `parentUuid` - and
 * the boundary naming the summary's uuid back, as `preservedSegment.anchorUuid`.
 * Not always the very next line any more: by 2026-12-18 a third of summaries
 * hung under attachment rows instead (`boundaryAbove`); the anchor still
 * named the summary on all 53.
 * `getSessionMessages` walks the parent chain from the last message, so it
 * returns the summary - as the FIRST row, since the boundary's own parent is
 * null - stripped of every flag, and never returns the boundary at all. What a
 * reopened tab drew from that was a wall of "This session is being continued
 * from a previous conversation..." in the user's own bubble, numbered as a
 * turn the Rewind picker offered, with no line anywhere saying the context
 * had been compacted.
 *
 * The live stream draws the pair right: the boundary, then the summary as a
 * `user` frame with `isSynthetic: true`, which `fold/notices.ts` folds under
 * the line. So this makes the stored rows look like the live ones - the
 * boundary in the SDK's wire shape in front of the summary, and the summary
 * stamped `isSynthetic` - rather than teaching the fold a second shape.
 * `rewind.ts` reads the same flag, so the stamp also takes the summary out of
 * the picker.
 *
 * Nothing here imports `vscode` or the SDK.
 */

import { uuidOf } from './apiErrorBranch';

/** A raw transcript row, as `readTranscriptEntries` hands it over. */
export type Row = {
  type?: unknown;
  subtype?: unknown;
  uuid?: unknown;
  parentUuid?: unknown;
  logicalParentUuid?: unknown;
  isCompactSummary?: unknown;
  timestamp?: unknown;
  compactMetadata?: unknown;
};

/** A compaction's summary, as the file writes it - the one test for it, used by every reader. */
export function isCompactSummary(row: unknown): boolean {
  const value = row as Row | null | undefined;
  return value?.type === 'user' && value.isCompactSummary === true;
}

/** A row that reached one of the maps below, so `uuidOf` has already proved its uuid. */
export type Keyed = Row & { uuid: string };

/**
 * How far up from a summary the boundary is looked for. Swept 2026-12-18 over
 * the 39 compacted transcripts on this disk: 36 of 53 summaries hang directly
 * under their boundary, the rest 4, 9 or 10 rows below, under attachments.
 */
const BOUNDARY_REACH = 20;

/**
 * The compaction boundary a summary row hangs under, or nothing.
 *
 * Usually the summary's own parent, but not always: swept 2026-12-18 over
 * every compacted transcript on this disk, 13 of 42 summaries had an
 * `attachment` row between the two, so a lookup by `parentUuid` alone found
 * no boundary and the line went in bare. So this walks up, through anything that is not a
 * message, and gives up at the first message - a summary with a user or
 * assistant row above it before any boundary is not one this can place.
 */
export function boundaryAbove(summary: Row, rows: ReadonlyMap<string, Keyed>): Keyed | undefined {
  let at: Row = summary;
  for (let step = 0; step < BOUNDARY_REACH; step += 1) {
    const parent = typeof at.parentUuid === 'string' ? rows.get(at.parentUuid) : undefined;
    if (!parent || parent.type === 'user' || parent.type === 'assistant') {
      return undefined;
    }
    if (parent.subtype === 'compact_boundary') {
      return parent;
    }
    at = parent;
  }
  return undefined;
}

/** Every row of the file that has a uuid, by it. */
export function rowsByUuid(entries: unknown[]): Map<string, Keyed> {
  const rows = new Map<string, Keyed>();
  for (const entry of entries) {
    const uuid = uuidOf(entry);
    if (uuid) {
      rows.set(uuid, entry as Keyed);
    }
  }
  return rows;
}

type Metadata = {
  trigger?: unknown;
  preTokens?: unknown;
  postTokens?: unknown;
  durationMs?: unknown;
  preservedSegment?: unknown;
};

/**
 * `preservedSegment` in the shape the SDK sends it, when the file has one.
 *
 * This is the link between the boundary and the summary - `anchorUuid` IS the
 * summary's uuid, on all 12 pairs on this disk (swept 2026-09-21) - so it is
 * the one part of the preserved segment the panel reads, and the reason the
 * whole three-uuid object is carried across rather than dropped like the rest
 * of the file's metadata. Carried verbatim rather than rebuilt: an object with
 * only the field we happen to want, wearing the name of one that has three,
 * is the kind of half-shape a later reader trips over.
 */
function preservedSegment(metadata: Metadata): Record<string, unknown> | undefined {
  const segment = metadata.preservedSegment as
    | { headUuid?: unknown; anchorUuid?: unknown; tailUuid?: unknown }
    | undefined;
  if (typeof segment?.anchorUuid !== 'string') {
    return undefined;
  }
  return {
    preserved_segment: {
      ...(typeof segment.headUuid === 'string' ? { head_uuid: segment.headUuid } : {}),
      anchor_uuid: segment.anchorUuid,
      ...(typeof segment.tailUuid === 'string' ? { tail_uuid: segment.tailUuid } : {}),
    },
  };
}

/**
 * The boundary as the stream would have sent it: `compact_metadata` in
 * snake_case, holding the fields `session/compaction.ts` reads. The rest of
 * the file's metadata (the cumulative drop, the discovered tools, the ordered
 * list of preserved uuids) has no reader in the panel and is left behind on
 * purpose - a field carried "for completeness" is a field nobody notices has
 * the wrong shape.
 */
function asBoundaryMessage(row: Keyed | undefined): unknown {
  const metadata = row?.compactMetadata as Metadata | undefined;
  return {
    type: 'system',
    subtype: 'compact_boundary',
    ...(row ? { uuid: row.uuid } : {}),
    session_id: '',
    parent_tool_use_id: null,
    ...(typeof row?.timestamp === 'string' ? { timestamp: row.timestamp } : {}),
    ...(metadata
      ? {
          compact_metadata: {
            ...(metadata.trigger !== undefined ? { trigger: metadata.trigger } : {}),
            ...(metadata.preTokens !== undefined ? { pre_tokens: metadata.preTokens } : {}),
            ...(metadata.postTokens !== undefined ? { post_tokens: metadata.postTokens } : {}),
            ...(metadata.durationMs !== undefined ? { duration_ms: metadata.durationMs } : {}),
            ...preservedSegment(metadata),
          },
        }
      : {}),
  };
}

/**
 * `messages` as `getSessionMessages` returned them, with a boundary in front
 * of every summary it kept and the summary marked as the CLI's own.
 *
 * The boundary is looked up from the summary's `parentUuid`, which is how the
 * file links the two (`boundaryAbove`). When the file has no such row the boundary goes in
 * bare: the summary is proof enough that a compaction happened - the CLI
 * writes one for no other reason - and a bare boundary draws "Context
 * compacted" with no numbers, the same line the fold already draws for
 * metadata that never arrived.
 *
 * Returns the same array when there is nothing to do, so a caller can tell.
 */
export function withCompactBoundaries(messages: unknown[], entries: unknown[]): unknown[] {
  // Only the summaries first: few transcripts hold a compaction at all, so
  // the common reopen is the one that indexes nothing more.
  const summaries = new Map<string, Keyed>();
  for (const entry of entries) {
    const row = entry as Row | undefined;
    const uuid = uuidOf(row);
    if (uuid && isCompactSummary(row)) {
      summaries.set(uuid, row as Keyed);
    }
  }
  if (summaries.size === 0) {
    return messages;
  }
  const rows = rowsByUuid(entries);

  let changed = false;
  const out: unknown[] = [];
  for (const message of messages) {
    const uuid = uuidOf(message);
    const summary = uuid === undefined ? undefined : summaries.get(uuid);
    if (!summary) {
      out.push(message);
      continue;
    }
    out.push(asBoundaryMessage(boundaryAbove(summary, rows)));
    out.push({ ...(message as object), isSynthetic: true });
    changed = true;
  }
  return changed ? out : messages;
}
