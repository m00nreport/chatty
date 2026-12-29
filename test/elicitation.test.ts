import { describe, it, expect } from 'vitest';
import {
  UNSUPPORTED_FIELD,
  UNSUPPORTED_LINK,
  contentFrom,
  elicitationAsk,
  fieldsFrom,
  initialValues,
} from '../src/elicitation';
import type { ElicitField } from '../src/elicitation';

/**
 * What an MCP server's question becomes on screen, and whether an answer fits.
 *
 * The first fixture is not invented: it is the request
 * `scripts/probe-elicitation.mjs` captured from the real CLI on 2026-09-22,
 * copied field for field, so the form is tested against what actually arrives
 * rather than against a reading of the spec.
 */
const CAPTURED = {
  serverName: 'elicit',
  message: 'Who should the report be addressed to?',
  mode: 'form' as const,
  requestedSchema: {
    type: 'object',
    properties: {
      name: { type: 'string', title: 'Name', minLength: 1 },
      email: { type: 'string', title: 'Email', format: 'email' },
      copies: { type: 'integer', title: 'Copies', minimum: 1, maximum: 5, default: 1 },
      urgent: { type: 'boolean', title: 'Urgent', default: false },
      tone: { type: 'string', title: 'Tone', enum: ['formal', 'casual'] },
      region: {
        type: 'string',
        title: 'Region',
        oneOf: [
          { const: 'eu', title: 'Europe' },
          { const: 'us', title: 'United States' },
        ],
      },
      tags: { type: 'array', title: 'Tags', items: { type: 'string', enum: ['a', 'b', 'c'] } },
    },
    required: ['name', 'tone'],
  },
  title: 'Report recipient',
  displayName: 'Elicit Probe',
  description: 'The probe asks for a recipient.',
};

function formOf(request: Parameters<typeof elicitationAsk>[1]): ElicitField[] {
  const ask = elicitationAsk('r1', request);
  if (ask.mode !== 'form') {
    throw new Error(`expected a form, got ${ask.mode}`);
  }
  return ask.fields;
}

describe('the card built from what the CLI hands over', () => {
  it('draws every field of the captured request, in the server order', () => {
    const fields = formOf(CAPTURED);
    expect(fields.map((field) => [field.key, field.kind, field.required])).toEqual([
      ['name', 'text', true],
      ['email', 'text', false],
      ['copies', 'integer', false],
      ['urgent', 'boolean', false],
      ['tone', 'choice', true],
      ['region', 'choice', false],
      ['tags', 'choices', false],
    ]);
    expect(fields[1].format).toBe('email');
    expect(fields[2]).toEqual(expect.objectContaining({ minimum: 1, maximum: 5, default: 1 }));
    // The titled spelling keeps its titles; the bare one labels by value.
    expect(fields[5].options).toEqual([
      { value: 'eu', label: 'Europe' },
      { value: 'us', label: 'United States' },
    ]);
    expect(fields[4].options).toEqual([
      { value: 'formal', label: 'formal' },
      { value: 'casual', label: 'casual' },
    ]);
  });

  it('carries the permission-display header the server sent', () => {
    const ask = elicitationAsk('r1', CAPTURED);
    expect(ask).toEqual(
      expect.objectContaining({
        requestId: 'r1',
        server: 'elicit',
        title: 'Report recipient',
        displayName: 'Elicit Probe',
        description: 'The probe asks for a recipient.',
      })
    );
  });

  it('reads the legacy enumNames and the titled multi-select too', () => {
    const fields = fieldsFrom({
      type: 'object',
      properties: {
        size: { type: 'string', enum: ['s', 'm'], enumNames: ['Small', 'Medium'] },
        picks: {
          type: 'array',
          items: { anyOf: [{ const: 'x', title: 'Ex' }] },
          minItems: 1,
        },
      },
    });
    expect(fields?.[0].options).toEqual([
      { value: 's', label: 'Small' },
      { value: 'm', label: 'Medium' },
    ]);
    expect(fields?.[1]).toEqual(
      expect.objectContaining({ kind: 'choices', minItems: 1, options: [{ value: 'x', label: 'Ex' }] })
    );
  });

  it('is a form with no fields when the server sends no schema - a plain confirm', () => {
    expect(formOf({ serverName: 's', message: 'Go ahead?' })).toEqual([]);
  });

  it('refuses the whole form when any one field cannot be drawn', () => {
    // All or nothing: a form missing a field the server needs is an answer
    // the server will reject, or worse, accept.
    const ask = elicitationAsk('r1', {
      serverName: 's',
      message: 'm',
      requestedSchema: {
        type: 'object',
        properties: {
          ok: { type: 'string' },
          nested: { type: 'object', properties: {} },
        },
      },
    });
    expect(ask).toEqual(expect.objectContaining({ mode: 'unsupported', reason: UNSUPPORTED_FIELD }));
  });

  it('offers a web page to open, with its host said on its own', () => {
    const ask = elicitationAsk('r1', {
      serverName: 's',
      message: 'Sign in',
      mode: 'url',
      url: 'https://auth.example.com/login?next=%2Fhome',
    });
    expect(ask).toEqual(
      expect.objectContaining({
        mode: 'url',
        url: 'https://auth.example.com/login?next=%2Fhome',
        host: 'auth.example.com',
      })
    );
  });

  it('never offers a link that is not a web page', () => {
    for (const url of [
      'vscode://command/workbench.action.terminal.new',
      'file:///C:/Windows/System32/calc.exe',
      'javascript:alert(1)',
      'not a url',
      undefined,
    ]) {
      expect(elicitationAsk('r1', { serverName: 's', message: 'm', mode: 'url', url })).toEqual(
        expect.objectContaining({ mode: 'unsupported', reason: UNSUPPORTED_LINK })
      );
    }
  });
});

