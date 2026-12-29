/**
 * An MCP server stopping in the middle of a tool call to ask the person
 * something - MCP calls it elicitation.
 *
 * Before this the panel passed no `onElicitation`, and the SDK's default for
 * that is to decline. Measured 2026-09-22 (`scripts/probe-elicitation.mjs`):
 * the server got `{ action: 'decline' }`, the tool call failed or went on
 * without the answer, and nothing on screen said a question had been asked.
 *
 * Two shapes reach us, and the probe settled which:
 *
 * - **A form.** A flat object of string / number / boolean / enum fields -
 *   MCP's own schema forbids nesting (`ElicitRequestFormParamsSchema` in
 *   `@modelcontextprotocol/sdk`, read, not assumed). So this is a small form,
 *   not a JSON Schema engine.
 * - **A URL**, usually a sign-in, by two roads. The server asks for it
 *   directly, which a CLI as old as 2.1.280 refuses and 2.1.354 passes on. Or
 *   the tool fails with -32042 (UrlElicitationRequired) and the CLI turns that
 *   into an ask. There `accept` makes the CLI retry the tool AT ONCE, so it
 *   means "I have finished in the browser", not "open it" - accepted before
 *   the sign-in lands, the retries fail in a tenth of a second.
 *
 * Anything that cannot be drawn faithfully - a field type outside that list,
 * a link that is not a web page - becomes an `unsupported` card with Decline
 * only. Declining silently is exactly the bug; a card that says what was asked
 * and that it cannot be answered here is not.
 *
 * Nothing here imports `vscode` or the SDK, so the webview can import it too.
 */

import { externalUrl } from './links';

/** The request as the SDK hands it over, narrowed to what is read. */
export type IncomingElicitation = {
  serverName: string;
  message: string;
  mode?: 'form' | 'url';
  url?: string;
  requestedSchema?: Record<string, unknown>;
  title?: string;
  displayName?: string;
  description?: string;
};

export type ElicitOption = { value: string; label: string };

export type ElicitField = {
  key: string;
  /** The schema's `title`, or the key when it has none. */
  label: string;
  description?: string;
  kind: 'text' | 'number' | 'integer' | 'boolean' | 'choice' | 'choices';
  required: boolean;
  format?: 'email' | 'uri' | 'date' | 'date-time';
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
  /** For `choice` and `choices`. */
  options?: ElicitOption[];
  default?: string | number | boolean | string[];
};

type AskCommon = {
  /** The SDK's request id; the answer has to echo it. */
  requestId: string;
  /** The server's name as configured. Untrusted text, like everything below. */
  server: string;
  /** The server's own label for itself, from `_meta['anthropic/permissionDisplay']`. */
  displayName?: string;
  title?: string;
  description?: string;
  message: string;
};

export type ElicitationAsk = AskCommon &
  (
    | { mode: 'form'; fields: ElicitField[] }
    /** `host` is what the card shows prominently: where the click will go. */
    | { mode: 'url'; url: string; host: string }
    | { mode: 'unsupported'; reason: string }
  );

/** What the form holds while it is being filled in. Numbers stay text until sent. */
export type ElicitValues = Record<string, string | boolean | string[]>;

/** What goes back to the server on accept. */
export type ElicitContent = Record<string, string | number | boolean | string[]>;

export type ElicitAnswer =
  | { action: 'accept'; content?: ElicitContent }
  | { action: 'decline' }
  | { action: 'cancel' };

export const UNSUPPORTED_FIELD =
  'This server asked for something the panel cannot show as a form. Decline it, and answer it in a terminal session if it matters.';
export const UNSUPPORTED_LINK = 'This server asked to open a link that is not a web page.';

const FORMATS = new Set(['email', 'uri', 'date', 'date-time']);

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

