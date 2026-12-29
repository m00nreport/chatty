import { memo } from 'react';
import { clipboardHtml, unquoted } from '../richCopy';
import { getVsCodeApi } from '../vscodeApi';
import { useCopied } from './useCopied';

/**
 * Puts Markdown on the clipboard as both of the things it is, and lets the
 * place it is pasted into choose: a document editor, a mail client or Slack
 * takes the HTML and keeps the table, the list and the bold; a code editor, a
 * terminal or a GitHub comment takes the plain text, which is the Markdown
 * exactly as the model wrote it.
 *
 * This one goes through `navigator.clipboard` rather than the host, unlike
 * `CodeBlock`: `vscode.env.clipboard` only holds plain text, and HTML is the
 * whole point here. VS Code grants its webview frames `clipboard-write` (`pre/index.html`
 * in `src/vs/workbench/contrib/webview/browser` of microsoft/vscode), and a click is the focus and
 * the user gesture the browser API asks for. Should it refuse anyway, the
 * Markdown still goes on the clipboard through the host - a copy without
 * formatting rather than no copy at all.
 */
async function copyMarkdown(markdown: string) {
  try {
    await navigator.clipboard.write([
      new ClipboardItem({
        'text/html': new Blob([clipboardHtml(markdown)], { type: 'text/html' }),
        'text/plain': new Blob([markdown], { type: 'text/plain' }),
      }),
    ]);
  } catch {
    getVsCodeApi().postMessage({ type: 'copyText', text: markdown });
  }
}

/**
 * A Copy over something the panel drew from Markdown: a reply, or a quote in
 * one. `markdown` is asked on the click rather than passed as a string, so
 * nothing is cut out or unquoted on a render.
 */
export function CopyButton({
  what,
  className,
  markdown,
}: {
  what: 'reply' | 'quote' | 'document';
  className: string;
  markdown: () => string;
}) {
  const [copied, flash] = useCopied();
  return (
    <button
      type="button"
      className={className}
      data-tooltip={`Copy this ${what} with formatting`}
      aria-label={copied ? 'Copied' : `Copy ${what}`}
      onClick={() => {
        void copyMarkdown(markdown());
        flash();
      }}
    >
      {copied ? 'Copied' : 'Copy'}
    </button>
  );
}

/**
 * Over the reply's lower right corner, while the reply is hovered - see
 * `.turn-copy` for the two places it was before and why neither worked.
 *
 * A reply that is one quote from top to bottom is copied without it - see
 * `unquoted`.
 *
 * Memoised like `Markdown` beside it: every reply in the transcript carries
 * one, and its only prop is the finished text, so a streamed frame re-renders
 * none of them.
 */
export const CopyReply = memo(function CopyReply({ text }: { text: string }) {
  return <CopyButton what="reply" className="turn-copy" markdown={() => unquoted(text)} />;
});