describe('the form as it opens', () => {
  it('starts each field at the server default, or empty', () => {
    expect(initialValues(formOf(CAPTURED))).toEqual({
      name: '',
      email: '',
      copies: '1',
      urgent: false,
      tone: '',
      region: '',
      tags: [],
    });
  });
});

describe('an answer against its fields', () => {
  const fields = formOf(CAPTURED);
  const filled = { ...initialValues(fields), name: 'Ada', tone: 'formal' };

  it('sends what the probe saw the server receive, typed', () => {
    const result = contentFrom(fields, {
      name: 'Ada',
      email: 'ada@example.com',
      copies: '2',
      urgent: true,
      tone: 'formal',
      region: 'eu',
      tags: ['a', 'c'],
    });
    expect(result).toEqual({
      ok: true,
      content: {
        name: 'Ada',
        email: 'ada@example.com',
        copies: 2,
        urgent: true,
        tone: 'formal',
        region: 'eu',
        tags: ['a', 'c'],
      },
    });
  });

  it('leaves an empty optional field out rather than sending ""', () => {
    const result = contentFrom(fields, filled);
    expect(result).toEqual({
      ok: true,
      content: { name: 'Ada', copies: 1, urgent: false, tone: 'formal' },
    });
  });

  it('names every required field left empty', () => {
    expect(contentFrom(fields, initialValues(fields))).toEqual({
      ok: false,
      errors: { name: 'Required', tone: 'Required' },
    });
  });

  it('holds a number to its kind and its bounds', () => {
    const errors = (copies: string) => {
      const result = contentFrom(fields, { ...filled, copies });
      return result.ok ? undefined : result.errors.copies;
    };
    expect(errors('two')).toBe('A number');
    expect(errors('1.5')).toBe('A whole number');
    expect(errors('0')).toBe('1 or more');
    expect(errors('6')).toBe('5 or less');
    expect(errors(' 3 ')).toBeUndefined();
  });

  it('checks the text formats MCP allows', () => {
    const [email] = fieldsFrom({
      type: 'object',
      properties: { email: { type: 'string', format: 'email' } },
    })!;
    const [uri] = fieldsFrom({ type: 'object', properties: { uri: { type: 'string', format: 'uri' } } })!;
    const [date] = fieldsFrom({ type: 'object', properties: { d: { type: 'string', format: 'date' } } })!;
    expect(contentFrom([email], { email: 'nobody' }).ok).toBe(false);
    expect(contentFrom([email], { email: 'a@b.co' }).ok).toBe(true);
    expect(contentFrom([uri], { uri: 'example.com' }).ok).toBe(false);
    expect(contentFrom([uri], { uri: 'https://example.com' }).ok).toBe(true);
    expect(contentFrom([date], { d: '31/01/2026' }).ok).toBe(false);
    expect(contentFrom([date], { d: '2026-01-31' }).ok).toBe(true);
  });

  it('holds text to its length', () => {
    const [field] = fieldsFrom({
      type: 'object',
      properties: { code: { type: 'string', minLength: 2, maxLength: 3 } },
    })!;
    expect(contentFrom([field], { code: 'a' })).toEqual({
      ok: false,
      errors: { code: 'At least 2 characters' },
    });
    expect(contentFrom([field], { code: 'abcd' })).toEqual({
      ok: false,
      errors: { code: 'At most 3 characters' },
    });
  });

  it('sends only real options, and holds a multi-select to its counts', () => {
    const result = contentFrom(fields, { ...filled, tone: 'shouty' });
    expect(result.ok ? undefined : result.errors.tone).toBe('Pick one of the options');

    const [picks] = fieldsFrom({
      type: 'object',
      properties: {
        picks: { type: 'array', items: { type: 'string', enum: ['a', 'b', 'c'] }, maxItems: 1 },
      },
    })!;
    expect(contentFrom([picks], { picks: ['a', 'b'] })).toEqual({
      ok: false,
      errors: { picks: 'Pick at most 1' },
    });
    // Anything not on the list is dropped before counting, never sent.
    expect(contentFrom([picks], { picks: ['a', 'zzz'] })).toEqual({
      ok: true,
      content: { picks: ['a'] },
    });
  });
});
