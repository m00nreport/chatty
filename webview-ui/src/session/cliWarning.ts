import type { RawMessage } from './types';

/**
 * A warning the CLI sends about the session rather than the conversation:
 * settings that did not load and are not in effect, a hook that could not
 * answer, a permission rule it could not save.
 *
 * The frame is `system/informational`. Only `warning` is drawn. Below it,
 * `notice` and `info` are mostly lines the panel already draws its own way -
 * "Compacting conversation...", a task started in the background - and
 * `suggestion` has not been seen.
 *
 * Also a few `system/notification` frames, by key - see `EXPERIMENT_NOTICES`.
 *
 * `key` is the CLI's `tag` when it sent one, which names the warning whatever
 * its wording; an untagged one is the same warning only when the words are.
 */
export function cliWarningLine(message: RawMessage): { text: string; key: string } | undefined {
  if (codeRunFailure(message) !== undefined) {
    return undefined;
  }
  if (message.type === 'system' && message.subtype === 'notification') {
    return experimentNotice(message);
  }
  if (message.type !== 'system' || message.subtype !== 'informational') {
    return undefined;
  }
  if (message.level !== 'warning') {
    return undefined;
  }
  const text = typeof message.content === 'string' ? message.content.trim() : '';
  if (!text) {
    return undefined;
  }
  const tag = typeof message.tag === 'string' && message.tag ? message.tag : undefined;
  return { text, key: tag ? `tag:${tag}` : `text:${text}` };
}

/**
 * What the CLI says when code Claude ran in Code Mode failed or was stopped,
 * or undefined for any other frame. Not a warning about the session, though
 * it comes as one: `system/informational` at `warning`, with no `tag`. Drawn as one, it stood between two work windows and cut
 * the work in two (reported 2026-11-30); it is a step of the work, so the
 * fold makes it a failed note that joins the window (`noteJoins`). Known by
 * its words, the one thing the frame carries that names it.
 */
export function codeRunFailure(message: RawMessage): string | undefined {
  if (message.type !== 'system' || message.subtype !== 'informational' || message.level !== 'warning') {
    return undefined;
  }
  const text = typeof message.content === 'string' ? message.content.trim() : '';
  return text.startsWith(CODE_RUN) ? text : undefined;
}

const CODE_RUN = 'Code that Claude ran ';

/**
 * The `system/notification` keys drawn as a warning: the ones about the CLI's
 * experiments that a switch in Settings turns on, and nothing else.
 *
 * Deliberately a short list: some notifications say what the panel already
 * draws its own way - a refused bypass mode is a banner here - and would be
 * there twice. A key goes on it once it has been seen on the
 * stream. `code-mode-opt-in` was measured (`scripts/probe-code-mode.ts` on
 * Haiku 4.5): it arrives before the init frame and says why Code Mode did not
 * start, and the session then runs with the ordinary tools.
 */
const EXPERIMENT_NOTICES = new Set(['code-mode-opt-in']);

function experimentNotice(message: RawMessage): { text: string; key: string } | undefined {
  const raw = message.key;
  const key = typeof raw === 'string' ? raw : '';
  const text = typeof message.text === 'string' ? message.text.trim() : '';
  if (!EXPERIMENT_NOTICES.has(key) || !text) {
    return undefined;
  }
  return { text, key: `notification:${key}` };
}
