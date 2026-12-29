import { describe, it, expect } from 'vitest';
import { withUnansweredQuestions } from '../src/unansweredQuestions';
import { buildSessionView } from '../webview-ui/src/session/reducer';
import type { RawMessage } from '../webview-ui/src/session/types';

/**
 * A question the reader never got to answer still says so when the session is
 * reopened.
 *
 * The shape below is the one that reported it: the turn stopped on
 * `AskUserQuestion`, the window was reloaded, and the transcript kept a
 * `tool_use` that will never get a result.
 */

const ask = (id: string) => ({
  type: 'assistant',
  message: {
    role: 'assistant',
    content: [
      {
        type: 'tool_use',
        id,
        name: 'AskUserQuestion',
        input: {
          questions: [
            {
              question: 'Which store should this go to?',
              header: 'Store',
              options: [{ label: 'Both' }, { label: 'Open VSX only' }],
              multiSelect: false,
            },
          ],
        },
      },
    ],
  },
});

const answer = (id: string) => ({
  type: 'user',
  message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id }] },
});

describe('withUnansweredQuestions', () => {
  it('reports a question with no result', () => {
    expect(withUnansweredQuestions([ask('t1')])[1]).toEqual({
      type: 'companion_questions',
      parent_tool_use_id: null,
      items: [{ question: 'Which store should this go to?', header: 'Store', answer: '' }],
      skipped: false,
      unanswered: true,
    });
  });

  it('puts the card where the question was asked, not at the end', () => {
    // The dangling call never gains a result, so a card appended at the end
    // would come back under work that happened hours later on every reload.
    const later = { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'much later' }] } };
    const out = withUnansweredQuestions([ask('t1'), later]);
    expect(out).toHaveLength(3);
    expect((out[1] as { type: string }).type).toBe('companion_questions');
    expect(out[2]).toBe(later);
  });

  it('says nothing about one that was answered', () => {
    const messages = [ask('t1'), answer('t1')];
    expect(withUnansweredQuestions(messages)).toBe(messages);
  });

  it('keeps the subagent that asked, so the card can name it', () => {
    const fromAgent = { ...ask('t1'), parent_tool_use_id: 'agent-1' };
    expect(withUnansweredQuestions([fromAgent])[1]).toMatchObject({
      parent_tool_use_id: 'agent-1',
    });
  });

  it('leaves a malformed call as the tool row it already is', () => {
    const empty = {
      type: 'assistant',
      message: {
        role: 'assistant',
        content: [{ type: 'tool_use', id: 't1', name: 'AskUserQuestion', input: {} }],
      },
    };
    expect(withUnansweredQuestions([empty])).toHaveLength(1);
  });

  it('draws as the same folded card an answered question leaves', () => {
    const view = buildSessionView([
      ...(withUnansweredQuestions([
        { type: 'user', message: { role: 'user', content: 'ship it' } },
        ask('t1'),
      ]) as RawMessage[]),
      { type: 'companion_history_end' },
    ] as RawMessage[]);
    const card = view.main.find((item) => item.kind === 'questions');
    expect(card).toMatchObject({ unanswered: true, skipped: false });
  });
});
