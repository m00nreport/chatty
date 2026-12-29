/**
 * The questions that can only be put to a live query: what commands and models
 * this CLI offers, how full the context window is, where the plan's rate
 * limits stand, and what a rewind would change.
 *
 * Its own file because they are all the same shape and all answer the same way
 * when there is nothing to ask. Every one takes the query as an argument and
 * every one swallows its own failure, so a session that is not running, or a
 * CLI too old to answer, leaves the panel showing whatever it showed before -
 * which is the only answer that is never wrong.
 */

import type { ModelInfo, Query } from '@anthropic-ai/claude-agent-sdk';
import { startedSignedOut as nobodySignedIn } from '../claudeAuth';
import type { RewindOutcome } from '../rewind';
import { COMPACT_SOURCES } from '../types';
import type { CompactSource } from '../types';
import { mcpRows } from '../mcpServers';
import type {
  ContextUsage,
  ExtraUsage,
  McpReading,
  ModelTokenUsage,
  PlanLimits,
  PlanLimitWindow,
  SessionUsage,
  TaskOutputReading,
} from '../types';

/** Slash commands with their descriptions, grouped. Empty until a session exists. */
export async function listCommands(
  activeQuery: Query | undefined,
  isSkill: (name: string) => boolean
): Promise<{ name: string; description: string; argumentHint?: string; isSkill: boolean }[]> {
  try {
    const commands = (await activeQuery?.supportedCommands()) ?? [];
    return commands.map((command) => ({
      name: command.name,
      description: command.description,
      argumentHint: command.argumentHint || undefined,
      isSkill: isSkill(command.name),
    }));
  } catch {
    return [];
  }
}

/** Whether this CLI started with nobody signed in. See `claudeAuth.ts`. */
export async function startedSignedOut(activeQuery: Query | undefined): Promise<boolean> {
  try {
    return nobodySignedIn(await activeQuery?.accountInfo());
  } catch {
    return false;
  }
}

/**
 * Who set the window, when the CLI says so in words this panel knows. Read off
 * the answer rather than its type, which does not declare the field, and
 * checked against the list because it is a string from another process.
 *
 * Nothing when the CLI raised the window past its source to fit what loads
 * with every request (`loadRaise`): the size on screen is then the raise's,
 * not the setting's, and naming the setting would credit it with a window it
 * did not choose.
 */
function compactSourceOf(usage: object): { source?: CompactSource } {
  const { autocompactSource: source, loadRaise } = usage as {
    autocompactSource?: unknown;
    loadRaise?: unknown;
  };
  return loadRaise === undefined && (COMPACT_SOURCES as readonly unknown[]).includes(source)
    ? { source: source as CompactSource }
    : {};
}

/**
 * How full the context window is, asked of the live query.
 *
 * A control request rather than a stream frame: `context_usage` only rides
 * on the synthetic assistant message a `/context` run produces, so nothing
 * arrives on its own and the panel has to ask. Undefined whenever there is
 * no live query, or the CLI is too old to answer - both leave the bar
 * showing whatever it showed before, which is the only answer that is never
 * wrong.
 */
/** How hard `getContextUsage` counts, in the SDK's own words for it. */
export type ContextDetail = NonNullable<Parameters<Query['getContextUsage']>[0]>['detail'];

export async function readContextUsage(
  activeQuery: Query | undefined,
  detail: ContextDetail = 'full'
): Promise<ContextUsage | undefined> {
  try {
    // `summary` answers from the last response's usage and local estimates;
    // `full` counts every category with the token-count API. Measured
    // 2026-09-22: 25ms against 250-500ms while a turn runs, the same
    // `totalTokens`, the split between categories approximate. So the 2s
    // tick asks for summary and the reading after each result for full,
    // which is what leaves the tooltip exact once a turn ends. An older CLI
    // takes the field without complaint: 2.1.259 answered both readings,
    // measured 2026-09-22, sending no `kind` on its rows either.
    const usage = await activeQuery?.getContextUsage({ detail });
    if (!usage) {
      return undefined;
    }
    return {
      used: usage.totalTokens,
      // The window compaction is measured against, not the model's paper
      // limit: on a 1M model a compaction policy can cut it to 200k, and
      // `rawMaxTokens` is the one that moved.
      max: usage.rawMaxTokens,
      percentage: usage.percentage,
      // `autoCompactThreshold` is deliberately NOT passed on: it reads 96.7%
      // of the window and the conversation was watched folding at 100, so the
      // panel says how full the window is and predicts nothing. See the note
      // where `compactAt` used to be, in types.ts.
      categories: contextCategories(usage.categories),
      ...compactSourceOf(usage),
    };
  } catch {
    return undefined;
  }
}

