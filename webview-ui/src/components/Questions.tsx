import { useEffect, useRef, useState } from 'react';
import type { QuestionAnswers, QuestionRequest } from '../../../src/types';
import { afterPick, pagerState, primaryAction, withOther } from '../questionPager';
import { useCardFocus } from '../cardFocus';
import { KEY } from '../keys';
import type { Picked } from '../questionPager';
import { Chevron } from './Chevron';

type Props = {
  requests: QuestionRequest[];
  onAnswer: (requestId: string, answers?: QuestionAnswers) => void;
};

/**
 * A question Claude stopped to ask, at the end of the conversation rather than
 * pinned above the composer where the permission prompt is.
 *
 * It was pinned until 2026-09-21, on the argument that the turn is blocked
 * until it is answered so it has to be seen. True, and it was paid for in the
 * wrong currency: a card that cannot scroll away also cannot be scrolled PAST,
 * and on a 800px window four options with a sentence each (445px, measured)
 * left 144px of transcript - so the context someone needs in order to answer
 * was the thing the question covered up. Drawn here it arrives in view like
 * any other message, the reader can go up for what was said before it, and the
 * jump-to-bottom arrow is the way back to the buttons.
 *
 * ONE question at a time. Three of them drawn one under another filled the
 * panel and pushed the conversation off it, and they were all asked at once,
 * so there was nothing left to read while deciding. Where the paging goes and
 * what the button says is `questionPager.ts`, which is where the edges are.
 *
 * Options are numbered because that is how they get referred to out loud - and
 * the number is also the key that picks it, which is what the numbering was
 * always implying.
 */
