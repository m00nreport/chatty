import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { opensAtOnce } from '../webview-ui/src/tooltipTiming';

describe('when a hint opens', () => {
  it('opens at once for keyboard focus, warm or not', () => {
    expect(opensAtOnce({ focus: true, warm: false, cold: true })).toBe(true);
  });

  it('opens at once just after another hint closed, in the composer row', () => {
    expect(opensAtOnce({ focus: false, warm: true, cold: false })).toBe(true);
  });

  it('waits on every row of a menu, warm or not', () => {
    // Reported 2026-11-28: after one setting's hint, every row the pointer
    // crossed showed its own at once - the rows touch, so the panel never
    // cooled down between them.
    expect(opensAtOnce({ focus: false, warm: true, cold: true })).toBe(false);
  });

  it('the Settings menu is one of those', () => {
    const pick = readFileSync(
      path.join(__dirname, '..', 'webview-ui', 'src', 'components', 'Pick', 'index.tsx'),
      'utf8'
    );
    expect(pick).toContain('data-tooltip-cold=""');
  });
});
