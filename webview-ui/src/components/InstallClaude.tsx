import type { InstallWay } from '../../../src/types';
import { getVsCodeApi } from '../vscodeApi';
import { CodeHead } from './CodeBlock';

function getClaude(from: 'installer' | 'extension' | 'setting') {
  getVsCodeApi().postMessage({ type: 'getClaude', from });
}

/** Shared with the banner under a send that found nothing to run. */
export function InstallButton() {
  return (
    <button type="button" className="banner-action" onClick={() => getClaude('installer')}>
      Install Claude Code
    </button>
  );
}

/**
 * The opening screen for someone who has Chatty and not Claude Code: every way
 * to get it, on the first screen they see rather than after a first message
 * that goes nowhere. The host takes it down by itself once a copy is there,
 * whichever way it came (`claudeWatch.ts`).
 */
export function InstallClaude({ ways }: { ways: InstallWay[] }) {
  return (
    <div className="setup">
      <div className="empty-title">
        Chatty
        <br />
        Runs on Claude Code, which is not installed yet.
      </div>
      <InstallButton />
      <div>Runs Anthropic's installer in a terminal. Chatty starts by itself when it is done.</div>

      <div className="install-other">Or run one of these yourself:</div>
      <div className="md install-ways">
        {ways.map((way) => (
          <div key={way.label} className="code-block">
            <CodeHead label={way.label} text={way.command} copyLabel={`Copy the ${way.label} command`} />
            <pre>
              <code>{way.command}</code>
            </pre>
          </div>
        ))}
      </div>

      <div className="install-other">
        Or install{' '}
        <button type="button" className="install-link" onClick={() => getClaude('extension')}>
          Anthropic's Claude Code extension
        </button>
        . It downloads with its own copy of Claude Code, and Chatty uses that one.
      </div>
      <div>
        Already have a copy somewhere?{' '}
        <button type="button" className="install-link" onClick={() => getClaude('setting')}>
          Set its path
        </button>
      </div>
    </div>
  );
}