function finite(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** `{ [key]: value }`, or nothing when there is no value - an optional field, spread in. */
function opt<K extends string, V>(key: K, value: V | undefined): Partial<Record<K, V>> {
  return value === undefined ? {} : ({ [key]: value } as Record<K, V>);
}

function strings(value: unknown): string[] | undefined {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string')
    ? (value as string[])
    : undefined;
}

/**
 * The options of an enum, in any of the three spellings MCP allows: a bare
 * `enum`, `enum` with the legacy `enumNames` beside it, or `oneOf` / `anyOf`
 * as `{ const, title }` pairs.
 */
function optionsOf(schema: Record<string, unknown>, list: 'oneOf' | 'anyOf'): ElicitOption[] | undefined {
  const values = strings(schema.enum);
  if (values) {
    const names = strings(schema.enumNames);
    return values.map((value, index) => ({
      value,
      label: names && names.length === values.length ? names[index] : value,
    }));
  }
  const pairs = schema[list];
  if (!Array.isArray(pairs)) {
    return undefined;
  }
  const options: ElicitOption[] = [];
  for (const pair of pairs) {
    const entry = record(pair);
    if (!entry || typeof entry.const !== 'string') {
      return undefined;
    }
    options.push({ value: entry.const, label: text(entry.title) ?? entry.const });
  }
  return options;
}

/** One property, or undefined when it is a shape MCP does not allow. */
function fieldFrom(key: string, raw: unknown, required: boolean): ElicitField | undefined {
  const schema = record(raw);
  if (!schema) {
    return undefined;
  }
  const base = {
    key,
    label: text(schema.title) ?? key,
    ...opt('description', text(schema.description)),
    required,
  };
  switch (schema.type) {
    case 'boolean':
      return {
        ...base,
        kind: 'boolean',
        ...(typeof schema.default === 'boolean' ? { default: schema.default } : {}),
      };
    case 'number':
    case 'integer':
      return {
        ...base,
        kind: schema.type,
        ...opt('minimum', finite(schema.minimum)),
        ...opt('maximum', finite(schema.maximum)),
        ...opt('default', finite(schema.default)),
      };
    case 'string': {
      const options = optionsOf(schema, 'oneOf');
      if (options) {
        return {
          ...base,
          kind: 'choice',
          options,
          ...(typeof schema.default === 'string' ? { default: schema.default } : {}),
        };
      }
      return {
        ...base,
        kind: 'text',
        ...(typeof schema.format === 'string' && FORMATS.has(schema.format)
          ? { format: schema.format as ElicitField['format'] }
          : {}),
        ...opt('minLength', finite(schema.minLength)),
        ...opt('maxLength', finite(schema.maxLength)),
        ...(typeof schema.default === 'string' ? { default: schema.default } : {}),
      };
    }
    case 'array': {
      const items = record(schema.items);
      const options = items ? optionsOf(items, 'anyOf') : undefined;
      if (!options) {
        return undefined;
      }
      return {
        ...base,
        kind: 'choices',
        options,
        ...opt('minItems', finite(schema.minItems)),
        ...opt('maxItems', finite(schema.maxItems)),
        ...opt('default', strings(schema.default)),
      };
    }
    default:
      return undefined;
  }
}

/**
 * The fields of a requested schema, in the order the server wrote them - or
 * undefined when any one of them cannot be drawn. All or nothing on purpose:
 * a form missing a field the server needs is an answer the server will
 * reject, or worse, accept.
 */
export function fieldsFrom(schema: unknown): ElicitField[] | undefined {
  const root = record(schema);
  if (!root || (root.type !== undefined && root.type !== 'object')) {
    return undefined;
  }
  const properties = record(root.properties) ?? {};
  const required = new Set(strings(root.required) ?? []);
  const fields: ElicitField[] = [];
  for (const [key, raw] of Object.entries(properties)) {
    const field = fieldFrom(key, raw, required.has(key));
    if (!field) {
      return undefined;
    }
    fields.push(field);
  }
  return fields;
}

/** What the card draws, from what the SDK handed over. */
export function elicitationAsk(requestId: string, request: IncomingElicitation): ElicitationAsk {
  const common: AskCommon = {
    requestId,
    server: request.serverName,
    message: request.message,
    ...(text(request.displayName) ? { displayName: request.displayName } : {}),
    ...(text(request.title) ? { title: request.title } : {}),
    ...(text(request.description) ? { description: request.description } : {}),
  };
  if (request.mode === 'url') {
    const href = request.url ? externalUrl(request.url) : undefined;
    return href
      ? { ...common, mode: 'url', url: href, host: new URL(href).host }
      : { ...common, mode: 'unsupported', reason: UNSUPPORTED_LINK };
  }
  const fields = fieldsFrom(request.requestedSchema ?? { type: 'object', properties: {} });
  return fields
    ? { ...common, mode: 'form', fields }
    : { ...common, mode: 'unsupported', reason: UNSUPPORTED_FIELD };
}

/** The form as it opens: each field at the server's default, or empty. */
export function initialValues(fields: readonly ElicitField[]): ElicitValues {
  const values: ElicitValues = {};
  for (const field of fields) {
    const given = field.default;
    if (field.kind === 'boolean') {
      values[field.key] = given === true;
    } else if (field.kind === 'choices') {
      values[field.key] = Array.isArray(given) ? given : [];
    } else {
      values[field.key] = given === undefined || Array.isArray(given) ? '' : String(given);
    }
  }
  return values;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Why one text value does not fit its field, or undefined when it does. */
function textProblem(field: ElicitField, value: string): string | undefined {
  if (field.minLength !== undefined && value.length < field.minLength) {
    return `At least ${field.minLength} characters`;
  }
  if (field.maxLength !== undefined && value.length > field.maxLength) {
    return `At most ${field.maxLength} characters`;
  }
  switch (field.format) {
    case 'email':
      return EMAIL.test(value) ? undefined : 'Not an email address';
    case 'uri':
      try {
        new URL(value);
        return undefined;
      } catch {
        return 'A full address, like https://...';
      }
    case 'date':
      return DATE.test(value) ? undefined : 'A date, as YYYY-MM-DD';
    case 'date-time':
      return Number.isNaN(Date.parse(value)) ? 'A date and time' : undefined;
    default:
      return undefined;
  }
}

/**
 * The answer to send, or what is wrong with it, keyed by field.
 *
 * An optional field left empty is left OUT, not sent as "" - an empty string
 * is a value, and a server that reads it as one gets an answer nobody gave.
 * A checkbox always has a value, so it is always sent.
 */
export function contentFrom(
  fields: readonly ElicitField[],
  values: ElicitValues
): { ok: true; content: ElicitContent } | { ok: false; errors: Record<string, string> } {
  const content: ElicitContent = {};
  const errors: Record<string, string> = {};
  for (const field of fields) {
    const value = values[field.key];
    if (field.kind === 'boolean') {
      content[field.key] = value === true;
      continue;
    }
    if (field.kind === 'choices') {
      const picked = Array.isArray(value)
        ? value.filter((entry) => field.options?.some((option) => option.value === entry))
        : [];
      if (field.required && picked.length === 0) {
        errors[field.key] = 'Pick at least one';
      } else if (field.minItems !== undefined && picked.length < field.minItems) {
        errors[field.key] = `Pick at least ${field.minItems}`;
      } else if (field.maxItems !== undefined && picked.length > field.maxItems) {
        errors[field.key] = `Pick at most ${field.maxItems}`;
      } else if (picked.length > 0 || field.required) {
        content[field.key] = picked;
      }
      continue;
    }
    const raw = typeof value === 'string' ? value : '';
    if (raw.trim() === '') {
      if (field.required) {
        errors[field.key] = 'Required';
      }
      continue;
    }
    if (field.kind === 'choice') {
      if (field.options?.some((option) => option.value === raw)) {
        content[field.key] = raw;
      } else {
        errors[field.key] = 'Pick one of the options';
      }
      continue;
    }
    if (field.kind === 'number' || field.kind === 'integer') {
      const number = Number(raw.trim());
      if (!Number.isFinite(number)) {
        errors[field.key] = 'A number';
      } else if (field.kind === 'integer' && !Number.isInteger(number)) {
        errors[field.key] = 'A whole number';
      } else if (field.minimum !== undefined && number < field.minimum) {
        errors[field.key] = `${field.minimum} or more`;
      } else if (field.maximum !== undefined && number > field.maximum) {
        errors[field.key] = `${field.maximum} or less`;
      } else {
        content[field.key] = number;
      }
      continue;
    }
    const problem = textProblem(field, raw);
    if (problem) {
      errors[field.key] = problem;
    } else {
      content[field.key] = raw;
    }
  }
  return Object.keys(errors).length > 0 ? { ok: false, errors } : { ok: true, content };
}
