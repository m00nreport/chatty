/**
 * The other half of `looksLikePath`: a model names a path in running prose
 * constantly without wrapping it in backticks, and `Markdown.tsx`'s `code`
 * renderer only ever sees what the model DID backtick. React-markdown gives
 * no `components` hook for a bare text node the way it does for `a` and
 * `code`, so turning a plain-prose path into something clickable has to
 * happen earlier, in the mdast tree, before react-markdown ever renders it.
 *
 * `mdast-util-find-and-replace` already solves the mechanics of that -
 * finding every match inside a `text` node, splicing in replacement nodes
 * without re-visiting them, skipping nodes under an ignored ancestor - so
 * this only supplies the two pieces specific to a path: which runs of prose
 * to try (`\S+`, a whitespace-delimited token) and what to try them against
 * (`splitPathToken` + `looksLikePath`, the exact functions the backticked
 * case already trusts, so a bare mention and a backticked one can never
 * disagree about what counts as a path).
 */
import { findAndReplace } from 'mdast-util-find-and-replace';
import type { RegExpMatchObject } from 'mdast-util-find-and-replace';
import type { InlineCode, Nodes, PhrasingContent } from 'mdast';
import { looksLikePath, splitPathToken } from '../../src/filePaths';

/**
 * The class `Markdown.tsx`'s `code` renderer reads to tell a guess pulled out
 * of bare prose apart from a span the model actually backticked. The two need
 * different treatment before the host confirms the guess: a backticked span
 * was already going to render in code font, so showing it as inert `<code>`
 * costs nothing; a bare-prose guess was plain text a moment ago; rendering it
 * in code font before anything confirms it is a real path would be a claim
 * about the model's own formatting that was never made.
 */
export const BARE_PATH_CLASS = 'md-guess';

/**
 * One whitespace-delimited run of prose, turned into the nodes it should
 * become - itself unchanged if it is not a path, or the wrapping punctuation
 * `splitPathToken` peeled off around a synthetic `inlineCode` if it is.
 *
 * `false` (not `undefined`) for "not a match", matching what
 * `mdast-util-find-and-replace`'s `ReplaceFunction` reads as "leave this
 * exactly as found" - `undefined` or `''` there mean delete the match
 * instead, which would swallow every word that is not a path.
 */
export function tokenToNodes(token: string): PhrasingContent[] | false {
  const { lead, core, trail } = splitPathToken(token);
  if (core === '') {
    return false;
  }
  const hit = looksLikePath(core);
  if (!hit) {
    return false;
  }
  const nodes: PhrasingContent[] = [];
  if (lead) {
    nodes.push({ type: 'text', value: lead });
  }
  const guess: InlineCode = {
    type: 'inlineCode',
    value: core,
    // hast's `className` is an array - joined into one space-separated
    // string by the time it reaches a real DOM/React attribute, the same way
    // a fenced block's `language-xxx` class already arrives in Markdown.tsx.
    data: { hProperties: { className: [BARE_PATH_CLASS] } },
  };
  nodes.push(guess);
  if (trail) {
    nodes.push({ type: 'text', value: trail });
  }
  return nodes;
}

/** Every run of non-whitespace prose, tried as a path. */
const TOKEN = /\S+/g;

/**
 * `mdast-util-find-and-replace` retries a match that returns `false` one
 * character further in, rather than skipping the whole token - fine for a
 * genuine non-match, wrong for a rejected one: a word `looksLikePath` turns
 * down for being a slash idiom (`read/write`) has a truncated tail
 * (`ead/write`) the idiom list does not recognise, and THAT reads as an
 * ordinary two-segment path. Caught by `test/remarkBarePaths.test.ts`'s
 * "ordinary prose about read/write access" case, which matched `ead/write`
 * before this guard existed.
 *
 * Fixed by only ever trying a match that starts where a real
 * whitespace-delimited token starts - nothing, or whitespace, immediately
 * before it. A retry mid-token fails this for free, without reaching
 * `looksLikePath` at all, and keeps shrinking until it reaches either the
 * next real token or the end of the string.
 */
function replaceToken(value: string, match: RegExpMatchObject): PhrasingContent[] | false {
  const before = match.input[match.index - 1];
  const atTokenStart = match.index === 0 || (before !== undefined && /\s/.test(before));
  return atTokenStart ? tokenToNodes(value) : false;
}

/**
 * A remark plugin: turns a path bare in prose into the same clickable guess
 * a backticked one already is, once the host confirms it exists.
 *
 * Text inside a link is left alone - nesting a second interactive element
 * inside an `<a>` is invalid HTML, and a link's own label is not the kind of
 * prose this is for anyway. `inlineCode`/`code` need no such guard: neither
 * holds `text` children, so `find-and-replace`'s walk never reaches into one.
 */
export function remarkBarePaths() {
  return (tree: Nodes) => {
    findAndReplace(tree, [[TOKEN, replaceToken]], { ignore: ['link', 'linkReference'] });
  };
}
