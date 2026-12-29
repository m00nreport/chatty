import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { modeFromBeforeAuto } from '../src/sessionState';

/**
 * Auto became the default on 2026-12-29, and an update must not widen what
 * Claude may do without asking for somebody who had the panel before. Found by
 * the security review of 581ddd7: one who never touched the menus has no last
 * choice stored, so the new default would have been theirs too.
 */
describe('a person who had the panel before Auto was the default', () => {
  const asking = { permissionMode: 'acceptEdits' };

  it('is kept on "Ask for commands" when they never changed anything', () => {
    expect(modeFromBeforeAuto(undefined, { one: { model: 'opus', permissionMode: 'acceptEdits' } })).toEqual(asking);
    // Written by a version that did not store the mode yet.
    expect(modeFromBeforeAuto(undefined, { one: { model: 'opus' } })).toEqual(asking);
    expect(modeFromBeforeAuto(undefined, { old: { permissionMode: 'acceptEdits' }, more: { permissionMode: 'auto' } })).toEqual(asking);
  });

  it('keeps the rest of a choice stored without a mode', () => {
    expect(modeFromBeforeAuto({ model: 'opus', terminals: false }, undefined)).toEqual({ model: 'opus', terminals: false, ...asking });
  });

  it('keeps the mode they chose, whichever it is', () => {
    for (const permissionMode of ['acceptEdits', 'dontAsk', 'auto', 'bypassPermissions']) {
      expect(modeFromBeforeAuto({ permissionMode }, { one: asking })).toBeUndefined();
    }
  });
});

describe('a new install', () => {
  it('starts in Auto, and still does after its first sessions', () => {
    expect(modeFromBeforeAuto(undefined, undefined)).toBeUndefined();
    expect(modeFromBeforeAuto(undefined, {})).toBeUndefined();
    expect(modeFromBeforeAuto(undefined, { one: { permissionMode: 'auto' }, two: { permissionMode: 'auto' } })).toBeUndefined();
    expect(modeFromBeforeAuto(undefined, 'not what was stored')).toBeUndefined();
  });
});

it('is decided at activation, before a panel can read its settings', () => {
  const source = readFileSync(path.join(__dirname, '..', 'src', 'extension.ts'), 'utf8');
  const activate = source.slice(source.indexOf('export function activate'));
  expect(activate.indexOf('modeFromBeforeAuto(')).toBeGreaterThan(0);
  expect(activate.indexOf('modeFromBeforeAuto(')).toBeLessThan(activate.indexOf('registerWebviewPanelSerializer'));
});
