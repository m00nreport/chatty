/**
 * The line a finished turn leaves behind in the transcript.
 *
 * The live strip is deliberately live: it says what is happening NOW, and when
 * nothing is happening it has nothing to say. That left the end of a turn
 * marked by nothing at all - the strip simply vanished, which reads as the
 * panel losing its place rather than as the work being done.
 *
 * So the strip's last fact is written into the conversation instead, the same
 * way a plan or a subagent leaves a row behind. Built from the `result` frame
 * alone, which carries its own turn's duration and cost, so this needs no
 * counters of its own and cannot drift from what actually happened.
 */
import { describeSpan } from '../../../src/duration';

/**
 * How the CLI's own words for a stop read to someone who did not write them.
 * Anything not listed keeps the raw value: inventing a friendly phrase for a
 * reason we have not seen would be worse than showing the reason itself.
 */
const STOPPED: Record<string, string> = {
  error_during_execution: 'Interrupted',
  error_max_turns: 'Stopped at the turn limit',
  error_max_budget_usd: 'Stopped at the spend limit',
  error_prompt_too_long: 'Stopped: the conversation was too long',
};

type ResultLike = {
  subtype?: unknown;
  duration_ms?: unknown;
  total_cost_usd?: unknown;
  startup_failure_reason?: unknown;
};

/**
 * The note text, or `undefined` when there is nothing worth a row.
 *
 * Cost is deliberately left out: it has its own switch and its own place
 * beside the pickers, and repeating it here would show it to someone who
 * turned it off.
 */
export function turnNote(message: ResultLike): string | undefined {
  // Before the subtype, which is `error_during_execution` here as it is on a
  // Stop. Nothing ran, so there is no duration worth giving either, and the
  // reason itself is in the banner, thrown by the SDK right after this frame.
  if (typeof message.startup_failure_reason === 'string' && message.startup_failure_reason) {
    return 'Could not start';
  }
  const subtype = typeof message.subtype === 'string' ? message.subtype : '';
  const ms = typeof message.duration_ms === 'number' ? message.duration_ms : undefined;
  const took = ms === undefined ? '' : describeSpan(ms);

  if (subtype === 'success') {
    return took ? `Done in ${took}` : 'Done';
  }
  if (subtype === '') {
    return undefined;
  }
  const stopped = STOPPED[subtype] ?? `Stopped: ${subtype}`;
  return took ? `${stopped} after ${took}` : stopped;
}
