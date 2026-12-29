/**
 * The question a reload took the answer away from, drawn as what it was.
 *
 * `AskUserQuestion` reaches the panel through `canUseTool`, so the card above
 * the composer IS the tool call: the promise that blocks the turn lives in the
 * extension host, and answering resolves it. A window reload restarts that
 * host and kills the CLI process with it, so nothing is left to answer -
 * reported 2026-09-03 as the question window not coming back.
 *
 * It cannot come back, and this does not pretend otherwise. What was missing
 * was any sign it had been asked at all: the transcript keeps the `tool_use`
 * and never gains the `tool_result`, so the reopened session showed only a
 * tool row named after a call that appeared to have finished. This adds the
 * same folded card an answered question leaves behind, with nothing under the
 * questions - which is exactly the state. The tool row above it stays, as it
 * does for an answered one.
 *
 * `survivesReload.ts` had said this case was covered: "the question and the
 * tool result that carries the answer are in the transcript, so a reopened
 * session shows the exchange through the ordinary tool fold". True of an
 * ANSWERED question and of no other, and the entry now says which.
 *
 * Nothing here imports `vscode` or the SDK.
 */

import { questionsFrom, QUESTION_TOOL } from './questions';

type Block = { type?: unknown; id?: unknown; name?: unknown; input?: unknown; tool_use_id?: unknown };

function blocksOf(message: unknown): Block[] {
  const content = (message as { message?: { content?: unknown } })?.message?.content;
  return Array.isArray(content) ? (content as Block[]) : [];
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** Whether a message stops to ask something. The cheap question, asked first. */
function asks(message: unknown): boolean {
  return (
    (message as { type?: unknown })?.type === 'assistant' &&
    blocksOf(message).some(
      (block) => block?.type === 'tool_use' && text(block.name) === QUESTION_TOOL
    )
  );
}

/**
 * `messages` with a card after every question that was never answered.
 *
 * Shaped as the panel's own `companion_questions`, so the fold that already
 * draws an answered question draws these too - one reader, and a card that
 * cannot drift from the one beside it.
 *
 * Spliced where the question was ASKED rather than appended at the end. The
 * end is right only on the first reopen: the dangling `tool_use` never gains a
 * result, so an appended card would come back at the bottom of the transcript
 * on every later reload too, under work that happened hours afterwards.
 */
export function withUnansweredQuestions(messages: unknown[]): unknown[] {
  // Before either pass, because most sessions never ask: 74 of the 1257
  // transcripts on this machine contain an `AskUserQuestion` at all. The two
  // passes below cost 2.1ms on the biggest of them - a `settled` set of every
  // tool_result id in the file, to answer a handful of lookups - and this scan
  // costs 0.014ms.
  if (!messages.some((message) => asks(message))) {
    return messages;
  }

  const settled = new Set<string>();
  for (const message of messages) {
    for (const block of blocksOf(message)) {
      if (block?.type === 'tool_result' && text(block.tool_use_id)) {
        settled.add(text(block.tool_use_id));
      }
    }
  }

  const out: unknown[] = [];
  let added = false;
  for (const message of messages) {
    out.push(message);
    if ((message as { type?: unknown })?.type !== 'assistant') {
      continue;
    }
    const agent = (message as { parent_tool_use_id?: unknown }).parent_tool_use_id;
    for (const block of blocksOf(message)) {
      if (block?.type !== 'tool_use' || text(block.name) !== QUESTION_TOOL) {
        continue;
      }
      const id = text(block.id);
      if (id && settled.has(id)) {
        continue;
      }
      // A malformed call is left as the tool row it already is: a card with
      // no questions on it says less than the row does. `questionsFrom`
      // answers undefined for that, never an empty list.
      const questions = questionsFrom(block.input);
      if (!questions) {
        continue;
      }
      added = true;
      out.push({
        type: 'companion_questions',
        parent_tool_use_id: typeof agent === 'string' && agent ? agent : null,
        items: questions.map((question) => ({
          question: question.question,
          ...(question.header ? { header: question.header } : {}),
          answer: '',
        })),
        skipped: false,
        unanswered: true,
      });
    }
  }
  return added ? out : messages;
}