/**
 * The rows of the context tooltip: what is actually taking room in the window.
 *
 * `kind` is the CLI's own classification (Claude Code 2.1.268+), and its doc
 * says to classify on it, never on the English name. Measured 2026-09-22: the
 * `used` rows sum to `totalTokens` exactly (61,528 of 61,528), while
 * `Autocompact buffer` (33,000, `buffer`) is not part of the total - the old
 * name test let it through, and the tooltip listed a reserve as content.
 * Deferred rows are tool schemas held OUT of the window - the SDK excludes
 * them from its own usage maths, and they are large enough (156k when
 * measured) to dominate a tooltip that included them. The free-space row is
 * the remainder rather than a thing taking room up.
 *
 * The name test stays for a CLI too old to send `kind`, which is whatever the
 * user's official extension happens to ship.
 */
export function contextCategories(
  categories: { name: string; tokens: number; isDeferred?: boolean; kind?: string }[] | undefined
): { name: string; tokens: number }[] {
  return (categories ?? [])
    .filter((category) =>
      category.kind !== undefined
        ? category.kind === 'used'
        : !category.isDeferred && category.name !== 'Free space'
    )
    .map((category) => ({ name: category.name, tokens: category.tokens }))
    .sort((a, b) => b.tokens - a.tokens);
}

/**
 * The plan's rate-limit windows, asked of the live query.
 *
 * Same shape as `readContextUsage()` above, for the same reason: a control
 * request rather than a stream frame, so nothing arrives unasked. Undefined
 * whenever there is no live query, the CLI is too old to answer, or the
 * method itself is missing (its name says EXPERIMENTAL and it means it) -
 * every one of those leaves the pill showing whatever it showed before.
 *
 * `five_hour`, `seven_day`, `extra_usage` and `spend.balance` are kept - see `readUsage`.
 */
export async function readPlanLimits(
  activeQuery: Query | undefined
): Promise<PlanLimits | undefined> {
  return (await readUsage(activeQuery))?.limits;
}

/**
 * The plan windows AND what the session has spent, in ONE request.
 *
 * They arrive together because the CLI sends them together - `/usage` is one
 * control request carrying a `rate_limits` block and a `session` block - and
 * the panel used to keep only the first. Asking twice for what one answer
 * holds would double the cost of the tick that made the bar live, which is
 * the whole reason this function exists rather than a second `readSessionUsage`
 * beside the old one.
 *
 * Undefined whenever there is no live query, the CLI is too old to answer, or
 * the method itself is missing (its name says EXPERIMENTAL and it means it) -
 * every one of those leaves the bar showing whatever it showed before, which
 * is the only answer that is never wrong.
 *
 * Out of `rate_limits`, `five_hour` and `seven_day` are kept for the plan
 * pill, and `extra_usage` with `spend.balance` for the fast mode switch,
 * which is paid from them. The
 * response also carries `seven_day_opus`, `seven_day_sonnet`,
 * `seven_day_oauth_apps` and a `model_scoped` array, deliberately left out.
 */
