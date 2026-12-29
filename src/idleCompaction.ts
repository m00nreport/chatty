/**
 * Compacting a long conversation while it sits idle, before its prompt cache
 * expires - the host's half.
 *
 * Claude Code does this by itself in the terminal, in its VS Code extension and
 * in Claude Desktop. In a
 * session this panel starts it did not: measured 2026-11-01 with
 * `scripts/probe-idle-compaction.mjs`, a 233K-token session left idle for 62
 * minutes was never compacted, and its next message wrote all 240K tokens of
 * the cache again. Claude Code's settings reference names the kinds of session
 * it does this for, and one started through the Agent SDK is not among them.
 *
 * So the panel does what the CLI would: shortly before the hour is up it asks
 * for `/compact`, which reads the conversation from the still-warm cache at a
 * tenth of the price instead of paying to write all of it again on the next
 * message. The webview decides WHEN (`webview-ui/src/session/idleCompaction.ts`);
 * this decides WHETHER, from the user's own settings and the CLI's own count
 * of the context, and remembers which compactions were ours so a reopened
 * session still says so.
 *
 * The rules follow the CLI's documented settings
 * (https://code.claude.com/docs/en/settings-reference#idlecompaction and
 * `CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS` in the env-vars page): `idleCompaction: false`
 * or auto-compact off turns it off, so does `DISABLE_COMPACT` or
 * `DISABLE_AUTO_COMPACT`, and the floor is
 * `max(100000, CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS ?? 200000)` tokens.
 *
 * Nothing here imports `vscode` or the SDK.
 */
import { uuidOf } from './apiErrorBranch';
import { IDLE_MARK } from './idleMark';
import { cacheTtlOfUsage, madeRequest } from './usageCounts';
import type { LastRequest } from './usageCounts';
import { rememberForSession, valueForSession } from './sessionState';
import type { BySession } from './sessionState';

export { IDLE_MARK };

/** Where the boundaries this panel started are remembered, per session. */
export const IDLE_COMPACTIONS_KEY = 'claudeCodeCompanion.idleCompactions';

const DEFAULT_MIN_TOKENS = 200_000;
const FLOOR_MIN_TOKENS = 100_000;
const KEPT_PER_SESSION = 50;

type Env = Record<string, string | undefined>;

/** The CLI's reading of a switch variable: `1`, `true`, `yes` or `on`. */
function switchedOn(value: string | undefined): boolean {
  return /^(1|true|yes|on)$/i.test((value ?? '').trim());
}

/** The settings this reads, as `resolveSettings()` answers them. */
export type IdleCompactionSettings = {
  idleCompaction?: boolean;
  autoCompactEnabled?: boolean;
  env?: Env;
};

/**
 * The context, in tokens, at which an idle session is worth compacting - or
 * undefined when the user's settings turn idle compaction off. The `env`
 * block of a settings file counts as well as the process's own environment,
 * because the CLI reads both.
 */
export function idleCompactThreshold(settings: IdleCompactionSettings, env: Env): number | undefined {
  if (settings.idleCompaction === false || settings.autoCompactEnabled === false) {
    return undefined;
  }
  const merged = { ...env, ...(settings.env ?? {}) };
  if (switchedOn(merged.DISABLE_COMPACT) || switchedOn(merged.DISABLE_AUTO_COMPACT)) {
    return undefined;
  }
  const asked = Number(merged.CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS);
  return Math.max(FLOOR_MIN_TOKENS, Number.isFinite(asked) && asked > 0 ? asked : DEFAULT_MIN_TOKENS);
}

export type IdleCompactions = BySession<string[]>;

const isUuidList = (value: unknown): boolean =>
  Array.isArray(value) && value.every((uuid) => typeof uuid === 'string');

/** The boundary uuids remembered for one session, whatever the store holds. */
export function idleCompactionsFor(store: IdleCompactions | undefined, sessionId: string | undefined): string[] {
  return valueForSession<string[]>(store, sessionId, isUuidList) ?? [];
}

/** The store with `uuid` filed under `sessionId`, by the per-session store's own cap and eviction. */
export function withIdleCompaction(
  store: IdleCompactions | undefined,
  sessionId: string,
  uuid: string
): IdleCompactions {
  const kept = idleCompactionsFor(store, sessionId).filter((known) => known !== uuid);
  return rememberForSession(store, sessionId, [...kept, uuid].slice(-KEPT_PER_SESSION));
}

