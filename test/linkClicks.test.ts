import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import * as path from 'node:path';

/**
 * Every anchor the panel draws has to stop its own click, and
 * `preventDefault()` is NOT what does that.
 *
 * VS Code's webview preload (`handleInnerClick` in
 * `src/vs/workbench/contrib/webview/browser/pre/index.html`, microsoft/vscode) registers a plain bubbling click listener on
 * `contentWindow`. It walks `composedPath()`, and for ANY `<a>` carrying an
 * `href` it posts `did-click-link` to the host, which opens it. It checks
 * `isTrusted` and it checks there is a document; it never looks at
 * `defaultPrevented` - it calls `preventDefault()` itself, afterwards, which
 * is far too late for a listener that has already run.
 *
 * So a handler that only prevents the default opens the link TWICE: once
 * through our own `openLink` message, once through the editor. That shipped,
 * and was reported on 2026-08-27.
 *
 * The href is kept on purpose - it is the hover URL and it is what makes the
 * element a link to the accessibility tree - so the fix is per-handler and
 * has to be remembered at every new anchor. Nothing else here can catch it:
 * there are no component tests and the unit lane has no DOM. Hence a
 * source-level guard, in the shape of the border-token one: cheap, and with
 * no allowlist, because an anchor that lets the click through is a link that
 * opens twice by construction.
 */
const root = path.join(__dirname, '..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return sourceFiles(full);
    }
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

/**
 * The opening tag of every `<a>` in a file, brace-aware.
 *
 * A naive scan to the first `>` stops inside the handler, on the arrow of
 * `(event) => {`, and would then find no `href` at all - a guard that passes
 * because it read nothing is the failure mode worth avoiding here.
 */
function anchorTags(source: string): string[] {
  const tags: string[] = [];
  const opens = [...source.matchAll(/<a[\s>]/g)];
  for (const open of opens) {
    let depth = 0;
    for (let i = open.index!; i < source.length; i += 1) {
      const ch = source[i];
      if (ch === '{') {
        depth += 1;
      } else if (ch === '}') {
        depth -= 1;
      } else if (ch === '>' && depth === 0 && source[i - 1] !== '=') {
        tags.push(source.slice(open.index!, i + 1));
        break;
      }
    }
  }
  return tags;
}

/**
 * Comments are stripped before the check, and that is not tidiness.
 *
 * The first version of this guard looked for the bare word, and the handlers
 * it was written for carry a comment naming `stopPropagation` right above the
 * call. Deleting the call left the comment, the guard stayed green, and it
 * proved nothing - caught by removing the fix and watching it pass. So match
 * the CALL, on code with the prose taken out.
 */
function code(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}

const FILES = sourceFiles(path.join(root, 'webview-ui', 'src'));

describe('a link in the panel', () => {
  it('stops the click it handles, so the editor does not open it a second time', () => {
    const offenders: string[] = [];
    for (const file of FILES) {
      for (const tag of anchorTags(code(readFileSync(file, 'utf8')))) {
        if (!/\bhref=/.test(tag)) {
          continue;
        }
        if (!/\.stopPropagation\s*\(/.test(tag)) {
          offenders.push(path.relative(root, file).replace(/\\/g, '/'));
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  /**
   * A guard that matched nothing would pass, and pass forever. The three
   * anchors that exist today are named so that a scanner broken by a syntax
   * it did not expect fails here rather than going quietly green. Named as a
   * floor, not as the whole list - a fourth anchor is welcome, it just has to
   * stop its click like the others.
   */
  it('is actually reading the anchors, not passing on an empty scan', () => {
    const withHref = new Set(
      FILES.filter((file) =>
        anchorTags(code(readFileSync(file, 'utf8'))).some((tag) => /\bhref=/.test(tag))
      ).map((file) => path.relative(root, file).replace(/\\/g, '/'))
    );
    for (const known of [
      'webview-ui/src/components/Markdown.tsx',
      'webview-ui/src/components/MemoryRecall.tsx',
      'webview-ui/src/components/WebSources.tsx',
    ]) {
      expect(withHref.has(known), known).toBe(true);
    }
  });
});
