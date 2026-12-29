import { describe, expect, it } from 'vitest';
import { buildSessionView, continuesWork, workWindows } from '../webview-ui/src/session/reducer';
import type { RenderNode } from '../webview-ui/src/session/reducer';
import type { RawMessage } from '../webview-ui/src/session/types';

/**
 * What Claude says to a message sent while it was working stays in the
 * transcript, rather than folding into the work window with the calls around
 * it. Reported 2026-12-02: a question asked during a long Bash call was
 * answered, and the answer went into the window.
 *
 * The CLI folds such a send into the running turn at its next tool boundary,
 * so the answer is text BETWEEN two calls, which is exactly what a window
 * takes in as narration. Nothing in the stream marks it as an answer; what
 * marks it is the message before it.
 */

let next = 0;
const bubble = (words: string, extra: Record<string, unknown> = {}): RawMessage => ({
  type: 'user',
  parent_tool_use_id: null,
  message: { content: words },
  ...extra,
});
const call = (name: string): RawMessage[] => {
  const id = `toolu_${next++}`;
  return [
    { type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'tool_use', id, name, input: {} }] } },
    { type: 'user', parent_tool_use_id: null, message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } },
  ];
};
const says = (words: string): RawMessage => ({
  type: 'assistant',
  parent_tool_use_id: null,
  message: { content: [{ type: 'text', text: words }] },
});

const shape = (nodes: RenderNode[]) =>
  nodes.map((node) => (node.kind === 'work' ? `work(${node.items.length})` : node.kind));

const windows = (messages: RawMessage[]) => workWindows(buildSessionView(messages).main, false);

/** The CLI's word that it took a send in: `command_lifecycle` `started`. */
const started = (uuid: string): RawMessage => ({ type: 'command_lifecycle', state: 'started', command_uuid: uuid });

/** Live: the bubble as this panel invents it, then the frame saying it went in. */
const sent = (words: string, uuid: string): RawMessage[] => [bubble(words, { sentMidTurn: true, sendUuid: uuid }), started(uuid)];

const steered = (asked: RawMessage[]): RawMessage[] => [
  bubble('go'),
  ...call('Read'),
  ...call('Bash'),
  ...asked,
  says('X is Y. Carrying on.'),
  ...call('Grep'),
  ...call('Edit'),
  says('Done.'),
];

