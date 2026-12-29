/**
 * What an agent team adds to the transcript, read the way the panel draws it.
 *
 * Measured with `scripts/probe-agent-teams.ts` against Claude Code 2.1.330: a
 * teammate is an `Agent` call that carries a `name`, it runs as an ordinary
 * background subagent, and teammates talk with `SendMessage`. Three things
 * about that reached the screen wrong, and each is one function here.
 */
import { asBlocks, text } from './blocks';

/**
 * A subagent box's title. A teammate is addressed by its name - every message
 * to or from it says `writer`, not "Writer implements slug.js" - so a box
 * titled only with the description could not be matched to its own messages.
 */
export function agentLabel(input: Record<string, unknown>, subagentType: string): string {
  const name = text(input.name).trim();
  const description = text(input.description).trim();
  if (name && description) {
    return `${name}: ${description}`;
  }
  return name || description || subagentType;
}

/**
 * The words of a message an agent sent with `SendMessage`.
 *
 * Usually a string. With teams on, the tool also takes a structured message
 * for the team protocol, and that object drew as an empty card. Three kinds
 * are handled; anything else is said as what it is rather than dropped.
 */
export function sentText(message: unknown): string {
  if (typeof message === 'string') {
    return message;
  }
  if (!message || typeof message !== 'object') {
    return '';
  }
  const fields = message as Record<string, unknown>;
  const reason = text(fields.reason).trim() || text(fields.feedback).trim();
  const because = reason ? `: ${reason}` : '';
  switch (fields.type) {
    case 'shutdown_request':
      return `Asked to shut down${because}`;
    case 'shutdown_response':
      return fields.approve === true ? `Agreed to shut down${because}` : `Declined to shut down${because}`;
    case 'plan_approval_response':
      return fields.approve === true ? `Approved the plan${because}` : `Sent the plan back${because}`;
    default:
      return typeof fields.type === 'string' ? `${fields.type}${because}` : '';
  }
}

/**
 * Whether a `SendMessage` result says the message went nowhere.
 *
 * The tool reports an unknown recipient as an ordinary result, not an error:
 * `{"success":false,"message":"No agent named 'team-lead' is reachable..."}`
 * with `is_error` false, measured. Read as done, the card showed a message as
 * sent that nobody received.
 */
export function sendRefused(content: unknown): boolean {
  const raw = Array.isArray(content)
    ? asBlocks(content)
        .map((block) => text(block.text))
        .join('')
    : text(content);
  const trimmed = raw.trim();
  if (!trimmed.startsWith('{')) {
    return false;
  }
  try {
    return (JSON.parse(trimmed) as { success?: unknown }).success === false;
  } catch {
    return false;
  }
}
