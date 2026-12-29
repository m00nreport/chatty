import { useRef, useState } from 'react';
import type { ElicitContent, ElicitationAsk } from '../../../src/types';
import { contentFrom, initialValues } from '../../../src/elicitation';
import { useCardFocus } from '../cardFocus';
import { AskDetail } from './AskDetail';
import type { ElicitField, ElicitValues } from '../../../src/elicitation';

type Props = {
  requests: ElicitationAsk[];
  onAnswer: (requestId: string, action: 'accept' | 'decline', content?: ElicitContent) => void;
  onOpen: (requestId: string) => void;
};

/**
 * An MCP server that stopped in the middle of a tool call to ask something.
 *
 * Until this card the panel declined every one of these without a word - the
 * SDK's default when nobody handles them - so a server that needed a sign-in
 * or one answer simply failed. See `src/elicitation.ts` for what was measured.
 *
 * In the conversation rather than pinned, for the reason the question card
 * moved there: a form can be as tall as the panel, and a pinned card that tall
 * covers the conversation someone needs in order to answer it.
 *
 * Everything on it except the button labels came from the server, so it is
 * drawn as text and nothing else. The configured server name leads, because
 * that is the name the person gave it; the server's own label for itself does
 * not replace it.
 */
function Head({ request }: { request: ElicitationAsk }) {
  return (
    <>
      <div className="ask-head">
        <span className="ask-tool">{request.server}</span>
        <span className="ask-server" data-tooltip="An MCP server you configured is asking">
          MCP server
        </span>
        {request.displayName && request.displayName !== request.server && (
          <span className="elicit-display-name">{request.displayName}</span>
        )}
      </div>
      {request.title && <div className="question-text">{request.title}</div>}
      <div className="elicit-message">{request.message}</div>
      {request.description && <div className="ask-why">{request.description}</div>}
    </>
  );
}