function Card({ request, onAnswer }: { request: QuestionRequest; onAnswer: Props['onAnswer'] }) {
  const [picked, setPicked] = useState<Picked>({});
  // Keyed by question text, same as `picked`. A key present (even "") means
  // the Other row is open for that question - typing here never touches
  // `picked` directly, `withOther` folds it in wherever the answer is read.
  const [otherText, setOtherText] = useState<Record<string, string>>({});
  const [index, setIndex] = useState(0);
  const card = useRef<HTMLDivElement>(null);
  const otherInput = useRef<HTMLInputElement>(null);

  const merged = withOther(picked, otherText);
  const state = pagerState(request.questions, merged, index);
  const item = request.questions[state.index];
  const otherOpen = item ? item.question in otherText : false;

  // The CARD, not its first option, so a card can be answered without touching
  // the mouse - including after it has moved on by itself.
  //
  // It used to be the first option, and that option then looked ANSWERED: the
  // focus ring is `--accent` and so is the border of a chosen option, only
  // thicker, so the ring read as a pick nobody made. It showed up only
  // sometimes, because `:focus-visible` follows the last gesture - send the
  // message with the keyboard and the ring is there, click Send and it is not.
  // The key handler is on this div and always was, so nothing about answering
  // by keyboard changes; what goes is Space picking option one by accident.
  // Not while a message is being typed: a digit in it would pick an option.
  useCardFocus(card, () => card.current, `${request.requestId} ${state.index}`, { moves: true });

  // Other opened, by a click or its own digit shortcut: move the caret into
  // it, so it can be typed into straight away.
  useEffect(() => {
    if (otherOpen) {
      otherInput.current?.focus();
    }
  }, [otherOpen]);

  const choose = (label: string) => {
    const current = picked[item.question] ?? [];
    const next: Picked = item.multiSelect
      ? {
          ...picked,
          [item.question]: current.includes(label)
            ? current.filter((entry) => entry !== label)
            : [...current, label],
        }
      : { ...picked, [item.question]: [label] };
    setPicked(next);

    // Single-select is exclusive: picking a real option closes Other so the
    // two can't both be "chosen" for the same question at once.
    let nextOther = otherText;
    if (!item.multiSelect && item.question in otherText) {
      nextOther = { ...otherText };
      delete nextOther[item.question];
      setOtherText(nextOther);
    }

    // Worked out from the answers as they will BE, not as they were: the
    // question just answered must not count as the one still waiting.
    setIndex(afterPick(request.questions, withOther(next, nextOther), state.index, item));
  };

  const openOther = () => {
    // Same exclusivity as above, from the other direction: opening Other on a
    // single-select question drops whatever real option was chosen.
    if (!item.multiSelect && (picked[item.question] ?? []).length > 0) {
      setPicked({ ...picked, [item.question]: [] });
    }
    setOtherText({ ...otherText, [item.question]: otherText[item.question] ?? '' });
  };

  const onOtherKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    // Typing is not a shortcut: digits must become text and the arrow keys
    // must move the caret, neither of which the card's own handler may see.
    event.stopPropagation();
    if (event.key === KEY.escape) {
      event.preventDefault();
      const next = { ...otherText };
      delete next[item.question];
      setOtherText(next);
      return;
    }
    if (event.key === KEY.enter) {
      event.preventDefault();
      // The same commit gesture as Enter on the card, so it ends in the same
      // place: send when nothing is left to answer, otherwise move on the way
      // a pick does. Multi-select still does not move by itself - picking is
      // how that answer is built, so moving would take the card away mid-answer.
      if (primaryAction(state) === 'send') {
        send();
      } else if (!item.multiSelect) {
        setIndex(afterPick(request.questions, merged, state.index, item));
      }
    }
  };

  // Every question needs an answer: the tool asked them together, and half an
  // answer is a worse input than none.
  const send = () => {
    const answers: QuestionAnswers = {};
    for (const question of request.questions) {
      answers[question.question] = (merged[question.question] ?? []).join(', ');
    }
    onAnswer(request.requestId, answers);
  };

  /**
   * The button at the bottom right and the Enter key are one control, so they
   * run one function. They used to be two, and Enter simply had no arm at all
   * in the handler below - so on the last question, with every answer picked
   * and the button lit, Enter did nothing.
   */
  const primary = () => {
    const action = primaryAction(state);
    if (action === 'next') {
      setIndex(state.goesTo);
    } else if (action === 'send') {
      send();
    }
    // `blocked` does nothing, which is what the greyed button does too.
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === KEY.enter) {
      event.preventDefault();
      primary();
      return;
    }
    if (event.key === KEY.left && state.canBack) {
      event.preventDefault();
      setIndex(state.index - 1);
      return;
    }
    if (event.key === KEY.right && state.canNext) {
      event.preventDefault();
      setIndex(state.index + 1);
      return;
    }
    // The number beside each option, used as the number beside each option -
    // Other included, one past the last real option.
    const digit = Number(event.key);
    const otherNumber = item.options.length + 1;
    if (Number.isInteger(digit) && digit >= 1 && digit <= otherNumber) {
      event.preventDefault();
      if (digit === otherNumber) {
        openOther();
      } else {
        choose(item.options[digit - 1].label);
      }
    }
  };

  if (!item) {
    return null;
  }

  return (
    <div className="ask question" ref={card} tabIndex={-1} onKeyDown={onKeyDown}>
      <div className="ask-head">
        <span className="ask-tool">Questions</span>
        {request.agent && <span className="ask-agent">{request.agent}</span>}
        {/* The topic chip belongs on the card's own line. Above the question it
            read as a second title saying the same thing in fewer words, and the
            question is the title. */}
        {item.header && <span className="question-topic">{item.header}</span>}
        {/* Only when there is more than one. "1 of 1" beside two dead arrows
            is chrome that says nothing. */}
        {state.paged && (
          <span className="question-pager">
            <span className="question-count">
              {state.index + 1} of {state.count}
            </span>
            {/* Wrapped, like the Continue button below and for the same
                reason: a disabled control dispatches no pointer events, so a
                hint on the button itself would vanish in exactly the state
                that explains why it cannot be pressed. See Tooltip.tsx. */}
            <span className="tooltip-anchor" data-tooltip="Previous question">
              <button
                type="button"
                className="question-step"
                disabled={!state.canBack}
                onClick={() => setIndex(state.index - 1)}
                aria-label="Previous question"
              >
                <Chevron back />
              </button>
            </span>
            <span className="tooltip-anchor" data-tooltip="Next question">
              <button
                type="button"
                className="question-step"
                disabled={!state.canNext}
                onClick={() => setIndex(state.index + 1)}
                aria-label="Next question"
              >
                <Chevron />
              </button>
            </span>
          </span>
        )}
      </div>

      <div className="question-item">
        <div className="question-text">{item.question}</div>
        <div className="question-options">
          {item.options.map((option, position) => {
            const chosen = (picked[item.question] ?? []).includes(option.label);
            return (
              <button
                type="button"
                key={option.label}
                className={`question-option${chosen ? ' chosen' : ''}`}
                onClick={() => choose(option.label)}
              >
                <span className="question-number">{position + 1}</span>
                <span className="question-label">{option.label}</span>
                {option.description && (
                  <span className="question-description">{option.description}</span>
                )}
              </button>
            );
          })}
          {otherOpen ? (
            <div className="question-option question-other chosen">
              <span className="question-number">{item.options.length + 1}</span>
              <input
                ref={otherInput}
                type="text"
                className="question-other-input"
                value={otherText[item.question]}
                placeholder="Write your own answer"
                onChange={(event) =>
                  setOtherText({ ...otherText, [item.question]: event.target.value })
                }
                onKeyDown={onOtherKeyDown}
              />
            </div>
          ) : (
            <button
              type="button"
              className="question-option question-other"
              onClick={openOther}
            >
              <span className="question-number">{item.options.length + 1}</span>
              <span className="question-label">Other...</span>
            </button>
          )}
        </div>
      </div>

      <div className="ask-actions">
        <button
          className="ask-deny"
          onClick={() => onAnswer(request.requestId)}
          data-tooltip="Let Claude decide this one and carry on"
        >
          Skip
        </button>
        {state.action === 'next' ? (
          <button
            className="ask-allow"
            onClick={primary}
            data-tooltip="Go to the next unanswered question"
          >
            Next
          </button>
        ) : (
          /* The hint that made this wrapper necessary: "Every question needs
             an answer" exists FOR the disabled state and says nothing in the
             other one, and a disabled button dispatches no pointer events. */
          <span
            className="tooltip-anchor"
            data-tooltip={state.ready ? 'Send these answers' : 'Answer every question first'}
          >
            <button className="ask-allow" disabled={!state.ready} onClick={primary}>
              Continue
            </button>
          </span>
        )}
      </div>
    </div>
  );
}

export function Questions({ requests, onAnswer }: Props) {
  if (requests.length === 0) {
    return null;
  }
  return (
    <div className="asks">
      {requests.map((request) => (
        <Card key={request.requestId} request={request} onAnswer={onAnswer} />
      ))}
    </div>
  );
}
