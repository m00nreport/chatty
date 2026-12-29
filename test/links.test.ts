import { describe, it, expect } from 'vitest';
import { externalUrl } from '../src/links';

/**
 * Every link in the transcript was written by a model, so what reaches
 * `vscode.env.openExternal` is untrusted text.
 *
 * That call hands the string to the operating system, which is why the filter
 * is a whitelist and not a blacklist: `openExternal` will launch a `vscode:`
 * URI back into this editor, a `file:` URI into whatever owns the extension,
 * and on Windows a scheme handler registered by any installed program. A page
 * on the web is the whole of what a source chip or a prose link is for, so
 * http and https are the whole of what is allowed through.
 */
describe('externalUrl', () => {
  it('passes the two schemes a page can be on', () => {
    expect(externalUrl('https://example.com/a?b=c#d')).toBe('https://example.com/a?b=c#d');
    expect(externalUrl('http://example.com')).toBe('http://example.com/');
  });

  it('reads the scheme the way a browser does, not by spelling', () => {
    expect(externalUrl('HTTPS://Example.COM/Path')).toBe('https://example.com/Path');
  });

  it('takes the surrounding whitespace off before deciding', () => {
    expect(externalUrl('  https://example.com/  ')).toBe('https://example.com/');
  });

  it('refuses every scheme that is not a page', () => {
    for (const url of [
      'javascript:alert(1)',
      'file:///c:/windows/system32/calc.exe',
      'vscode://ms-vscode.remote/attach',
      'command:workbench.action.terminal.new',
      'data:text/html,<script>alert(1)</script>',
      'mailto:someone@example.com',
      'ftp://example.com/x',
    ]) {
      expect(externalUrl(url), url).toBeUndefined();
    }
  });

  it('refuses what is not a URL at all', () => {
    expect(externalUrl('')).toBeUndefined();
    expect(externalUrl('   ')).toBeUndefined();
    expect(externalUrl('example.com')).toBeUndefined();
    expect(externalUrl('./docs/README.md')).toBeUndefined();
    expect(externalUrl('not a url')).toBeUndefined();
  });

  it('is not fooled by a scheme hidden behind whitespace inside the string', () => {
    // `new URL` drops control characters inside the scheme, so it reads this
    // as `javascript:` - which a `startsWith('http')` check reads as neither
    // and would let through as a bare string.
    expect(externalUrl('java\nscript:alert(1)')).toBeUndefined();
  });

  it('opens the parsed form, not the string it was handed', () => {
    // The same tolerance the other way round: this one really is http, and
    // what opens is the normalised URL rather than the original with a tab
    // inside it.
    expect(externalUrl('http\t://example.com')).toBe('http://example.com/');
  });
});
