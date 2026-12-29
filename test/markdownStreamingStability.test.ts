import { describe, expect, it } from 'vitest';
import { Markdown } from '../webview-ui/src/components/Markdown';

/** The `<ReactMarkdown>` element under the view, however deep it is wrapped. */
function componentsOf(element: any): Record<string, unknown> {
  while (!element.props.components) {
    element = element.props.children;
  }
  return element.props.components;
}

/**
 * Root cause of the TODO.md bug ("Copy button on a code block does not work
 * while Claude is still writing, and the block flickers"): `Markdown.tsx`
 * passes `components={{ a, pre, code }}` to `<ReactMarkdown>` as an object
 * literal built fresh inside `MarkdownView`'s render body. react-markdown's
 * renderer (hast-util-to-jsx-runtime) uses each entry directly as the React
 * element `type` for that tag (see `findComponentFromName` + `state.create`
 * in node_modules/hast-util-to-jsx-runtime/lib/index.js). Streaming re-renders
 * `Markdown` on every tick with a longer `text` (session/streamBuffer.ts), so a
 * NEW `code`/`pre`/`a` function is minted every tick - React sees `type`
 * change at that position and unmounts+remounts the whole subtree, tearing
 * out <CodeBlock> (and its Copy button) even though nothing about the code
 * fence's own position in the document changed.
 *
 * `React.memo(fn)` returns an object whose own `type` is the wrapped
 * function, so this reaches the real render body with no test-only export.
 */
describe('Markdown streaming re-render', () => {
  it('keeps the ReactMarkdown `components` map referentially stable across renders', () => {
    const MarkdownView = (Markdown as unknown as { type: (props: { text: string }) => any }).type;

    const first = MarkdownView({ text: 'Here is the code:\n\n```js\nconsole.log(1)' });
    const second = MarkdownView({ text: 'Here is the code:\n\n```js\nconsole.log(1)\n```\n' });

    // One map for every render, so every renderer in it - `code`, `pre`, `a`,
    // `blockquote` and whatever comes next - keeps its identity.
    expect(componentsOf(second)).toBe(componentsOf(first));
  });
});
