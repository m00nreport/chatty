/**
 * Wraps each piece of a streamed reply that is still fading in a `fade-span`,
 * which `Markdown.tsx` draws as `FadeSpan`. Why a fade, and why a time rather
 * than an opacity: `session/fade.ts`.
 *
 * It has to happen in the tree. The pacer knows which characters are new, but
 * on screen they are one more slice of a text node inside a paragraph - there
 * is no element to animate. So the reveals are carried down as SOURCE offsets
 * and the text nodes are cut at them. hast text nodes keep the offsets they
 * had in the Markdown (`node.position`), which is what makes the cut exact:
 * `**bold**` is eight characters of source and four of text, and a count from
 * the end would drift by every marker it passed.
 */
import type { Element, ElementContent, Parents, Root, Text } from 'hast';
import type { Fade } from './session/fade';

/**
 * Inline code and fenced blocks are left whole: `Markdown.tsx`'s `code`
 * renderer reads its children back as a string (`codeText`) for the
 * highlighter, and a span spliced into it is not a string.
 */
const OPAQUE = new Set(['code', 'pre']);

/** The tag `Markdown.tsx` maps to `FadeSpan`. Not a real element, so no stylesheet or parser can mean anything else by it. */
export const FADE_TAG = 'fade-span';

/** The piece `at` falls in, or undefined before the first one. `fade` is ascending. */
function pieceAt(fade: readonly Fade[], at: number): Fade | undefined {
  let found: Fade | undefined;
  for (const piece of fade) {
    if (piece.from > at) {
      break;
    }
    found = piece;
  }
  return found;
}

/** One text node, cut where pieces begin inside it. Untouched, and unallocated, when nothing in it fades. */
function cut(node: Text, fade: readonly Fade[]): ElementContent[] {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  if (start === undefined || end === undefined || end <= fade[0]!.from) {
    return [node];
  }
  // An escape or an entity makes the source longer than the text it produced
  // (`\*` is two characters and one), and an offset inside this node no
  // longer indexes its value. Rare, and a wrong cut would fade old words
  // again: drawn as it is.
  if (end - start !== node.value.length) {
    return [node];
  }
  const bounds = [start, ...fade.map((piece) => piece.from).filter((at) => at > start && at < end), end];
  const pieces: ElementContent[] = [];
  for (let index = 0; index + 1 < bounds.length; index += 1) {
    const from = bounds[index]!;
    const value = node.value.slice(from - start, bounds[index + 1]! - start);
    const piece = pieceAt(fade, from);
    // White space between elements stays a bare text node: a span among a
    // table's rows or a list's items is not allowed there, and a gap has
    // nothing to fade.
    if (!piece || value.trim() === '') {
      pieces.push({ type: 'text', value });
      continue;
    }
    const span: Element = {
      type: 'element',
      tagName: FADE_TAG,
      properties: { dataSince: piece.since },
      children: [{ type: 'text', value }],
    };
    pieces.push(span);
  }
  return pieces;
}

/**
 * The rehype plugin, passed as `[rehypeFade, { fade }]` - how unified gives a
 * plugin its options. react-markdown builds the processor on every render,
 * so this is called with the fade of that render.
 */
export function rehypeFade({ fade }: { fade: readonly Fade[] }) {
  return (tree: Root) => {
    if (fade.length === 0) {
      return;
    }
    const walk = (parent: Parents) => {
      if (parent.type === 'element' && OPAQUE.has(parent.tagName)) {
        return;
      }
      let index = 0;
      while (index < parent.children.length) {
        const child = parent.children[index]!;
        if (child.type === 'text') {
          const pieces = cut(child, fade);
          parent.children.splice(index, 1, ...pieces);
          index += pieces.length;
          continue;
        }
        if (child.type === 'element') {
          walk(child);
        }
        index += 1;
      }
    };
    walk(tree);
  };
}
