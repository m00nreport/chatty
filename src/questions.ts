/**
 * The card the model gets when it stops to ask something.
 *
 * `AskUserQuestion` is a CLI tool like any other, so it arrives at
 * `canUseTool`. Left to the permission dialog it reads as "Claude wants to run
 * AskUserQuestion" with the actual question buried in the arguments - a prompt
 * about the wrong thing entirely. So it is taken out of that path and drawn as
 * what it is: a question with options.
 *
 * The answer goes back through the same tool call. Its schema carries an
 * `answers` field described as filled in by the permission component, which is
 * exactly this: allow the call, with the answers written into its input.
 *
 * Nothing here imports `vscode` or the SDK.
 */

export const QUESTION_TOOL = 'AskUserQuestion';

export type QuestionOption = {
  label: string;
  description?: string;
};

export type QuestionItem = {
  question: string;
  /** A short chip above the question, e.g. "Auth method". */
  header?: string;
  options: QuestionOption[];
  multiSelect: boolean;
};

export type QuestionRequest = {
  /** The SDK's request id; the answer has to echo it. */
  requestId: string;
  questions: QuestionItem[];
  /** Which subagent asked, when it was not the main thread. */
  agent?: string;
};

/** What was chosen, keyed by the question it answers. */
export type QuestionAnswers = Record<string, string>;

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * The questions in a tool call, or undefined if it is not one worth drawing.
 *
 * Undefined sends the call back to the ordinary permission dialog rather than
 * showing an empty card: a malformed call is still a call the user should be
 * able to refuse.
 */
export function questionsFrom(input: unknown): QuestionItem[] | undefined {
  if (typeof input !== 'object' || input === null) {
    return undefined;
  }
  const given = (input as { questions?: unknown }).questions;
  if (!Array.isArray(given)) {
    return undefined;
  }
  const questions = given
    .map((entry) => entry as Record<string, unknown>)
    .filter((entry) => entry && text(entry.question))
    .map((entry) => {
      const options = (Array.isArray(entry.options) ? entry.options : [])
        .map((option) => option as Record<string, unknown>)
        .filter((option) => option && text(option.label))
        .map((option) => ({
          label: text(option.label),
          ...(text(option.description) ? { description: text(option.description) } : {}),
        }));
      return {
        question: text(entry.question),
        ...(text(entry.header) ? { header: text(entry.header) } : {}),
        options,
        multiSelect: entry.multiSelect === true,
      };
    });
  // A question with nothing to pick used to be dropped here: the panel had no
  // free-text answer to offer in its place, and a card with nothing to click
  // is worse than falling back to the permission dialog. The card now always
  // offers Other, so even a question with zero options has a way to answer.

  return questions.length > 0 ? questions : undefined;
}

/**
 * The tool input to run with, once the questions are answered.
 *
 * The original input is kept whole and `answers` added to it: the tool reads
 * its own questions back out, so dropping the rest would leave it answering
 * nothing.
 */
export function answeredInput(
  input: Record<string, unknown> | undefined,
  answers: QuestionAnswers
): Record<string, unknown> {
  return { ...(input ?? {}), answers };
}

/** What the model is told when the user would rather not choose. */
export const SKIPPED_MESSAGE =
  'The user skipped the question. Decide it yourself with the information you have, say which way you went, and carry on.';
