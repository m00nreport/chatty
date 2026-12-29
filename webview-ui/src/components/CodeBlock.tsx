import { memo, type ReactNode } from 'react';
import { highlightCode } from '../highlight';
import { getVsCodeApi } from '../vscodeApi';
import { useCopied } from './useCopied';

/**
 * A fenced block: coloured, named, and copyable in one click.
 *
 * Copying goes through the host rather than `navigator.clipboard`. The webview
 * has to be the focused frame for the browser API to be allowed to write, and
 * the panel is a tab beside an editor - `vscode.env.clipboard` has no such
 * condition, and it is the same clipboard the editor itself writes to.
 *
 * The header is dimmed rather than hidden until hover: a control that appears
 * only under a pointer is one a keyboard never finds, and the language it
 * names is worth reading on its own.
 *
 * Memoised on its two strings: an opened tool row is re-rendered with the
 * whole transcript on every arriving frame, and the command under it has not
 * changed - re-highlighting it each time also kept its entry hot in the
 * highlight cache, at the expense of the replies' own blocks.
 */
export const CodeBlock = memo(function CodeBlock({ text, hint, action }: { text: string; hint?: string; action?: ReactNode }) {
  const { html, language } = highlightCode(text, hint);

  return (
    <div className="code-block">
      <CodeHead label={language ?? hint?.trim().toLowerCase() ?? ''} text={text} action={action} />
      <pre>
        <code
          className={language ? `hljs language-${language}` : 'hljs'}
          dangerouslySetInnerHTML={{ __html: html }}
        />
      </pre>
    </div>
  );
});

/**
 * The strip over a block: what is in it, and Copy. Shared with the output of a
 * background command, which is framed the same way but not highlighted. No
 * button while there is nothing to copy.
 */
export function CodeHead({
  label,
  text,
  copyLabel = 'Copy code',
  action,
}: {
  label: string;
  text: string;
  copyLabel?: string;
  /** Another button of this block's, before Copy. */
  action?: ReactNode;
}) {
  const [copied, flash] = useCopied();
  return (
    <div className="code-head">
      <span className="code-lang">{label}</span>
      {action}
      {text && (
        <button
          type="button"
          className="code-copy"
          onClick={() => {
            getVsCodeApi().postMessage({ type: 'copyText', text });
            flash();
          }}
          aria-label={copied ? 'Copied' : copyLabel}
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      )}
    </div>
  );
}