/** A compaction boundary, as the stream and the restored transcript both carry it. */
export function isCompactBoundary(row: unknown): boolean {
  const value = row as { type?: unknown; subtype?: unknown } | null;
  return value?.type === 'system' && value.subtype === 'compact_boundary';
}

/** The `/compact` command row the CLI writes into the transcript after the boundary. */
function isCompactCommand(row: unknown): boolean {
  const value = row as { type?: unknown; message?: { content?: unknown } } | null;
  const content = value?.message?.content;
  const text =
    typeof content === 'string'
      ? content
      : Array.isArray(content)
        ? content.map((block) => (block as { text?: unknown })?.text ?? '').join('')
        : '';
  return value?.type === 'user' && /^<command-name>\/compact<\/command-name>/.test(text.trim());
}

/**
 * `rows` with `IDLE_MARK` on every boundary whose uuid is in `uuids`, and
 * without the `/compact` command row that follows each of those.
 *
 * The command row is the panel's own send, which the live view never drew
 * (`sendMessage` files its echo away) - so on a reopened session it was a
 * bubble the reader never typed, with a Rewind on it, under a line saying the
 * compaction was not theirs. Measured on a stored session
 * (`scripts/probe-compact-uuid.mjs`): what a reopened tab gets is the
 * boundary, the summary, the replies the compaction kept, then the command,
 * then its "Compacted" output - which stays, as it does live. So the command
 * is the first `/compact` row after the boundary and before the next one; a
 * kept reply in between is not where to stop looking (the first version did,
 * and dropped nothing).
 */
export function markIdleCompactions(rows: unknown[], uuids: readonly string[]): unknown[] {
  if (uuids.length === 0) {
    return rows;
  }
  const ours = new Set(uuids);
  const out: unknown[] = [];
  let dropCommand = false;
  for (const row of rows) {
    if (isCompactBoundary(row)) {
      const uuid = uuidOf(row);
      dropCommand = uuid !== undefined && ours.has(uuid);
      out.push(dropCommand ? { ...(row as object), [IDLE_MARK]: true } : row);
      continue;
    }
    if (dropCommand && isCompactCommand(row)) {
      dropCommand = false;
      continue;
    }
    out.push(row);
  }
  return out;
}

/**
 * When a stored conversation's cache was last touched, read off its
 * transcript, so a reopened tab can keep the clock the reload took.
 *
 * The webview builds that clock from live frames only, so a window reload
 * left a warm conversation with no timer at all: the hour ran out with no
 * compaction, and the next message wrote the whole context to the cache
 * again - the case this feature exists for, by way of a reload.
 *
 * `at` is the newest request's own timestamp; `ttl` is the lifetime of the
 * newest request that WROTE the cache, since one that only read it says
 * nothing about how long it lives - the rule `cacheTtlOf` holds for a live
 * frame. A reply the CLI wrote itself made no request and is skipped, and so
 * is a subagent's row. Both rules are the webview's own, shared from
 * `usageCounts.ts`.
 *
 * A time in the future answers nothing. It arms a timer, and one more than
 * 24.8 days ahead overflows and fires at once - a transcript written by a
 * machine whose clock ran ahead would ask to compact as soon as it reopened
 * (found in review, 2026-11-21).
 */
export function lastRequestIn(entries: readonly unknown[], now: number = Date.now()): LastRequest | undefined {
  let at: number | undefined;
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const row = entries[index] as
      | {
          type?: unknown;
          isSidechain?: unknown;
          timestamp?: unknown;
          message?: { model?: unknown; usage?: unknown };
        }
      | null
      | undefined;
    if (!row || row.type !== 'assistant' || row.isSidechain === true) {
      continue;
    }
    if (!madeRequest(row.message)) {
      continue;
    }
    if (at === undefined) {
      const stamp = typeof row.timestamp === 'string' ? Date.parse(row.timestamp) : Number.NaN;
      if (!Number.isFinite(stamp) || stamp > now) {
        return undefined;
      }
      at = stamp;
    }
    const ttl = cacheTtlOfUsage(row.message?.usage);
    if (ttl) {
      return { at, ttl };
    }
  }
  return at === undefined ? undefined : { at };
}
