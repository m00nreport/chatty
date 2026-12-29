import { createContext, memo, useContext, useEffect, type ComponentProps, type ReactNode } from 'react';
import ReactMarkdown, { type ExtraProps } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { codeText } from '../highlight';
import { KEY } from '../keys';
import { externalUrl } from '../../../src/links';
import { looksLikePath } from '../../../src/filePaths';
import { BARE_PATH_CLASS, remarkBarePaths } from '../remarkBarePaths';
import { getVsCodeApi } from '../vscodeApi';
import { CodeBlock } from './CodeBlock';
import { DiagramBlock } from './DiagramBlock';
import { quoteSource } from '../richCopy';
import { CopyButton } from './CopyReply';
import { FadeSpan } from './FadeSpan';
import { FADE_TAG, rehypeFade } from '../rehypeFade';
import { NO_FADE, sameFade, type Fade } from '../session/fade';

/**
 * What the transcript needs to draw a guessed path as clickable: which ones
 * the host has confirmed exist, and how to ask about a new one. Asking is the
 * caller's (`App.tsx`'s) job to dedupe - a span re-rendering while streaming
 * must not re-ask for the same guess on every token.
 */
export type PathActions = {
  /** Paths the host has confirmed are real files. */
  verified: ReadonlySet<string>;
  check: (path: string) => void;
};

export const PathContext = createContext<PathActions>({
  verified: new Set<string>(),
  check: () => {},
});

type CodeProps = ComponentProps<'code'> & ExtraProps;

/**
 * The text being drawn, for a quote to cut its own source out of, where its
 * quotes are to be copyable at all - and nothing inside a quote, so a quote
 * within a quote carries no second Copy.
 */
const QuoteSource = createContext<string | undefined>(undefined);

/**
 * A quote with a Copy of its own, the way a fence has one: a model sets a
 * draft for somebody else apart in a quote, between lines meant for the
 * reader, and the draft is what gets pasted.
 */
function Blockquote({ children, node }: ComponentProps<'blockquote'> & ExtraProps) {
  const source = useContext(QuoteSource);
  const position = node?.position;
  return (
    <blockquote>
      <QuoteSource.Provider value={undefined}>{children}</QuoteSource.Provider>
      {source !== undefined && position && (
        <CopyButton
          what="quote"
          className="quote-copy"
          markdown={() => quoteSource(source, position)}
        />
      )}
    </blockquote>
  );
}

/**
 * One inline code span `looksLikePath` guessed at. Its own component because
 * confirming the guess needs an effect, and a `useEffect` called on some of
 * `code`'s return paths and not others - which a plain `if` inside `code`
 * itself would do - is the one thing a hook may never be.
 */
function PathCode({
  hit,
  props,
  plain = false,
}: {
  hit: { path: string; line?: number };
  /** The span's own props, `node` already taken out by `code` below. */
  props: ComponentProps<'code'>;
  /**
   * A guess pulled out of bare prose, not something the model backticked -
   * so unlike the ordinary case, there is nothing to fall back to while
   * unconfirmed: it stays exactly the plain text it already was, rather than
   * gaining code-font styling for a formatting choice the model never made.
   */
  plain?: boolean;
}) {
  const { verified, check } = useContext(PathContext);
  useEffect(() => {
    check(hit.path);
  }, [hit.path, check]);
  const { className, children, ...rest } = props;
  if (!verified.has(hit.path)) {
    if (plain) {
      return <>{children}</>;
    }
    return (
      <code className={className} {...rest}>
        {children}
      </code>
    );
  }
  const open = () =>
    getVsCodeApi().postMessage({ type: 'openPath', path: hit.path, line: hit.line });
  return (
    <code
      className={`${className ?? ''} md-path`.trim()}
      data-tooltip={hit.line ? `${hit.path}:${hit.line}` : hit.path}
      // Not a native button, so both halves of "clickable" have to be built
      // by hand: a role and a tab stop for reading with a keyboard, and
      // Enter/Space beside the click so reaching it that way can still act
      // on it.
      role="button"
      tabIndex={0}
      onClick={open}
      onKeyDown={(event) => {
        if (event.key === KEY.enter || event.key === KEY.space) {
          event.preventDefault();
          open();
        }
      }}
      {...rest}
    >
      {children}
    </code>
  );
}

/**
 * Assistant prose is Markdown, so rendering it verbatim turned every list,
 * heading and code fence into literal asterisks and backticks.
 *
 * A link opens through the host. The webview's CSP allows no navigation at
 * all, so the anchor's own click is cancelled and the URL is posted out to
 * `vscode.env.openExternal` instead. Anything `externalUrl` will not open -
 * a `mailto:`, a bare word, a scheme that would launch a program - stays the
 * plain text it has always been, because a link that silently does nothing is
 * worse than no link.
 *
 * Fenced code is drawn by `CodeBlock`, which brings its own `<pre>` - so `pre`
 * here renders its children bare rather than wrapping them a second time. The
 * split between a fence and an inline span is made on the fence's own two
 * marks: a language class, or a newline inside the text. react-markdown 10
 * dropped the `inline` prop that used to answer this.
 *
 * An inline span whose whole content LOOKS like a path only draws as
 * clickable once the host confirms it is one - `PathCode` asks through
 * `PathContext` and stays a plain `<code>` until an answer says yes. A guess
 * that never resolves stays plain forever, which is the point: styling a path
 * that opens nothing on click is worse than leaving it as text. Not scoped to
 * code spans any more: `remarkBarePaths` runs the same guess over running
 * prose too, ahead of react-markdown ever seeing it, and marks a hit with
 * `BARE_PATH_CLASS` so this `code` renderer below can tell it apart from
 * something the model actually backticked - `PathCode`'s `plain` prop is
 * what stays that guess as ordinary text (no code font) until confirmed,
 * since unlike a backticked span it never looked like code to begin with.
 *
 * Module-level, not inline in `MarkdownView`: react-markdown hands each entry
 * straight to React as the element `type` for that tag (see
 * `findComponentFromName` + `state.create` in
 * `hast-util-to-jsx-runtime/lib/index.js`). An object literal rebuilt inside
 * the render body mints new `code`/`pre`/`a` function identities every
 * render, and a `type` change at the same position is exactly what makes
 * React unmount and remount the old subtree instead of updating it - which
 * during streaming (a re-render on every reveal, every
 * ~30-120ms) tore `<CodeBlock>` down and rebuilt it several times a second:
 * the flicker, and a Copy click landing on a button already gone. None of
 * them close over anything from `MarkdownView`'s own props - the quote reads
 * the text through `QuoteSource` - so hoisting changes nothing about what
 * they render.
 */