export async function readUsage(
  activeQuery: Query | undefined
): Promise<{ limits: PlanLimits; session: SessionUsage } | undefined> {
  try {
    // `skipBehaviors`: the reply's `behaviors` section comes from scanning
    // every transcript touched in the last seven days, and nothing here reads
    // it. Measured 2026-09-22: 115ms with the scan, 26ms without, the same
    // cost and windows. This is asked every 4s of a turn and after every
    // result. An older CLI ignores the field rather than refusing the
    // request: 2.1.259 answered with `behaviors` still filled in, measured
    // 2026-09-22.
    const response = await activeQuery?.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({
      skipBehaviors: true,
    });
    if (!response) {
      return undefined;
    }
    const toWindow = (
      window: { utilization: number | null; resets_at: string | null } | null | undefined
    ): PlanLimitWindow | null => (window ? { utilization: window.utilization, resetsAt: window.resets_at } : null);
    return {
      limits: {
        available: response.rate_limits_available,
        fiveHour: toWindow(response.rate_limits?.five_hour),
        sevenDay: toWindow(response.rate_limits?.seven_day),
        ...extraUsageOf(response.rate_limits),
      },
      session: {
        costUsd: response.session?.total_cost_usd,
        // Passed through as it arrives rather than summed here: the panel
        // already owns that arithmetic for the identical field on a `result`
        // (`nextTokens`), and a second implementation of "which counters
        // count" is how the 5.1M figure in `src/liveTokens.ts` came back once
        // already.
        modelUsage: response.session?.model_usage as
          | Record<string, ModelTokenUsage>
          | undefined,
      },
    };
  } catch {
    return undefined;
  }
}

/**
 * The `extra_usage` block as the panel keeps it, or nothing when the reply
 * had no such field - an older CLI, or a session plan limits do not apply to.
 * `null` is passed on as null: the CLI said there are no credits to show.
 */
export function extraUsageOf(
  rateLimits: { extra_usage?: unknown } | null | undefined
): { extraUsage?: ExtraUsage | null } {
  if (!rateLimits || !('extra_usage' in rateLimits)) {
    return {};
  }
  const raw = rateLimits.extra_usage;
  if (raw === null) {
    return { extraUsage: null };
  }
  if (typeof raw !== 'object') {
    return {};
  }
  const block = raw as Record<string, unknown>;
  const amount = (value: unknown): number | null =>
    typeof value === 'number' && Number.isFinite(value) ? value : null;
  const spend = (rateLimits as { spend?: unknown }).spend;
  return {
    extraUsage: {
      enabled: block.is_enabled === true,
      monthlyLimit: amount(block.monthly_limit),
      used: amount(block.used_credits),
      currency: typeof block.currency === 'string' && block.currency ? block.currency : null,
      balance: typeof spend === 'object' && spend !== null ? (minorAmount((spend as { balance?: unknown }).balance) ?? null) : null,
    },
  };
}

/**
 * An amount in the `spend` block's own shapes, or undefined.
 *
 * Two are on the wire (measured 2026-12-17): `used` and `limit` are
 * `{ amount_minor, currency, exponent }`, and `cap` and `spent` are
 * `{ money, credits }` holding one of those each. `balance` was null both
 * times, so which of the two it takes is not known - both are read, and
 * anything else is nothing rather than a guess.
 */
function minorAmount(value: unknown): { minor: number; exponent: number } | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  if (typeof record.amount_minor === 'number' && Number.isFinite(record.amount_minor)) {
    const exponent = typeof record.exponent === 'number' && Number.isInteger(record.exponent) ? record.exponent : 2;
    return { minor: record.amount_minor, exponent };
  }
  return minorAmount(record.money) ?? minorAmount(record.credits);
}

/**
 * The MCP servers for the `/mcp` card. Unlike the rest of this file a
 * failure is not swallowed: the card is something the reader asked for, and
 * it says why it is empty rather than looking like a machine with no servers.
 */
export async function readMcpServers(
  activeQuery: Query | undefined,
  own: ReadonlySet<string>
): Promise<McpReading> {
  if (!activeQuery) {
    return { error: NO_SESSION_FOR_MCP };
  }
  try {
    return { servers: mcpRows(await activeQuery.mcpServerStatus(), own) };
  } catch (error) {
    return { error: `Could not read the MCP servers: ${error instanceof Error ? error.message : String(error)}` };
  }
}

/** What the card says when there is nothing running to ask. */
export const NO_SESSION_FOR_MCP =
  'Nothing is running in this tab to ask. Send a message, then /mcp again.';

