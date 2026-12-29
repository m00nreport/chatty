import { describe, it, expect } from 'vitest';
import { toolInputText, toolSummary } from '../webview-ui/src/session/reducer/toolDisplay';

describe('toolSummary', () => {
  it('draws a path without bidi controls and leaves the opened input as written', () => {
    const input = { file_path: 'src/evil\u202Egpj.ts' };
    expect(toolSummary('Read', input)).toBe('src/evilgpj.ts');
    expect(toolInputText('Read', input)).toBe('src/evil\u202Egpj.ts');
  });

  it('draws a command as written', () => {
    expect(toolSummary('Bash', { command: 'echo \u202Eab' })).toBe('echo \u202Eab');
  });
});
