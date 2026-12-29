import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';

/**
 * The pills over the message box end in an ellipsis rather than stretching
 * the row. Reported 2026-11-28 with a screenshot: a long reply quote had no
 * cap, and a flex item will not shrink below its one-line content by itself,
 * so the quote pushed the row 1,934px past the panel and it scrolled sideways.
 */
const CSS = readFileSync(path.join(__dirname, '..', 'webview-ui', 'src', 'main.css'), 'utf8');

function rule(selector: string): string {
  const at = CSS.indexOf(`\n${selector} {`);
  expect(at, `${selector} is gone`).toBeGreaterThan(-1);
  return CSS.slice(at, CSS.indexOf('\n}', at));
}

describe('the permission picker', () => {
  it('still says, on hover, that a saved rule skips the question', () => {
    // Flagged by a security review when the line was shortened: "commands ask
    // first" is a promise the panel cannot keep for a command a saved allow
    // rule already covers, so the exception stays on screen.
    const labels = readFileSync(
      path.join(__dirname, '..', 'webview-ui', 'src', 'components', 'Composer', 'labels.ts'),
      'utf8'
    );
    const at = labels.indexOf('  acceptEdits: {');
    const entry = labels.slice(at, labels.indexOf('\n  },', at));
    expect(entry).toContain('web access');
    expect(entry).toMatch(/title: '[^']*saved rule/);
  });

  it('says the same on Read only, which a saved rule overrides too', () => {
    const labels = readFileSync(
      path.join(__dirname, '..', 'webview-ui', 'src', 'components', 'Composer', 'labels.ts'),
      'utf8'
    );
    const at = labels.indexOf('  dontAsk: {');
    const entry = labels.slice(at, labels.indexOf('\n  },', at));
    expect(entry).toMatch(/title: '[^']*saved rule/);
  });
});

describe('the pills over the message box', () => {
  it('may shrink below their content, so a long name ends in an ellipsis', () => {
    expect(rule('.chip')).toContain('min-width: 0;');
    expect(rule('.chip-name')).toContain('text-overflow: ellipsis;');
  });

  it('never grow wider than the row, and the quote has a cap of its own', () => {
    expect(rule('.chip')).toMatch(/max-width: min\(100%, \d+px\);/);
    const quote = rule('.chip-quote');
    expect(quote).toMatch(/max-width: min\(100%, \d+px\);/);
    expect(quote).not.toContain('max-width: none');
  });
});
