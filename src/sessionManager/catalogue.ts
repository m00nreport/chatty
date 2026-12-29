/**
 * What this CLI, on this machine, in this project, turns out to offer: which
 * commands are skills, which subagents can be dispatched, and which models
 * exist.
 *
 * Its own file because none of it belongs to a session even though only a
 * session can report it - the answers are a property of the machine, which is
 * exactly why the last session's copy is worth seeding the next one with.
 * Held as one record so the session owns a single field rather than three.
 */

import type { ModelInfo, SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { legacyModels } from '../sessionState';
import type { ModelChoice } from '../types';

export type Catalogue = {
  /**
   * Which commands are skills, from the init frame.
   *
   * The command list itself says nothing about what any entry is - 84 flat
   * names - so this set is the only thing that can group them.
   */
  skills: Set<string>;
  /** Subagent types this session can dispatch, also from the init frame. */
  agents: string[];
  /**
   * The last model list the CLI gave us. Kept because reconciling the picker
   * against an init frame has to tell an alias from a real disagreement, and
   * that question arrives on the stream where nothing can be awaited.
   */
  models: ModelInfo[];
  /**
   * The answer style the CLI reports is actually running, from the init frame.
   *
   * A REPORT, never a preference - it is not written back to the settings and
   * not remembered. It exists because the panel's own `default` means "send no
   * start option", and the CLI then falls back to `~/.claude/settings.json`,
   * which on this machine sets Concise. The menu said Default over a session
   * that was Concise for exactly that reason (reported 2026-08-27).
   *
   * Undefined until an init frame has arrived. Note it echoes whatever WAS
   * sent, bogus names included, so it only says something new when the panel
   * sent nothing - which is the case this is for.
   */
  outputStyleInForce: string | undefined;
};

export function emptyCatalogue(): Catalogue {
  return { skills: new Set<string>(), agents: [], models: [], outputStyleInForce: undefined };
}

/**
 * Start from what a previous session saw.
 *
 * Measured: the init frame does not arrive until the first TURN, so a fresh
 * tab has no way to tell a skill from a built-in and would show all 84 as
 * one pile until the user had already sent something. Which commands are
 * skills is a property of the machine and the project, not of a session, so
 * last time's answer is a good answer - and the real frame replaces it the
 * moment it arrives.
 */
export function seedCatalogue(catalogue: Catalogue, skills: string[], agents: string[]): void {
  if (catalogue.skills.size === 0 && skills.length > 0) {
    catalogue.skills = new Set(skills);
  }
  if (catalogue.agents.length === 0) {
    catalogue.agents = agents;
  }
}

// `npm run typecheck` fails here the day an SDK bump declares `overflow` on
// `ModelInfo`, which is when the cast below can go.
// @ts-expect-error - not declared on `ModelInfo`; see `modelChoices`.
type OverflowUndeclared = ModelInfo['overflow'];

/**
 * The CLI's model list as the panel's menu takes it, with the configured older
 * ids after it.
 *
 * `overflow: true` is on the wire and not in the SDK's typings. Measured
 * 2026-12-21 on CLI 2.1.346 and 2.1.354: it marks the superseded models (eight
 * of them, Opus 5 and Haiku 4.5 among them), and nothing current. Read off the row rather
 * than worked out from version numbers, and kept apart from our own `older`,
 * which also means "nobody told us what this one supports".
 */
export function modelChoices(models: ModelInfo[], configured: string[]): ModelChoice[] {
  return [
    ...models.map((model) => ({
      value: model.value,
      displayName: model.displayName,
      resolvedModel: model.resolvedModel,
      description: model.description,
      supportsEffort: model.supportsEffort,
      supportedEffortLevels: model.supportedEffortLevels,
      supportsFastMode: model.supportsFastMode,
      ...((model as { overflow?: unknown }).overflow === true ? { overflow: true } : {}),
    })),
    ...legacyModels(models, configured).map((value) => ({ value, displayName: value, older: true })),
  ];
}

/** The fields of the init frame this panel reads. */
export type InitFrame = {
  skills?: string[];
  agents?: string[];
  model?: string;
  output_style?: string;
};

/**
 * The init frame is the only place the CLI says which commands are skills and
 * which subagents exist. It arrives ahead of every turn. Undefined for every
 * other message.
 */
export function initFrame(message: SDKMessage): InitFrame | undefined {
  return message.type === 'system' && message.subtype === 'init'
    ? (message as InitFrame)
    : undefined;
}

/** Take the two lists off an init frame. The model it also reports is settled elsewhere. */
export function applyInitFrame(catalogue: Catalogue, init: InitFrame): void {
  if (Array.isArray(init.skills)) {
    catalogue.skills = new Set(init.skills);
  }
  if (Array.isArray(init.agents)) {
    catalogue.agents = init.agents;
  }
  if (typeof init.output_style === 'string') {
    catalogue.outputStyleInForce = init.output_style;
  }
}
