import { describe, it, expect } from 'vitest';
import { copiesHere, isCopyKey, type CopyKey } from '../webview-ui/src/selectionCopy';

const key = (overrides: Partial<CopyKey> = {}): CopyKey => ({
  ctrlKey: true,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  keyCode: 67,
  ...overrides,
});

describe('isCopyKey', () => {
  it('takes Ctrl+C and Cmd+C', () => {
    expect(isCopyKey(key())).toBe(true);
    expect(isCopyKey(key({ ctrlKey: false, metaKey: true }))).toBe(true);
  });

  it('leaves C alone, and Ctrl+C with Shift or Alt, to VS Code', () => {
    expect(isCopyKey(key({ ctrlKey: false }))).toBe(false);
    expect(isCopyKey(key({ shiftKey: true }))).toBe(false);
    expect(isCopyKey(key({ altKey: true }))).toBe(false);
  });

  it('reads the key the way VS Code does, so Ctrl+V and Ctrl+X are not it', () => {
    expect(isCopyKey(key({ keyCode: 86 }))).toBe(false);
    expect(isCopyKey(key({ keyCode: 88 }))).toBe(false);
  });
});

describe('copiesHere', () => {
  it('copies a selection while the document holds focus', () => {
    expect(copiesHere(key(), true, false)).toBe(true);
  });

  it('leaves a copy from the composer or a card to VS Code', () => {
    expect(copiesHere(key(), false, false)).toBe(false);
  });

  it('does nothing with nothing selected, so the key still reaches VS Code', () => {
    expect(copiesHere(key(), true, true)).toBe(false);
  });
});
