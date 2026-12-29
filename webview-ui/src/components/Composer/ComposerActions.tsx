/**
 * The right-hand end of the composer: Stop and Send.
 *
 * Its own file because both are about the SAME moment - is a turn running, and
 * what does pressing this do to it - and the rules are easier to check side by
 * side than spread down the end of a long render. Nothing here decides
 * anything: what Send actually sends is the component's.
 *
 * The microphone used to stand here too and no longer does, deliberately.
 * Stop appears in this row the moment a turn starts, in the gap right beside
 * where the microphone was, so a near miss on the toggle interrupted the turn.
 * It is in the corner of the input now - see `MicButton.tsx`.
 */

import type { SendMode } from '../../../../src/types';
import { SEND_LABELS } from './labels';

type Props = {
  busy: boolean;
  /**
   * How many Agent-tool subagents are still working, turn or no turn - which is
   * deliberately NOT the number the live pin and the live strip print. Both of
   * those fold in workflow agents (`liveSubagents`), and this one is about what
   * the Stop gesture addresses: the turn, plus each subagent that outlives it,
   * stopped by its own task id. A workflow agent has no id of its own. Do not
   * "fix" this into agreement without reading `interrupt()` in `App.tsx`.
   */
  working: number;
  /**
   * Stop was pressed and the CLI has not answered yet. The button says so and
   * stays pressable: a stop that got lost has to be possible to ask for again.
   */
  stopping: boolean;
  onInterrupt: () => void;
  /** Send at whatever priority the chosen mode implies. */
  onSend: () => void;
  /** Nothing to send: no words, no chips, and no editor selection on offer. */
  disabled: boolean;
  sendMode: SendMode;
};

export function ComposerActions({
  busy,
  working,
  stopping,
  onInterrupt,
  onSend,
  disabled,
  sendMode,
}: Props) {
  return (
    <>
      {(busy || working > 0) && (
        <button
          className="send stop"
          onClick={onInterrupt}
          data-tooltip={
            working > 0
              ? `Stop this turn and all ${working} subagents`
              : 'Stop this turn'
          }
        >
          {/* Named when there are several, because "Stop" beside twenty
              running agents does not say whether it reaches them. */}
          {stopping ? 'Stopping' : working > 1 ? `Stop all (${working})` : 'Stop'}
        </button>
      )}
      {/* The hint sits on a wrapper because Send spends most of its life
          disabled - nothing typed - and a disabled control dispatches no
          pointer events, so a hint on the button would only ever appear once
          it no longer needed explaining. See Tooltip.tsx. */}
      <span
        className="tooltip-anchor"
        data-tooltip={
          busy
            ? `${SEND_LABELS[sendMode].description}. Ctrl+Enter to interrupt instead.`
            : 'Send'
        }
      >
        <button className="send" onClick={onSend} disabled={disabled}>
          Send
        </button>
      </span>
    </>
  );
}