const MARKDOWN_COMPONENTS = {
  a: ({ children, href }: { children?: ReactNode; href?: string }) => {
    const url = externalUrl(href ?? '');
    if (!url) {
      return <span className="md-link">{children}</span>;
    }
    return (
      // The href is kept so the URL is there to be read on hover and
      // the element is a link to the accessibility tree, even though
      // its own navigation never happens.
      <a
        className="md-link md-link-open"
        href={url}
        data-tooltip={url}
        onClick={(event) => {
          event.preventDefault();
          // And stop it there. VS Code's webview preload registers its own
          // click listener on `contentWindow`, and that listener opens any
          // anchor carrying an href WITHOUT looking at defaultPrevented -
          // so preventDefault alone leaves the link opening twice, once
          // from here and once from the editor. It bubbles, so stopping in
          // the bubble phase is early enough.
          event.stopPropagation();
          getVsCodeApi().postMessage({ type: 'openLink', url });
        }}
      >
        {children}
      </a>
    );
  },
  blockquote: Blockquote,
  // The pieces of a streamed reply still fading in - see `rehypeFade.ts`.
  [FADE_TAG]: ({ children, 'data-since': since }: { children?: ReactNode; 'data-since'?: number | string }) => (
    <FadeSpan since={Number(since)}>{children}</FadeSpan>
  ),
  pre: ({ children }: { children?: ReactNode }) => <>{children}</>,
  code: (props: CodeProps) => {
    // `node` is react-markdown's syntax-tree node, not an attribute: spread
    // onto the element it was written into every inline code span in the DOM
    // as `node="[object Object]"`. Taken out once here, for `PathCode` too.
    const { node: _node, ...attributes } = props;
    const { className, children, ...rest } = attributes;
    const content = codeText(children);
    if (className === BARE_PATH_CLASS) {
      // remarkBarePaths only ever marks a token looksLikePath has
      // already accepted, so this should always hit - re-run it
      // anyway rather than trust an unchecked invariant, and fall
      // back to the plain text it started as if it somehow does not.
      const hit = looksLikePath(content);
      return hit ? <PathCode hit={hit} props={attributes} plain /> : <>{children}</>;
    }
    const named = /language-([\w+#-]+)/.exec(className ?? '');
    if (!named && !content.includes('\n')) {
      const hit = looksLikePath(content);
      if (hit) {
        return <PathCode hit={hit} props={attributes} />;
      }
      return (
        <code className={className} {...rest}>
          {children}
        </code>
      );
    }
    // A fence keeps a trailing newline from the source that would show
    // as an empty last line.
    const code = content.replace(/\n$/, '');
    return named?.[1] === 'mermaid' ? <DiagramBlock text={code} /> : <CodeBlock text={code} hint={named?.[1]} />;
  },
};

/**
 * `copyQuotes` is a finished reply's, like the reply's own Copy: a quote still
 * streaming would copy half a letter, and a plan or a summary sets nothing
 * apart for somebody else.
 *
 * `fade` is the pieces still fading in, from `session/fade.ts`, and `bare`
 * leaves out the `.md` wrapper for a caller drawing one document as several
 * of these inside its own - `StreamingReply`, which parses a reply a block at
 * a time (`session/streamBlocks.ts`).
 */
type MarkdownProps = { text: string; copyQuotes?: boolean; fade?: readonly Fade[]; bare?: boolean };

function MarkdownView({ text, copyQuotes = false, fade = NO_FADE, bare = false }: MarkdownProps) {
  const body = (
    <QuoteSource.Provider value={copyQuotes ? text : undefined}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkBarePaths]}
        rehypePlugins={fade.length > 0 ? [[rehypeFade, { fade }]] : undefined}
        components={MARKDOWN_COMPONENTS}
      >
        {text}
      </ReactMarkdown>
    </QuoteSource.Provider>
  );
  return bare ? body : <div className="md">{body}</div>;
}

/**
 * Memoised on the text itself. Every incoming message rebuilds the view model,
 * so without this each one re-parses the Markdown of every message before it -
 * the dominant cost in a long session, and it lands exactly while streaming.
 * The fade is compared by value: a new array saying the same thing must not
 * cost a parse.
 */
export const Markdown = memo(
  MarkdownView,
  (before, after) =>
    before.text === after.text &&
    before.copyQuotes === after.copyQuotes &&
    before.bare === after.bare &&
    sameFade(before.fade, after.fade)
);