describe('the answer to a message sent mid-turn', () => {
  it('stands outside the window when this panel sent it during a turn', () => {
    expect(shape(windows(steered(sent('what is X?', 'u-1'))))).toEqual(['user', 'work(2)', 'user', 'text', 'work(2)', 'text']);
  });

  // The bubble stands where it was typed; text Claude was already writing
  // lands after it but is not an answer. The CLI's `started` frame says where
  // the message really went in.
  it('starts at the moment the CLI took the message in, not where it was typed', () => {
    const nodes = windows([
      bubble('go'),
      ...call('Read'),
      bubble('what is X?', { sentMidTurn: true, sendUuid: 'u-2' }),
      says('Now the parser.'),
      ...call('Bash'),
      started('u-2'),
      says('X is Y.'),
      ...call('Grep'),
      ...call('Edit'),
      says('Done.'),
    ]);
    expect(shape(nodes)).toEqual(['user', 'tool', 'user', 'work(2)', 'text', 'work(2)', 'text']);
  });

  // The first words after the message, even when Claude looks before it
  // answers: 23 of 244 real ones were folded away for a call that came first.
  it('is the first text after the message, even after a call', () => {
    const view = buildSessionView([
      bubble('go'),
      ...call('Read'),
      ...sent('what is X?', 'u-3'),
      { type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'thinking', thinking: 'X is Y.' }] } },
      ...call('Grep'),
      says('Now the tests.'),
      ...call('Edit'),
      says('Done.'),
    ]);
    expect(view.main.filter((item) => item.kind === 'text' && item.reply === true)).toMatchObject([{ text: 'Now the tests.' }]);
  });

  // claude.ai sends no uuid to wait for, so its place in the transcript is the
  // point it went in.
  it('stands outside the window for a message sent from claude.ai', () => {
    expect(shape(windows(steered([bubble('what is X?', { sentMidTurn: true })])))).toEqual(['user', 'work(2)', 'user', 'text', 'work(2)', 'text']);
  });

  // After a reload the bubble comes from the transcript, flagged by the SDK.
  it('stands outside the window when the transcript says the CLI folded it', () => {
    expect(shape(windows(steered([bubble('what is X?', { isQueuedCommand: true })])))).toEqual(['user', 'work(2)', 'user', 'text', 'work(2)', 'text']);
  });

  it('is only the first text after the message: narration later still folds', () => {
    const nodes = windows([
      bubble('go'),
      ...call('Read'),
      ...call('Bash'),
      ...sent('what is X?', 'u-4'),
      says('X is Y.'),
      ...call('Grep'),
      says('Now the tests.'),
      ...call('Bash'),
      says('Done.'),
    ]);
    expect(shape(nodes)).toEqual(['user', 'work(2)', 'user', 'text', 'work(3)', 'text']);
  });

  it('leaves a turn started from idle as it was: its narration folds', () => {
    const nodes = windows([bubble('go'), says('Let me look.'), ...call('Read'), ...call('Grep'), says('Done.')]);
    expect(shape(nodes)).toEqual(['user', 'work(3)', 'text']);
  });

  // Code Mode: a script Claude dispatched before the message goes on making
  // calls, each stamped with the id of the response that dispatched it, and
  // one can land between the CLI taking the message in and the answer.
  // Measured by `scripts/probe-codemode-reply.mjs opus steps`: `started` at
  // 40.1s, the script's next Bash at 40.3s, the answer at 41.4s, and the
  // script's call after it took the answer into a live window. Reported
  // 2026-12-13 as the answer being written into the thinking block.
  const scriptCall = (name: string, response: string): RawMessage[] => {
    const id = `toolu_cc_${next++}`;
    return [
      { type: 'assistant', parent_tool_use_id: null, message: { id: response, content: [{ type: 'tool_use', id, name, input: {} }] } },
      { type: 'user', parent_tool_use_id: null, message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } },
    ];
  };
  const answer = (words: string, response: string): RawMessage => ({
    type: 'assistant',
    parent_tool_use_id: null,
    message: { id: response, content: [{ type: 'text', text: words }] },
  });

  it('stands outside the window when a script started before the message makes a call first', () => {
    const nodes = windows([
      bubble('go'),
      { type: 'assistant', parent_tool_use_id: null, message: { id: 'msg_script', content: [{ type: 'thinking', thinking: 'Run them.' }] } },
      ...scriptCall('Bash', 'msg_script'),
      ...scriptCall('Bash', 'msg_script'),
      ...sent('why is the sky blue?', 'u-6'),
      ...scriptCall('Bash', 'msg_script'),
      answer('Shorter wavelengths scatter more.', 'msg_answer'),
      ...scriptCall('Bash', 'msg_script'),
      answer('Done.', 'msg_done'),
    ]);
    expect(shape(nodes)).toEqual(['user', 'work(3)', 'user', 'tool', 'text', 'tool', 'text']);
    expect(nodes.some((node) => node.kind === 'text' && node.reply === true)).toBe(true);
  });

  // Typed while Claude was still answering the first: the second bubble's own
  // `started` has not come, and the answer to the first is still owed.
  it('is still the answer to the first message when a second is sent before it', () => {
    const view = buildSessionView([
      bubble('go'),
      ...call('Read'),
      ...sent('what is X?', 'u-8'),
      bubble('and Y?', { sentMidTurn: true, sendUuid: 'u-9' }),
      says('X is Y.'),
      ...call('Grep'),
      ...call('Edit'),
      says('Done.'),
    ]);
    expect(view.main.find((item) => item.kind === 'text' && item.text === 'X is Y.')).toMatchObject({ reply: true });
  });

  // Stopped before the answer: a turn no message starts - a finished
  // background task - must not have its first line taken for that answer.
  it('is not owed past the end of the turn the message went into', () => {
    const view = buildSessionView([
      bubble('go'),
      ...scriptCall('Bash', 'msg_script'),
      ...sent('how is it going?', 'u-10'),
      ...scriptCall('Bash', 'msg_script'),
      { type: 'result', subtype: 'error_during_execution', duration_ms: 1000 },
      answer('Build finished.', 'msg_later'),
      ...scriptCall('Read', 'msg_later'),
    ]);
    expect(view.main.some((item) => item.kind === 'text' && item.reply === true)).toBe(false);
  });

  // Claude's words to the user between calls come back as a `thinking` block
  // of their own (the API's "progress updates"), in the same response as the
  // reasoning before it, so the answer was a second Thinking row inside the
  // window. Reported 2026-12-21.
  const thought = (words: string, response: string, extra: Record<string, unknown> = {}): RawMessage => ({
    type: 'assistant',
    parent_tool_use_id: null,
    message: { id: response, content: [{ type: 'thinking', thinking: words }] },
    ...extra,
  });

  it('stands outside the window when it comes back as a second thinking block', () => {
    const nodes = windows([
      bubble('go'),
      ...call('Read'),
      ...call('Bash'),
      ...sent('the button overlaps the label', 'u-11'),
      thought('The label has no margin.', 'msg_answer'),
      thought('You are right, it has one now.\n\n', 'msg_answer'),
      ...scriptCall('Bash', 'msg_answer'),
      ...scriptCall('Read', 'msg_answer'),
      answer('Done.', 'msg_done'),
    ]);
    expect(shape(nodes)).toEqual(['user', 'work(2)', 'user', 'thinking', 'text', 'work(2)', 'text']);
    expect(nodes[4]).toMatchObject({ kind: 'text', reply: true, text: 'You are right, it has one now.' });
  });

  // Only once a thought in this session has taken time: behind a proxy that
  // hands the whole response over at once, reasoning takes no time either.
  it('is told from reasoning by arriving whole when no reasoning came before it', () => {
    const asked = (took: number, firstThought = 2000) =>
      buildSessionView([
        bubble('go'),
        thought('Read the file first.', 'msg_first', { thinking_duration_ms: firstThought }),
        ...call('Read'),
        ...sent('where is the footer?', 'u-12'),
        thought('The footer stays, the list goes above it.', 'msg_answer', { thinking_duration_ms: took }),
        ...scriptCall('Bash', 'msg_answer'),
      ]).main.find((item) => 'text' in item && item.text.startsWith('The footer'));
    expect(asked(2)).toMatchObject({ kind: 'text', reply: true });
    expect(asked(900)).toMatchObject({ kind: 'thinking' });
    expect(asked(2, 1)).toMatchObject({ kind: 'thinking' });
  });

  it('leaves a thought in another response alone', () => {
    const view = buildSessionView([bubble('go'), thought('One.', 'msg_a'), thought('Two.', 'msg_b')]);
    expect(view.main.map((item) => item.kind)).toEqual(['user', 'thinking', 'thinking']);
  });

  it('folds in as narration when nobody asked anything', () => {
    const nodes = windows([
      bubble('go'),
      ...call('Read'),
      thought('The parser is next.', 'msg_n'),
      thought('Now the parser.', 'msg_n'),
      ...scriptCall('Edit', 'msg_n'),
      answer('Done.', 'msg_done'),
    ]);
    expect(shape(nodes)).toEqual(['user', 'work(4)', 'text']);
    expect(nodes[1]?.kind === 'work' && nodes[1].items.map((item) => item.kind)).toEqual(['tool', 'thinking', 'text', 'tool']);
  });

  // A stored transcript has no result frame: the CLI's own line is what says
  // the turn was stopped.
  it('is not owed past a Stop on a reopened session', () => {
    const view = buildSessionView([
      bubble('go'),
      ...call('Read'),
      bubble('how is it going?', { isQueuedCommand: true }),
      ...call('Bash'),
      { type: 'user', parent_tool_use_id: null, message: { content: [{ type: 'text', text: '[Request interrupted by user]' }] } },
      answer('Build finished.', 'msg_later'),
      ...call('Read'),
    ]);
    expect(view.main.some((item) => item.kind === 'text' && item.reply === true)).toBe(false);
  });

  it('does not make the next call land in a window', () => {
    const view = buildSessionView([...call('Read'), ...call('Bash'), ...sent('what is X?', 'u-5'), says('X is Y.')]);
    expect(continuesWork(workWindows(view.main, true))).toBe(false);
  });
});
