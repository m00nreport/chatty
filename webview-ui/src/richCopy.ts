/**
 * A reply as a document editor wants it pasted: the Markdown the panel draws,
 * turned into plain HTML with no stylesheet behind it.
 *
 * Copying the rendered DOM instead would carry the panel's theme along - the
 * browser inlines computed colours into a copied selection, so a dark theme
 * pastes into Google Docs as pale text on white. So the HTML is built from the
 * source, with the same parser `Markdown.tsx` uses (micromark + GFM), and
 * carries only the few inline styles a destination needs to draw it at all: a
 * table's borders and alignment, and a monospace face for code.
 *
 * It agrees with the panel on the two things the panel decides for itself. A
 * link survives only where `externalUrl` would open it; anything else is its
 * text, as it is on screen. Raw HTML in the source is literal text, as
 * react-markdown shows it - never markup, which also means nothing a model
 * wrote can put a script or a handler on the clipboard. It parts from the
 * panel on one thing, on purpose: a single line break stays a break, so the
 * HTML and the plain text of one copy keep the same lines.
 *
 * It also decides which text is copied at all: a reply that is one quote goes
 * without it (`unquoted`), and a quote copied on its own goes as its contents
 * (`quoteSource`).
 *
 * Pure functions of the text, so the unit suite covers them. Writing to the
 * clipboard is `CopyReply.tsx`'s job.
 */
import type { Element, Nodes, Properties } from 'hast';
import { findAndReplace } from 'mdast-util-find-and-replace';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { toHast } from 'mdast-util-to-hast';
import { gfm } from 'micromark-extension-gfm';
import type { Position } from 'unist';
import { externalUrl } from '../../src/links';
import { escapeHtml } from './highlight';

const VOID = new Set(['br', 'hr', 'input']);

/** A neutral grey reads as a rule on a white page and on a dark one. */
const CELL = 'border:1px solid #bfbfbf;padding:4px 8px;vertical-align:top';
const MONO = 'font-family:Consolas,Menlo,monospace';

function styleOf(tag: string, properties: Properties): string | undefined {
  switch (tag) {
    case 'table':
      return 'border-collapse:collapse';
    case 'th':
    case 'td':
      return typeof properties.align === 'string'
        ? `${CELL};text-align:${properties.align}`
        : CELL;
    case 'pre':
    case 'code':
      return MONO;
    default:
      return undefined;
  }
}

/**
 * Where a link may point, by the panel's own rule; undefined makes it text.
 * This HTML is never put in the panel's DOM, so the click `linkClicks.test.ts`
 * guards against cannot happen to it.
 */
function linkOf(element: Element): string | undefined {
  return externalUrl(String(element.properties.href ?? ''));
}

/**
 * Only what changes how the paste reads. Every `class` is dropped - it names
 * a rule in a stylesheet the destination does not have - and so is every id,
 * which only a footnote's back-link would use.
 */
function attributesOf(element: Element): string {
  const { tagName, properties } = element;
  const out: string[] = [];
  const href = tagName === 'a' ? linkOf(element) : undefined;
  if (href) {
    out.push(`href="${escapeHtml(href)}"`);
  }
  if (tagName === 'ol' && typeof properties.start === 'number') {
    out.push(`start="${properties.start}"`);
  }
  if (tagName === 'input') {
    out.push('type="checkbox"', 'disabled');
    if (properties.checked) {
      out.push('checked');
    }
  }
  const style = styleOf(tagName, properties);
  if (style) {
    out.push(`style="${style}"`);
  }
  return out.map((attribute) => ` ${attribute}`).join('');
}

function serialize(node: Nodes): string {
  if (node.type === 'root') {
    return node.children.map(serialize).join('');
  }
  if (node.type === 'text') {
    return escapeHtml(node.value);
  }
  if (node.type !== 'element') {
    return '';
  }
  const inner = node.children.map(serialize).join('');
  if (node.tagName === 'a' && !linkOf(node)) {
    return inner;
  }
  if (node.tagName === 'img') {
    // The panel's CSP loads no remote image, so there is none on screen to
    // copy either - the words the model gave it are what the reader saw.
    return escapeHtml(String(node.properties.alt ?? ''));
  }
  const open = `<${node.tagName}${attributesOf(node)}>`;
  return VOID.has(node.tagName) ? open : `${open}${inner}</${node.tagName}>`;
}

function parse(markdown: string) {
  return fromMarkdown(markdown, {
    extensions: [gfm()],
    mdastExtensions: [gfmFromMarkdown()],
  });
}

/**
 * A reply that is nothing but a quote, without the quote. A model sets a draft
 * it wrote for somebody apart that way, and the draft is what gets copied - so
 * the quote is taken off before either flavour is built.
 *
 * Both chats it was reported from lose something to it. Slack's quote holds
 * lines, not lists, so every number and bullet inside it was dropped. Telegram
 * on the Mac keeps formatting only from RTF, which a webview cannot write
 * (`ClipboardItem.supports('text/rtf')` is false), so it takes the plain text
 * and leaves each `>` in the message; it does turn `**bold**` bold on send.
 *
 * One level only: a quote inside the quote stays a quote. A lazy continuation
 * line has no `>` to take off and keeps its text.
 */
export function unquoted(markdown: string): string {
  if (parse(markdown).children.some((block) => block.type !== 'blockquote')) {
    return markdown;
  }
  return withoutQuoteMarks(markdown);
}

function withoutQuoteMarks(markdown: string): string {
  return markdown.replace(/^ {0,3}> ?/gm, '');
}

/**
 * One quote of a reply, cut out of its source by the position the parser gave
 * it and taken out of the quote - what the quote's own Copy puts on the
 * clipboard. A model sets a draft apart this way with a line of its own above
 * and below it, so the reply's Copy carries those lines and every `>`, and
 * this one carries the draft.
 *
 * A quote inside a list item has the item's indent on each line after its
 * first, ahead of the `>`; that comes off before the marks do.
 */
export function quoteSource(source: string, position: Position): string {
  const indent = new RegExp(`^[ \\t]{0,${position.start.column - 1}}`, 'gm');
  return withoutQuoteMarks(
    source.slice(position.start.offset, position.end.offset).replace(indent, ''),
  );
}

export function clipboardHtml(markdown: string): string {
  const tree = parse(markdown);
  // A single line break inside a paragraph, kept as one. Markdown joins the
  // two lines, and so does the panel, but a model writes one on purpose: a
  // sign-off over a name, an address. The plain text beside this keeps both.
  // Only `text` is visited, so code keeps its own lines.
  findAndReplace(tree, [/\r?\n|\r/g, () => ({ type: 'break' })]);
  const hast = toHast(tree, {
    handlers: { html: (_state, node) => ({ type: 'text', value: node.value }) },
  });
  return serialize(hast);
}
