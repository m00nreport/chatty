import { describe, it, expect } from 'vitest';
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { handleMessage, type StreamContext } from '../src/sessionManager/streamConsumer';
import { emptyCatalogue } from '../src/sessionManager/catalogue';
import { emptyPlan } from '../src/sessionManager/planFold';
import { defaultSettings } from '../src/sessionManager/settingsStore';

/**
 * The CLI's echo of what it was sent, under `--replay-user-messages`.
 *
 * The flag is passed so a message typed on the phone reaches the panel as
 * text. Every other echo is something the panel already has - and that
 * includes what the HOST queued, not only what the user sent: `notify()`
 * tells the session a terminal command finished, and keeps that uuid out of
 * `sentUuids` on purpose (see its doc). Its echo must not be drawn either.
 */
function context(echoes: string[], sent: string[] = []) {
  const emitted: unknown[][] = [];
  const ctx: StreamContext = {
    catalogue: emptyCatalogue(),
    settings: defaultSettings(),
    plan: emptyPlan(),
    sentUuids: new Set(sent),
    echoes: new Set(echoes),
    emit: (...args) => emitted.push(args),
    readContextUsage: async () => undefined,
    readPlanLimits: async () => undefined,
  };
  return { ctx, emitted };
}

const echo = (uuid: string) =>
  ({
    type: 'user',
    message: { role: 'user', content: 'The command in terminal 2 finished.' },
    parent_tool_use_id: null,
    uuid,
    isReplay: true,
  }) as unknown as SDKMessage;

describe('an echo of something the host queued', () => {
  it('is not drawn, though it was never one of the user sends', () => {
    const { ctx, emitted } = context(['host-note']);
    handleMessage(echo('host-note'), ctx);

    expect(emitted).toEqual([]);
  });

  it('is forgotten once it has come back', () => {
    const { ctx } = context(['host-note']);
    handleMessage(echo('host-note'), ctx);

    expect(ctx.echoes.has('host-note')).toBe(false);
  });
});
