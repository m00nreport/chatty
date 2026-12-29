/**
 * Making a forked skill visible while it runs.
 *
 * Reported by the owner on 2026-08-28 from his own screen: `/code-review` ran
 * for minutes and the panel showed nothing at all - no row, no strip, no
 * progress - so the only honest reading from outside was that the session had
 * hung.
 *
 * **Measured before any of this was designed** (`scripts/probe-skill-fork.mjs`,
 * 2026-08-29, CLI 2.1.251), because the two possible answers led to different
 * features. A skill declaring `context: fork` in its frontmatter runs in an
 * agent of its own, and how much of that crosses the SDK stream depends
 * entirely on who started it:
 *
 * - **The model calls the Skill tool:** the fork's whole inner conversation
 *   arrives as ordinary assistant/user frames stamped with
 *   `parent_tool_use_id`. Nothing is missing from the wire; the panel was
 *   dropping them, which `promoteToAgent` in the reducer now fixes.
 * - **The user types `/code-review`:** nothing arrives. Zero assistant frames,
 *   zero `parent_tool_use_id`, no `Skill` tool_use, and the answer plus the
 *   `result` land in one burst at the very end with `num_turns: 0`. A 26
 *   second fork produced silences of 5.6s at a stretch. The `task_started` /
 *   `task_notification` pairs that do appear are the SHELL reporting itself:
 *   a fork that only reads files (probe run D, 11.9s) emits not one frame.
 *
 * **What the fork does write is a full transcript, live.** Every run leaves
 * `<project>/<sessionId>/subagents/agent-<agentId>.jsonl`, and the probe
 * watched one grow 3 -> 7 -> 8 -> 10 -> 13 -> 15 lines while the stream said
 * nothing. So there IS something to draw; it simply is not on the wire. This
 * file turns those entries into the frames the panel already understands - the
 * same shape the model-invoked path puts on the stream - so one fold and one
 * renderer serve both, and nothing here is a second way of drawing a subagent.
 *
 * Pure and `vscode`-free on purpose: the watching and the reading are the
 * host's (`sessionPanel`), and everything that decides what is drawn is here
 * where the unit lane can see it - which in this repo is the only automatic
 * lane there is.
 */

import { thinkingTagsOf } from './thinkingTags';

/** The id the panel's fold keys the box on. Not a real `tool_use` id. */
export function forkAnchorId(agentId: string): string {
  return `skill_fork_${agentId}`;
}

type Entry = {
  type?: unknown;
  isMeta?: unknown;
  attributionSkill?: unknown;
  message?: { id?: unknown; role?: unknown; content?: unknown };
};

/**
 * Which skill this transcript is a FORKED run of, or nothing.
 *
 * Two conditions, and the second one is the whole reason this function has a
 * comment this long.
 *
 * `attributionSkill` carries the skill's name and looks like the answer on its
 * own. **It is not**, and taking it for one would have drawn a duplicate box
 * over most of this machine's subagents. Swept across all 894 agent
 * transcripts under `~/.claude/projects`, re-derived 2026-08-30 (it read
 * 339 / 17 / 94 / 228 on 2026-08-29; same shape, more transcripts):
 *
 * - 20 open with an `isMeta` entry AND name a skill. Every one is a real fork
 *   (`code-review`, plus this repo's two probe skills).
 * - **189 name a skill and do NOT open with a meta entry.** They are ordinary
 *   `Task` subagents that happened to be dispatched while a skill was active,
 *   so the attribution rode along - `simplify`, `security-review`,
 *   `superpowers:*`, `batch`. All of them already cross the stream under their
 *   `Task` call, and drawing them from disk too would double every one.
 * - 685 name no skill at all: plain subagents.
 *
 * The discriminator is the FIRST entry being `isMeta`, because a fork is
 * started with the skill's own instruction document as its prompt, while a
 * subagent is started with the prompt the model wrote for it. Both conditions
 * are required rather than just the meta one: no transcript was seen with a
 * meta opening and no attribution, so the pair costs nothing and does not rely
 * on that continuing to hold. Still zero of the 894 on the re-derivation
 * above, which is the half of this enumeration that is load-bearing.
 *
 * Matching the prompt TEXT would not work, incidentally, and was the first
 * idea: `/code-review`'s document opens with its own effort line, not with the
 * `Base directory for this skill:` preamble the probe skills get.
 */
export function skillOf(entries: readonly unknown[]): string | undefined {
  if ((entries[0] as Entry)?.isMeta !== true) {
    return undefined;
  }
  for (const entry of entries) {
    const skill = (entry as Entry)?.attributionSkill;
    if (typeof skill === 'string' && skill) {
      return skill;
    }
  }
  return undefined;
}

/**
 * The row the box hangs off, shaped as the `Skill` call the model-invoked path
 * makes for itself.
 *
 * A user-typed `/code-review` produces no `tool_use` anywhere - the CLI runs
 * the fork without asking the model - so the anchor has to be invented. Made
 * to look exactly like the real one so `promoteToAgent` opens the same box by
 * the same rule, rather than the reducer growing a second path that only this
 * feature uses.
 */
export function forkAnchorFrame(agentId: string, skill: string): unknown {
  return {
    type: 'assistant',
    parent_tool_use_id: null,
    message: {
      role: 'assistant',
      content: [
        { type: 'tool_use', id: forkAnchorId(agentId), name: 'Skill', input: { skill } },
      ],
    },
  };
}

/**
 * The fork's own entries, restamped as frames nested under the anchor.
 *
 * `sent` is how many entries of this file the panel has already been given, so
 * a tick only ever forwards what is new - the file is re-read whole each time
 * because it is small and appending, and a diff of counts is cheaper to keep
 * right than a byte offset into a line-oriented file.
 *
 * Three kinds of entry are dropped, each for its own reason:
 * - the first `isMeta` one, which is the skill's ENTIRE instruction document
 *   handed to the fork as its prompt. Drawing it would put the whole SKILL.md
 *   in the box above the work.
 * - `attachment` and every other non-conversational type, which have no
 *   `message` and nothing to draw.
 * - anything with no content, which would fold to an empty row.
 */
export function forkFrames(
  entries: readonly unknown[],
  agentId: string,
  sent: number
): unknown[] {
  const anchor = forkAnchorId(agentId);
  const frames: unknown[] = [];
  for (const raw of entries.slice(Math.max(0, sent))) {
    const entry = raw as Entry;
    if (entry?.type !== 'assistant' && entry?.type !== 'user') {
      continue;
    }
    if (entry.isMeta === true) {
      continue;
    }
    const content = entry.message?.content;
    if (!Array.isArray(content) || content.length === 0) {
      continue;
    }
    frames.push({
      type: entry.type,
      parent_tool_use_id: anchor,
      ...thinkingTagsOf(entry),
      message: { id: entry.message?.id, role: entry.type === 'assistant' ? 'assistant' : 'user', content },
    });
  }
  return frames;
}

/**
 * The frame that settles the box when the fork is over.
 *
 * Shaped as the `tool_result` the main thread answers a real `Skill` call
 * with, for the same reason the anchor is shaped as the call: `settle` in the
 * fold already handles it and needs to learn nothing new.
 */
export function forkResultFrame(agentId: string, skill: string): unknown {
  return {
    type: 'user',
    parent_tool_use_id: null,
    message: {
      role: 'user',
      content: [
        {
          type: 'tool_result',
          tool_use_id: forkAnchorId(agentId),
          content: `Skill "${skill}" completed (forked execution).`,
        },
      ],
    },
  };
}
