/**
 * Reading `main.css` from a test, in the two ways more than one test needs.
 *
 * Not a CSS parser, and it does not try to be: it relies on the stylesheet
 * being written the way this one is - no braces or commas inside strings, and
 * nested blocks only under `@media` and `@keyframes`. A test that needs more
 * than that has outgrown this file.
 */

/** A selector list split on its top-level commas - not the ones inside `:is(...)`. */
function splitSelectors(head: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let from = 0;
  for (let at = 0; at < head.length; at += 1) {
    const ch = head[at];
    if (ch === '(') {
      depth += 1;
    } else if (ch === ')') {
      depth -= 1;
    } else if (ch === ',' && depth === 0) {
      parts.push(head.slice(from, at));
      from = at + 1;
    }
  }
  parts.push(head.slice(from));
  return parts.map((part) => part.trim());
}

/**
 * Every plain rule, selectors split out. An at-rule's own head never matches,
 * because a head cannot contain a brace: a rule nested in `@media` or
 * `@keyframes` comes back with the head that follows the block's opening brace.
 *
 * Comments go first. They sit between selectors in a list (the reduced-motion
 * one has one), and a comment quoting a rule carries braces of its own.
 */
export function rulesOf(css: string): { selectors: string[]; body: string }[] {
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, '');
  return [...bare.matchAll(/([^{}]*)\{([^{}]*)\}/g)].map(([, head, body]) => ({
    selectors: splitSelectors(head),
    body,
  }));
}

/**
 * The reduced-motion blocks, braces matched, with where each one starts - and
 * the stylesheet with them taken out.
 *
 * Matched by counting braces rather than split at the marker: the blocks are
 * scattered beside the rules they answer, so splitting the file at the first
 * one puts most of the stylesheet on the wrong side.
 */
export function reducedMotion(css: string): { blocks: { at: number; inner: string }[]; normal: string } {
  const marker = '@media (prefers-reduced-motion: reduce)';
  const blocks: { at: number; inner: string }[] = [];
  let normal = '';
  let from = 0;
  for (let at = css.indexOf(marker); at !== -1; at = css.indexOf(marker, from)) {
    const open = css.indexOf('{', at);
    let depth = 0;
    let close = open;
    for (; close < css.length; close += 1) {
      if (css[close] === '{') {
        depth += 1;
      } else if (css[close] === '}' && --depth === 0) {
        break;
      }
    }
    normal += css.slice(from, at);
    blocks.push({ at, inner: css.slice(open + 1, close) });
    from = close + 1;
  }
  return { blocks, normal: normal + css.slice(from) };
}
