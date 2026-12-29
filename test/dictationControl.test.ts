import { describe, it, expect, vi } from 'vitest';

vi.mock('vscode', () => ({
  workspace: { getConfiguration: () => ({ get: () => undefined }) },
  env: { language: 'en' },
}));

import { beginDictation } from '../src/sessionPanel/dictationControl';
import { MISSING_KEY_MESSAGE } from '../src/dictation';
import type { Dictation } from '../src/dictation';
import type { HostToWebviewMessage } from '../src/types';

describe('the frames of a dictation that fails', () => {
  it('still say why once it has ended', () => {
    // The ending is a frame of its own, and the panel keeps only the last one:
    // without the reason on it, "the microphone could not be opened" was on
    // screen for as long as the socket took to close.
    const posted: HostToWebviewMessage[] = [];
    let held: Dictation | undefined;
    beginDictation(
      '/work',
      (message) => posted.push(message),
      { get: () => held, set: (dictation) => (held = dictation) },
      { epoch: 0, onPause: () => {} }
    );
    const states = posted.filter((message) => message.type === 'dictation');
    expect(states.at(-1)).toMatchObject({ state: 'idle', error: MISSING_KEY_MESSAGE });
    expect(held).toBeUndefined();
  });
});