function OptionRows({
  field,
  value,
  onChange,
}: {
  field: ElicitField;
  value: string | string[];
  onChange: (next: string | string[]) => void;
}) {
  const many = field.kind === 'choices';
  const picked = Array.isArray(value) ? value : value === '' ? [] : [value];
  return (
    <div className="question-options elicit-options" role={many ? 'group' : 'radiogroup'}>
      {(field.options ?? []).map((option) => {
        const chosen = picked.includes(option.value);
        return (
          <button
            type="button"
            key={option.value}
            className={`question-option${chosen ? ' chosen' : ''}`}
            role={many ? 'checkbox' : 'radio'}
            aria-checked={chosen}
            onClick={() => {
              if (many) {
                onChange(
                  chosen ? picked.filter((entry) => entry !== option.value) : [...picked, option.value]
                );
              } else {
                // A second press on the chosen one clears an optional answer;
                // a required one has nothing to go back to.
                onChange(chosen && !field.required ? '' : option.value);
              }
            }}
          >
            <span className="question-label">{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}

const INPUT_TYPE: Record<NonNullable<ElicitField['format']>, string> = {
  email: 'email',
  uri: 'url',
  date: 'date',
  'date-time': 'text',
};

function Field({
  field,
  value,
  error,
  onChange,
  inputRef,
}: {
  field: ElicitField;
  value: string | boolean | string[];
  error: string | undefined;
  onChange: (next: string | boolean | string[]) => void;
  inputRef?: React.Ref<HTMLInputElement>;
}) {
  const id = `elicit-${field.key}`;
  const hint = field.description && <div className="elicit-hint">{field.description}</div>;
  const problem = error && <div className="elicit-error">{error}</div>;

  if (field.kind === 'boolean') {
    return (
      <div className="elicit-field">
        <label className="elicit-check">
          <input
            ref={inputRef}
            type="checkbox"
            checked={value === true}
            onChange={(event) => onChange(event.target.checked)}
          />
          <span>{field.label}</span>
        </label>
        {hint}
        {problem}
      </div>
    );
  }

  if (field.kind === 'choice' || field.kind === 'choices') {
    return (
      <div className="elicit-field">
        <div className="elicit-label">
          {field.label}
          {field.required && <span className="elicit-required"> *</span>}
        </div>
        {hint}
        <OptionRows
          field={field}
          value={typeof value === 'boolean' ? '' : value}
          onChange={onChange}
        />
        {problem}
      </div>
    );
  }

  return (
    <div className="elicit-field">
      <label className="elicit-label" htmlFor={id}>
        {field.label}
        {field.required && <span className="elicit-required"> *</span>}
      </label>
      {hint}
      <input
        ref={inputRef}
        id={id}
        className={`elicit-input${error ? ' invalid' : ''}`}
        type={field.format ? INPUT_TYPE[field.format] : 'text'}
        inputMode={field.kind === 'integer' ? 'numeric' : field.kind === 'number' ? 'decimal' : undefined}
        value={typeof value === 'string' ? value : ''}
        placeholder={field.format === 'date-time' ? '2026-01-31T09:00' : undefined}
        aria-invalid={error ? true : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
      {problem}
    </div>
  );
}

function FormCard({
  request,
  fields,
  onAnswer,
}: {
  request: ElicitationAsk;
  fields: ElicitField[];
  onAnswer: Props['onAnswer'];
}) {
  const [values, setValues] = useState<ElicitValues>(() => initialValues(fields));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const first = useRef<HTMLInputElement>(null);
  const card = useRef<HTMLFormElement>(null);

  // Where the keyboard goes: the first thing to type into, or the card itself
  // when the first field is a row of options.
  useCardFocus(card, () => first.current ?? card.current, request.requestId);

  const submit = () => {
    const result = contentFrom(fields, values);
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    onAnswer(request.requestId, 'accept', result.content);
  };

  return (
    <form
      ref={card}
      className="ask elicit"
      tabIndex={-1}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <Head request={request} />
      {fields.length > 0 && (
        <div className="elicit-fields">
          {fields.map((field, index) => (
            <Field
              key={field.key}
              field={field}
              value={values[field.key]}
              error={errors[field.key]}
              inputRef={index === 0 ? first : undefined}
              onChange={(next) => {
                setValues((previous) => ({ ...previous, [field.key]: next }));
                // The complaint goes as soon as the field is touched: it was
                // about the value that is no longer there.
                if (errors[field.key]) {
                  setErrors((previous) => {
                    const rest = { ...previous };
                    delete rest[field.key];
                    return rest;
                  });
                }
              }}
            />
          ))}
        </div>
      )}
      <div className="ask-actions">
        <button
          type="button"
          className="ask-deny"
          onClick={() => onAnswer(request.requestId, 'decline')}
          data-tooltip="Say no. The tool carries on without an answer."
        >
          Decline
        </button>
        <button type="submit" className="ask-allow" data-tooltip="Send this to the server">
          Submit
        </button>
      </div>
    </form>
  );
}

/**
 * A page to open, nearly always a sign-in. The click is the consent: nothing
 * opens by itself, and the host opens the link it checked rather than one this
 * card hands back.
 *
 * Done is a separate press because of what it does. The CLI retries the tool
 * the moment it hears `accept` - measured: accepted before the sign-in landed,
 * three retries failed inside a tenth of a second - so it has to mean "I have
 * finished there", which only the person knows.
 */
function UrlCard({
  request,
  url,
  host,
  onAnswer,
  onOpen,
}: {
  request: ElicitationAsk;
  url: string;
  host: string;
  onAnswer: Props['onAnswer'];
  onOpen: Props['onOpen'];
}) {
  const [opened, setOpened] = useState(false);
  const openRef = useRef<HTMLButtonElement>(null);
  const doneRef = useRef<HTMLButtonElement>(null);
  const card = useRef<HTMLDivElement>(null);
  useCardFocus(card, () => (opened ? doneRef : openRef).current, `${request.requestId} ${opened}`, { moves: true });

  return (
    <div className="ask elicit" ref={card}>
      <Head request={request} />
      <AskDetail text={url} />
      <div className="ask-why">
        {opened
          ? 'When you have finished in the browser, press Done so the server can try again.'
          : `Opens ${host} in your browser.`}
      </div>
      <div className="ask-actions">
        <button
          type="button"
          className="ask-deny"
          onClick={() => onAnswer(request.requestId, 'decline')}
          data-tooltip="Say no. The tool call stops."
        >
          Decline
        </button>
        <button
          type="button"
          ref={openRef}
          className={opened ? undefined : 'ask-allow'}
          onClick={() => {
            onOpen(request.requestId);
            setOpened(true);
          }}
        >
          {opened ? 'Open again' : `Open ${host}`}
        </button>
        {opened && (
          <button
            type="button"
            ref={doneRef}
            className="ask-allow"
            onClick={() => onAnswer(request.requestId, 'accept')}
          >
            Done
          </button>
        )}
      </div>
    </div>
  );
}

/** Something the panel cannot draw faithfully. Said, rather than declined in silence. */
function UnsupportedCard({
  request,
  reason,
  onAnswer,
}: {
  request: ElicitationAsk;
  reason: string;
  onAnswer: Props['onAnswer'];
}) {
  const card = useRef<HTMLDivElement>(null);
  const decline = useRef<HTMLButtonElement>(null);
  useCardFocus(card, () => decline.current, request.requestId);
  return (
    <div className="ask elicit" ref={card}>
      <Head request={request} />
      <div className="ask-why">{reason}</div>
      <div className="ask-actions">
        <button
          type="button"
          ref={decline}
          className="ask-allow"
          onClick={() => onAnswer(request.requestId, 'decline')}
        >
          Decline
        </button>
      </div>
    </div>
  );
}

export function Elicitations({ requests, onAnswer, onOpen }: Props) {
  if (requests.length === 0) {
    return null;
  }
  return (
    <div className="asks">
      {requests.map((request) =>
        request.mode === 'form' ? (
          <FormCard
            key={request.requestId}
            request={request}
            fields={request.fields}
            onAnswer={onAnswer}
          />
        ) : request.mode === 'url' ? (
          <UrlCard
            key={request.requestId}
            request={request}
            url={request.url}
            host={request.host}
            onAnswer={onAnswer}
            onOpen={onOpen}
          />
        ) : (
          <UnsupportedCard
            key={request.requestId}
            request={request}
            reason={request.reason}
            onAnswer={onAnswer}
          />
        )
      )}
    </div>
  );
}