/** Models this CLI actually offers. Empty until a session exists. */
export async function listModels(activeQuery: Query | undefined): Promise<ModelInfo[]> {
  try {
    return (await activeQuery?.supportedModels()) ?? [];
  } catch {
    return [];
  }
}

/**
 * Answer styles this CLI actually offers, custom ones included.
 *
 * The one control here with no `supportedX()` of its own: the list rides on
 * the `initialize` RESPONSE, so it has to be pulled off the whole thing
 * (`sdk.d.ts:3775`). Measured 2026-08-28 by `scripts/probe-output-style.mjs`,
 * and worth stating because the panel spent a while believing otherwise: it
 * returns the built-ins TOO, not only what is in `.claude/output-styles/`, and
 * on this machine it carried a fifth name the hardcoded list has never had.
 * The STREAM init frame does not carry the field at all, which is where the
 * "it comes back empty" reading came from.
 *
 * `initializationResult()` is the CACHED first-connect answer, not a fresh
 * request - so this is cheap to ask repeatedly and does not disturb a running
 * turn. Empty until a session exists, and the caller keeps its old list rather
 * than blanking a picker on that.
 */
export async function listOutputStyles(activeQuery: Query | undefined): Promise<string[]> {
  try {
    const result = await activeQuery?.initializationResult();
    const styles = result?.available_output_styles;
    return Array.isArray(styles) ? styles.filter((style) => typeof style === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * The subagents this session can dispatch, with what each one is FOR.
 *
 * `available_output_styles` above, one field over, and the same mistake was
 * made here: the panel read agents off the STREAM `system/init` frame, which
 * carries `agents?: string[]` - bare names - and concluded the SDK "says
 * nothing else about them", so the command menu drew them with an empty
 * description column. The names are all that frame has; the descriptions were
 * never missing, they were on a different frame.
 *
 * Measured 2026-08-29 by `scripts/probe-supported-agents.mjs`: ten agents on
 * this machine, every one with a real description (111 to 605 characters) and
 * a `model`. `supportedAgents()` returns the identical list, so either route
 * works and this takes the cached one for the same reason `listOutputStyles`
 * does - `initializationResult()` is the first-connect answer held in memory,
 * not a fresh request, so asking it repeatedly costs nothing and does not
 * disturb a running turn.
 *
 * Empty until a session exists, which is why the caller keeps the seeded name
 * list as its fallback rather than drawing nothing.
 */
export async function listAgents(
  activeQuery: Query | undefined
): Promise<{ name: string; description: string }[]> {
  try {
    const result = await activeQuery?.initializationResult();
    const agents = result?.agents;
    if (!Array.isArray(agents)) {
      return [];
    }
    // Name and description only, though the SDK also hands over a `model` per
    // agent. It was carried here and through two signatures and nothing ever
    // read it: `publishCommands` in `sessionPanel/index.ts` is the single
    // consumer and draws a name, a description and an insert string. A field
    // threaded to nowhere reads as a field the panel supports, so the next
    // reader either wires it up on the strength of it being there or spends
    // the grep proving it is not. That the SDK carries it at all is worth
    // knowing and is already recorded where a fact about the SDK belongs -
    // `scripts/probe-supported-agents.mjs` - and that is where to pick it back
    // up from on the day something draws it.
    return agents
      .filter((agent) => typeof agent?.name === 'string')
      .map((agent) => ({
        name: agent.name,
        description: typeof agent.description === 'string' ? agent.description : '',
      }));
  } catch {
    return [];
  }
}

/**
 * Put every tracked file back to how it was at a past turn.
 *
 * A control request, so it needs the live query: this cannot be answered from
 * a session that is not running. `dryRun` reports what would change without
 * touching anything, which is what the confirmation is built from.
 */
export async function rewindFiles(
  activeQuery: Query | undefined,
  userMessageId: string,
  dryRun: boolean
): Promise<RewindOutcome> {
  if (!activeQuery) {
    return { canRewind: false, error: 'This session is not running.' };
  }
  return (await activeQuery.rewindFiles(userMessageId, { dryRun })) as RewindOutcome;
}
/**
 * Take back a message the CLI is still holding in its queue, by the uuid it
 * was sent with. True only when the CLI says it took it back; false when it
 * had already been taken into a turn, or was never queued, or this CLI cannot
 * be asked.
 *
 * Structural rather than typed: a live query has `cancelAsyncMessage` and
 * `sdk.d.ts` does not declare it, like `enableRemoteControl`. It sends the
 * `cancel_async_message` control request and answers its `cancelled`.
 * Measured by `scripts/probe-cancel-queued.mjs` on 2026-11-28: a send waiting
 * behind a long tool call came back `true`, a `command_lifecycle` frame said
 * `cancelled`, and no turn ran for it; a send already `started` (folded into
 * the running turn) came back `false` and was answered anyway; the same uuid
 * a second time, and one nobody sent, both came back `false`.
 */
export async function cancelQueued(activeQuery: Query | undefined, uuid: string): Promise<boolean> {
  const host = activeQuery as { cancelAsyncMessage?: (uuid: string) => Promise<unknown> } | undefined;
  if (typeof host?.cancelAsyncMessage !== 'function') {
    return false;
  }
  return (await host.cancelAsyncMessage(uuid)) === true;
}


// `npm run typecheck` fails here the day an SDK bump declares `getTaskOutput`
// on `Query`, which is when the cast below can go.
// @ts-expect-error - not declared on `Query`; see `readTaskOutput`.
type GetTaskOutputUndeclared = Query['getTaskOutput'];

/**
 * The end of one background command's output: a Bash run in the background, or
 * a Monitor.
 *
 * A live query has `getTaskOutput` and its control request is in the
 * typings, but the method is not declared on `Query` - hence the cast, and the
 * check that it is there at all. Measured with
 * `scripts/probe-background-shell.mjs`: it answers while the command runs and
 * after it ends, and refuses an id that is not one of this session's.
 */
export async function readTaskOutput(
  activeQuery: Query | undefined,
  taskId: string
): Promise<TaskOutputReading | undefined> {
  const query = activeQuery as
    | (Query & {
        getTaskOutput?(id: string): Promise<{ output: string; total_bytes: number; truncated: boolean; task_id?: string }>;
      })
    | undefined;
  try {
    const answer = await query?.getTaskOutput?.(taskId);
    // Clients sharing a session (a phone over Remote Control) can send the
    // same request_id, so a reply naming another task is theirs (SDK 0.3.354).
    // An older CLI names none.
    if (answer?.task_id !== undefined && answer.task_id !== taskId) {
      return undefined;
    }
    return answer && { output: answer.output, totalBytes: answer.total_bytes, truncated: answer.truncated };
  } catch {
    return undefined;
  }
}

/**
 * Tell the live CLI what its session is called, so the name lasts.
 *
 * The SDK's `renameSession()` appends one `custom-title` line to the
 * transcript and the CLI is none the wiser: it goes on appending its own
 * `ai-title` to the end of the file every turn. Measured 2026-11-21 with
 * `scripts/probe-rename-shadow.mjs`: a name written that way read back as
 * the CLI's title after ONE more turn, while the same name sent as this
 * request was stamped again on every turn and read back right three turns
 * out of three.
 *
 * A live query has `renameSession` and sdk.d.ts does not declare it - hence
 * the cast, and the check that it is there at all. False when there is no live
 * query, the method is missing, or the CLI refuses. It refuses a name meant
 * for a session it is not on ("session_id is not the current session", same
 * probe), so a name sent after the tab has moved on cannot land on the next
 * conversation; the caller falls back to the file.
 */
export async function renameLive(
  activeQuery: Query | undefined,
  title: string,
  sessionId: string
): Promise<boolean> {
  const query = activeQuery as (Query & { renameSession?(title: string, sessionId: string): Promise<void> }) | undefined;
  if (typeof query?.renameSession !== 'function') {
    return false;
  }
  try {
    await query.renameSession(title, sessionId);
    return true;
  } catch {
    return false;
  }
}
