import { describe, it, expect } from 'vitest';
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { inboundPrompt, isReplay, remotePrompt, remoteOnOpen } from '../src/remoteMapping';

/**
 * What `--replay-user-messages` hands back, as measured 2026-10-13.
 *
 * The panel's own send comes back with the uuid it was sent under; a message
 * typed on the phone comes back with a uuid the panel never minted and
 * `origin: { kind: 'human' }`. Since SDK 0.3.346 the panel stamps that origin
 * on a person's sends too, so the uuid is what tells its echo apart. Without
 * the flag the phone's text never reaches the stream at all - only its
 * `command_lifecycle` does.
 */
const replay = (fields: Record<string, unknown>) =>
  ({
    type: 'user',
    message: { role: 'user', content: 'скажи привет' },
    parent_tool_use_id: null,
    uuid: 'from-phone',
    isReplay: true,
    origin: { kind: 'human' },
    ...fields,
  }) as unknown as SDKMessage;

describe('remotePrompt', () => {
  it('reads a message typed on the phone', () => {
    expect(remotePrompt(replay({}), new Set())).toEqual({ text: 'скажи привет', images: [] });
  });

  it('is not the echo of a message this panel sent', () => {
    expect(remotePrompt(replay({ uuid: 'ours' }), new Set(['ours']))).toBeUndefined();
  });

  // The echo of a send the panel leaves unstamped - the idle `/compact`, the
  // tour's question - which is not a person typing anywhere.
  it('is not a replay that says nothing about where it came from', () => {
    expect(remotePrompt(replay({ origin: undefined }), new Set())).toBeUndefined();
  });

  it('is not an ordinary user frame, such as a tool result', () => {
    expect(remotePrompt(replay({ isReplay: undefined }), new Set())).toBeUndefined();
  });
});

describe('isReplay', () => {
  it('marks only what the CLI echoed back', () => {
    expect(isReplay(replay({}))).toBe(true);
    expect(isReplay(replay({ isReplay: undefined }))).toBe(false);
    expect(isReplay({ type: 'assistant' } as SDKMessage)).toBe(false);
  });
});

describe('inboundPrompt', () => {
  // The measured shape from an iPhone: content is a plain string.
  it('reads the string form', () => {
    expect(
      inboundPrompt({
        type: 'user',
        message: { role: 'user', content: 'privet' },
      } as unknown as SDKMessage)
    ).toEqual({ text: 'privet', images: [] });
  });

  it('reads the block form, keeping text and images apart', () => {
    expect(
      inboundPrompt({
        type: 'user',
        message: {
          role: 'user',
          content: [
            { type: 'text', text: 'look at this' },
            { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAA' } },
          ],
        },
      } as unknown as SDKMessage)
    ).toEqual({
      text: 'look at this',
      images: [{ mediaType: 'image/png', data: 'AAA' }],
    });
  });

  it('ignores an image format the Messages API would refuse', () => {
    expect(
      inboundPrompt({
        type: 'user',
        message: {
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: 'image/tiff', data: 'AAA' } },
          ],
        },
      } as unknown as SDKMessage)
    ).toEqual({ text: '', images: [] });
  });

  it('is undefined for anything that is not a user message with content', () => {
    expect(inboundPrompt({ type: 'assistant' } as SDKMessage)).toBeUndefined();
    expect(
      inboundPrompt({
        type: 'user',
        message: { role: 'user', content: [] },
      } as unknown as SDKMessage)
    ).toBeUndefined();
    expect(
      inboundPrompt({
        type: 'user',
        message: { role: 'user', content: '   ' },
      } as unknown as SDKMessage)
    ).toBeUndefined();
  });
});

describe('remoteOnOpen', () => {
  // A tab that was connected when the window went away comes back connected,
  // whatever the setting says: that is a reload, not a new session.
  it('resumes a session the tab already had, straight away', () => {
    expect(remoteOnOpen({ atStartup: false, declined: false, resume: 'cse_earlier' })).toEqual({
      when: 'now',
      resume: 'cse_earlier',
    });
  });

  it('resumes it even when the switch was turned off in some other tab', () => {
    expect(remoteOnOpen({ atStartup: false, declined: true, resume: 'cse_earlier' })).toEqual({
      when: 'now',
      resume: 'cse_earlier',
    });
  });

  // Not on open: the session is NAMED once, at creation, and before the first
  // message the tab is still called "Chatty".
  it('waits for the first message when the setting asks for a fresh session', () => {
    expect(remoteOnOpen({ atStartup: true, declined: false })).toEqual({
      when: 'first-message',
    });
  });

  // Turning it off has to stick across a reload, or the switch is the same
  // kind of lie the grey-after-reload bug was.
  it('leaves it off when this tab turned it off', () => {
    expect(remoteOnOpen({ atStartup: true, declined: true })).toEqual({ when: 'never' });
  });

  it('leaves it off when nothing asked for it', () => {
    expect(remoteOnOpen({ atStartup: false, declined: false })).toEqual({ when: 'never' });
  });
});
