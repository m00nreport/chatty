/**
 * What happens to one message off the SDK stream, in the order it happens.
 *
 * Its own file because the ownership half of `consume()` - who tears the query
 * down, and whether this loop is still the one that owns it - is a different
 * question with a different failure, and reading them together made both
 * harder. This half owns nothing: it folds the message into state it was
 * handed and emits what the panel should be shown.
 */

import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { ownEcho, remotePrompt } from '../remoteMapping';
import { reconcileModel } from '../sessionState';
import type { ContextUsage, FastModeReport, PlanLimits, SessionSettings } from '../types';
import { applyInitFrame, initFrame } from './catalogue';
import type { Catalogue } from './catalogue';
import { foldPlan } from './planFold';
import { forgetConsumed } from './turnStamp';
import type { PlanState } from './planFold';

/**
 * The session state one message may touch. Every field is the session's own
 * object rather than a copy: the catalogue, the settings and the plan are all
 * moved in place.
 */
export type StreamContext = {
  catalogue: Catalogue;
  settings: SessionSettings;
  plan: PlanState;
  /**
   * The uuids of sends this session is still waiting on. Pruned here as the
   * stream answers them - see `turnStamp.ts` for why only the stamped ones
   * go, and why the obvious bigger rule is unsound.
   */
  sentUuids: Set<string>;
  /**
   * Every uuid pushed into the CLI's input whose echo has not come back yet:
   * the user's sends and the host's own notes. Wider than `sentUuids`, which
   * leaves the notes out for the interrupt's sake. See `ownEcho`.
   */
  echoes: Set<string>;
  emit: (event: string, ...args: unknown[]) => void;
  readContextUsage: () => Promise<ContextUsage | undefined>;
  readPlanLimits: () => Promise<PlanLimits | undefined>;
  /**
   * What the CLI just said about fast mode, on every frame that says anything,
   * and whether that frame opened a turn (`system/init`) or closed one.
   */
  noteFastMode: (report: FastModeReport, fromInit: boolean) => void;
};

/**
 * What a frame says about fast mode, when it says anything.
 *
 * The `system/init` that opens each turn and the `result` that closes it
 * both carry `fast_mode_state`, and the reason beside it when fast mode
 * cannot serve. Nothing else on the stream does, and no control request
 * answers it on a running session: `initializationResult()` is the start's
 * snapshot. So a switch flicked mid-session is first confirmed by the next
 * turn's init frame.
 */
export function fastModeReport(message: SDKMessage): FastModeReport | undefined {
  const isInit = message.type === 'system' && message.subtype === 'init';
  if (!isInit && message.type !== 'result') {
    return undefined;
  }
  const { fast_mode_state: state, fast_mode_disabled_reason: reason } = message as {
    fast_mode_state?: unknown;
    fast_mode_disabled_reason?: unknown;
  };
  if (typeof state !== 'string') {
    return undefined;
  }
  return typeof reason === 'string' ? { state, reason } : { state };
}

export function handleMessage(message: SDKMessage, context: StreamContext): void {
  // Everything queued comes back under `--replay-user-messages`, which is
  // passed only so a message typed on the phone arrives as text. That one is
  // news and is drawn; what this side queued goes no further. Any OTHER
  // replay carries on as before, because the CLI marks some notices of its
  // own that way with or without the flag - measured on `/compact`'s closing
  // "Compacted", which the panel has always drawn.
  if (ownEcho(message, context.echoes)) {
    context.echoes.delete((message as { uuid: string }).uuid);
    return;
  }
  const prompt = remotePrompt(message, context.echoes);
  if (prompt) {
    context.emit('remotePrompt', prompt);
    return;
  }
  const init = initFrame(message);
  if (init) {
    const styleBefore = context.catalogue.outputStyleInForce;
    applyInitFrame(context.catalogue, init);
    // The style the CLI reports is not written into the settings, so the
    // `settings` event below would never carry it. Emitted on its own, and
    // only on a change, because the frame arrives ahead of every turn.
    if (context.catalogue.outputStyleInForce !== styleBefore) {
      context.emit('outputStyleInForce', context.catalogue.outputStyleInForce);
    }
    // The frame also reports which model is actually running, and that
    // is the only thing that cannot drift: the picker showed what the
    // panel had ASKED for, so any change it did not make itself - a
    // `/model` command, a resumed session's own choice - left the bar
    // stating something untrue. Assigned rather than pushed through
    // `setModel`, which would send the CLI a change it just told us.
    const settled = reconcileModel(context.settings.model, init.model, context.catalogue.models);
    if (settled) {
      context.settings.model = settled;
      context.emit('settings');
    }
  }

  forgetConsumed(context.sentUuids, message);

  const fast = fastModeReport(message);
  if (fast) {
    context.noteFastMode(fast, message.type === 'system');
  }

  foldPlan(context.plan, message, (items, stats) => context.emit('plan', items, stats));

  context.emit('message', message);

  // Asked for once a turn has ENDED, which is both when the number has
  // just changed and when the request is off the critical path - it took
  // about two seconds when measured, and nothing is waiting on it.
  if (message.type === 'result') {
    void context.readContextUsage().then((usage) => {
      if (usage) {
        context.emit('contextUsage', usage);
      }
    });
    void context.readPlanLimits().then((limits) => {
      if (limits) {
        context.emit('planLimits', limits);
      }
    });
  }
}
