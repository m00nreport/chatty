import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { answeredInput, questionsFrom, QUESTION_TOOL } from '../src/questions';

const asked = {
  questions: [
    {
      question: 'How should Mission Control be triggered?',
      header: 'Trigger',
      options: [
        { label: 'Gesture', description: 'Swipe up with three fingers' },
        { label: 'Keyboard shortcut' },
      ],
      multiSelect: false,
    },
  ],
};

describe('reading a question out of the tool call', () => {
  it('is the tool the CLI actually names', () => {
    // The interception hangs off this string; a typo would silently fall back
    // to the permission dialog and nobody would see a card at all.
    expect(QUESTION_TOOL).toBe('AskUserQuestion');
  });

  it('keeps the question, its chip and its options', () => {
    expect(questionsFrom(asked)).toEqual([
      {
        question: 'How should Mission Control be triggered?',
        header: 'Trigger',
        options: [
          { label: 'Gesture', description: 'Swipe up with three fingers' },
          { label: 'Keyboard shortcut' },
        ],
        multiSelect: false,
      },
    ]);
  });

  it('defaults to one answer rather than several', () => {
    // Absent means single choice. Reading it as multi would let a half-made
    // pick look complete.
    const [question] = questionsFrom({ questions: [{ question: 'q', options: [{ label: 'a' }] }] })!;
    expect(question.multiSelect).toBe(false);
  });

  it('drops an option with no label to click', () => {
    const [question] = questionsFrom({
      questions: [{ question: 'q', options: [{ label: 'a' }, { description: 'no label' }] }],
    })!;
    expect(question.options).toEqual([{ label: 'a' }]);
  });

  it('keeps a question with no options, since Other can always answer it', () => {
    // Not dropped: the card always offers a free-text Other, so even a
    // question that arrived with nothing to click still has a way to answer.
    expect(questionsFrom({ questions: [{ question: 'q', options: [] }] })).toEqual([
      { question: 'q', options: [], multiSelect: false },
    ]);
  });

  it('says nothing about a question with no text of its own', () => {
    expect(questionsFrom({ questions: [{ options: [{ label: 'a' }] }] })).toBeUndefined();
  });

  it('says nothing about a call that carries no questions', () => {
    expect(questionsFrom({})).toBeUndefined();
    expect(questionsFrom({ questions: 'soon' })).toBeUndefined();
    expect(questionsFrom(null)).toBeUndefined();
  });
});

describe('answering it', () => {
  it('adds the answers without dropping the questions', () => {
    // The tool reads its own questions back out of its input, so replacing the
    // input with the answers alone would leave it answering nothing.
    const answers = { 'How should Mission Control be triggered?': 'Gesture' };
    expect(answeredInput(asked, answers)).toEqual({ ...asked, answers });
  });

  it('survives a call whose input went missing', () => {
    expect(answeredInput(undefined, { q: 'a' })).toEqual({ answers: { q: 'a' } });
  });
});

describe('what the transcript is left with afterwards', () => {
  /**
   * The card is destroyed by the act of answering it - `setQuestions` filters
   * it out - so the record has to be written from the same handler, before
   * that happens. There is no DOM in this lane to render App.tsx in, and the
   * wiring is the half that gets forgotten (the same check exists for the
   * tool-call switch), so this reads the source.
   */
  const APP = readFileSync(
    path.join(__dirname, '..', 'webview-ui', 'src', 'App.tsx'),
    'utf8'
  );
  const handler = APP.slice(
    APP.indexOf('const answerQuestions ='),
    APP.indexOf('const decidePlan =')
  );

  it('writes the answer into the conversation', () => {
    expect(handler).toContain("type: 'companion_questions'");
  });

  it('reads the card before removing it, not after', () => {
    // Reversed, `asked` is undefined and the row is silently never written -
    // which looks exactly like the bug this fixes.
    //
    // The removal is a dispatch now rather than a setState, and this looks for
    // that. Both halves are asserted to EXIST first: a source-text guard whose
    // pattern has gone stale does not fail, it finds -1 and quietly compares
    // against nothing, which is how a guard stops guarding without anyone
    // noticing.
    const read = handler.indexOf('const asked =');
    const removed = handler.indexOf("kind: 'questionAnswered'");
    expect(read, 'the card is no longer read - has answerQuestions changed shape?').toBeGreaterThan(-1);
    expect(removed, 'the card is no longer removed here - has the action been renamed?').toBeGreaterThan(-1);
    expect(read).toBeLessThan(removed);
  });

  it('sends the answer on either way, so a drawing bug cannot block the turn', () => {
    // The turn is stopped until the response reaches the host. If that call
    // ever moved inside the `if (asked)` above it, a card the panel had lost
    // track of would hang the session rather than losing a transcript row.
    const record = handler.indexOf('if (asked)');
    const respond = handler.indexOf("type: 'questionResponse'");
    expect(record).toBeGreaterThan(-1);
    expect(respond).toBeGreaterThan(record);
    expect(handler.slice(record, respond)).toContain('}');
  });
});

/**
 * The card itself, read as text.
 *
 * `primaryAction` being right proves nothing about whether the component calls
 * it, and that gap is exactly what shipped: the pager had known which control
 * was live all along, and the key handler never asked. There is no DOM in this
 * suite - vitest runs on node with no jsdom - so this is the only lane that can
 * see the wiring at all.
 */
describe('the questions card, and the one control it draws twice', () => {
  const CARD = readFileSync(
    path.join(__dirname, '..', 'webview-ui', 'src', 'components', 'Questions.tsx'),
    'utf8'
  );

  it('answers Enter at all', () => {
    // The whole of the reported bug: Left, Right and the digits were handled
    // and Enter was not, so a finished card ignored the most obvious key on
    // the board.
    expect(CARD).toContain('KEY.enter');
  });

  it('sends Enter and the button through the same decision', () => {
    // Not "Enter calls send". Two places each deciding for themselves what the
    // primary action is can drift, and the greyed-button case is where that
    // costs something: a card that sends half an answer because the keyboard
    // disagreed with the button is worse than one that ignores a keypress.
    expect(CARD).toContain('primaryAction(state)');
    // Both buttons run the shared function rather than their own body.
    const onClicks = [...CARD.matchAll(/onClick=\{([^}]*)\}/g)].map((match) => match[1].trim());
    expect(onClicks.filter((body) => body === 'primary')).toHaveLength(2);
    expect(onClicks, 'a button that still sends directly has drifted').not.toContain('send');
  });
});
