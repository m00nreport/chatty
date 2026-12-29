/**
 * The two ways a hint goes quietly missing, swept rather than listed.
 *
 * Both were found by hand while replacing the panel's 56 native `title=`
 * attributes, and neither shows up at review: a hint that never appears looks
 * exactly like a hint nobody hovered. `survivesReload.ts` is the model here -
 * sweeping the source beats keeping a list, because the list is what goes
 * stale.
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(__dirname, '..', 'webview-ui', 'src');

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      return sources(path);
    }
    return path.endsWith('.tsx') ? [path] : [];
  });
}

/**
 * Every JSX opening tag in a file, as its raw text.
 *
 * Hand-rolled rather than regexed because an attribute value can hold both
 * braces and a `>` (`onClick={() => …}` is in half these tags), so `<[^>]*>`
 * closes on the arrow and reports a tag that stops mid-attribute. Depth and
 * quote tracking is the whole of it.
 */
function tags(source: string): { name: string; text: string }[] {
  const found: { name: string; text: string }[] = [];
  for (let i = 0; i < source.length; i += 1) {
    if (source[i] !== '<' || !/[A-Za-z]/.test(source[i + 1] ?? '')) {
      continue;
    }
    let depth = 0;
    let quote = '';
    for (let j = i + 1; j < source.length; j += 1) {
      const char = source[j];
      if (quote) {
        if (char === quote) {
          quote = '';
        }
        continue;
      }
      if (char === '"' || char === "'" || char === '`') {
        quote = char;
      } else if (char === '{') {
        depth += 1;
      } else if (char === '}') {
        depth -= 1;
      } else if (char === '>' && depth === 0) {
        const text = source.slice(i, j + 1);
        found.push({ name: /^<([A-Za-z][\w.]*)/.exec(text)?.[1] ?? '', text });
        i = j;
        break;
      }
    }
  }
  return found;
}

/**
 * The source with its comments taken out.
 *
 * The same pair `keys.test.ts` uses, and needed here for the same reason: this
 * repo's comments quote the shape they are explaining, so a sweep that reads
 * them counts its own documentation as a call site. It did - `Tooltip.tsx`
 * shows the `<span className="tooltip-anchor">` it is describing, and the
 * wrapper count came back 5.
 *
 * The `[^:]` on the line-comment half keeps `https://` intact.
 */
const uncommented = (text: string) =>
  text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');

const files = sources(ROOT).map((path) => ({
  path,
  text: uncommented(readFileSync(path, 'utf8')),
}));

/**
 * A tag that becomes a real DOM element, by JSX's own rule: lowercase is an
 * element, capitalised is a component.
 *
 * The distinction is load-bearing rather than pedantic. `<Pick title="...">`
 * passes a string to a component that decides for itself what to do with it -
 * and what `Pick` does is put a `data-tooltip` on the button it renders, which
 * is correct. Sweeping without this check reports that as a violation, and
 * "fixing" it renames a prop and breaks the build. It did, once, which is why
 * the rule is written down here.
 */
const isElement = (name: string) => /^[a-z]/.test(name);

describe('nothing in the panel draws a hint with a native title', () => {
  /**
   * `title=` is gone on purpose and must stay gone: it paints nothing on
   * macOS, and it cannot wrap or take a width. The full reasoning is at the
   * top of `components/Tooltip.tsx`.
   *
   * The pattern deliberately wants an attribute - whitespace, then `title=`,
   * then a value - so the several mentions inside that file's own prose, which
   * sit in backticks, are not matched. Writing the check any looser makes the
   * document explaining the rule fail the rule.
   */
  it('has no title= attribute left on any DOM element', () => {
    const offenders = files.flatMap(({ path, text }) =>
      tags(text)
        .filter((tag) => isElement(tag.name) && /\stitle=[{"']/.test(tag.text))
        .map((tag) => `${path}: ${tag.text.replace(/\s+/g, ' ').slice(0, 90)}`)
    );
    expect(offenders).toEqual([]);
  });
});

describe('a hint on a disabled control is on a wrapper', () => {
  /**
   * Chromium dispatches no pointer events for a disabled form control, so a
   * `data-tooltip` on the disabled element itself is never found by the
   * delegated listener - the hint simply never appears.
   *
   * That is at its worst where the hint explains the disabling, which is
   * exactly what `Questions.tsx`'s Continue button says: "Every question needs
   * an answer". The four sites that need it wrap the control in a
   * `<span className="tooltip-anchor">`; this fails on a fifth that does not.
   */
  it('puts no data-tooltip on an element that can be disabled', () => {
    const offenders = files.flatMap(({ path, text }) =>
      tags(text)
        .filter((tag) => tag.text.includes('data-tooltip') && /\sdisabled[={]/.test(tag.text))
        .map((tag) => `${path}: ${tag.text.replace(/\s+/g, ' ').slice(0, 90)}`)
    );
    expect(offenders).toEqual([]);
  });

  it('still has the four wrappers, so the rule is being met rather than unused', () => {
    // A count, not a list of paths: the point is that the shape is in use. If
    // a wrapper legitimately goes away, change the number and say why.
    //
    // Counted over TAGS rather than over the file text, and that is not
    // tidiness - the first version matched the raw source and reported five,
    // because Tooltip.tsx's own doc comment shows the wrapper it is
    // explaining. A guard that counts its own documentation is the exact
    // mistake this repo keeps making in comments beside features.
    const wrappers = files.flatMap(({ text }) =>
      tags(text).filter((tag) => tag.text.includes('className="tooltip-anchor"'))
    );
    expect(wrappers).toHaveLength(4);
  });
});

describe('every hint is reachable', () => {
  /**
   * A `data-tooltip` on an element with `pointer-events: none` would be as
   * invisible as one on a disabled button, and the panel has that rule in
   * exactly one place - the tooltip itself, which must not carry one.
   */
  it('draws the tooltip with no hint of its own', () => {
    const tooltip = files.find(({ path }) => path.endsWith('Tooltip.tsx'));
    expect(tooltip).toBeDefined();
    const drawn = tags(tooltip!.text).filter((tag) => tag.text.includes('className={`tooltip'));
    expect(drawn).toHaveLength(1);
    expect(drawn[0].text).not.toContain('data-tooltip=');
  });
});
