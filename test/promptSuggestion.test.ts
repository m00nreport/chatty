import { describe, it, expect } from 'vitest';
import {
  composerSuggestion,
  suggestionIn,
  takesSuggestion,
} from '../webview-ui/src/session/promptSuggestion';
import { INITIAL_PANEL_STATE, reducePanelState } from '../webview-ui/src/session/panelState';
import type { PanelAction, SessionUiState } from '../webview-ui/src/session/panelState';
import type { HostToWebviewMessage } from '../src/types';

/**
 * The suggested next message, end to end on the panel's side: which frame
 * carries it, what takes it away, when the box shows it, and which keys take
 * it in. The frame's shape is the one measured from the CLI on 2026-11-20
 * (`scripts/probe-prompt-suggestion.mjs`), uuid and session id included.
 */

const FRAME = {
  type: 'prompt_suggestion',
  suggestion: 'Yes, write the bounded queue test',
  uuid: '6c1f0e1a-0000-4000-8000-000000000001',
  session_id: 's-1',
};

function frame(payload: unknown): PanelAction {
  return { kind: 'host', message: { type: 'sdkMessage', payload } as HostToWebviewMessage };
}

function after(...actions: PanelAction[]): SessionUiState {
  return actions.reduce(reducePanelState, INITIAL_PANEL_STATE);
}

const INIT = { type: 'system', subtype: 'init' };

const KEY = { shiftKey: false, ctrlKey: false, altKey: false, metaKey: false };

describe('reading the frame', () => {
  it('takes the text of a prompt_suggestion frame, trimmed', () => {
    expect(suggestionIn(FRAME)).toBe('Yes, write the bounded queue test');
    expect(suggestionIn({ ...FRAME, suggestion: '  run the tests \n' })).toBe('run the tests');
  });

  it('reads nothing from any other frame, or from an empty suggestion', () => {
    expect(suggestionIn(INIT)).toBeUndefined();
    expect(suggestionIn({ type: 'result', suggestion: 'not this' })).toBeUndefined();
    expect(suggestionIn({ ...FRAME, suggestion: '   ' })).toBeUndefined();
    expect(suggestionIn({ ...FRAME, suggestion: 42 })).toBeUndefined();
  });
});

describe('the suggestion in panel state', () => {
  it('is held when the frame arrives after a turn', () => {
    expect(after(frame(INIT), { kind: 'turnFinished' }, frame(FRAME)).suggestion).toBe(
      FRAME.suggestion
    );
  });

  it('goes when the next turn starts, including one the panel did not send', () => {
    // A queued message becomes a turn of its own with no send from here, and
    // the suggestion answered the turn before it.
    expect(after(frame(FRAME), frame(INIT)).suggestion).toBeUndefined();
  });

  it('goes on a send, on a message from the phone, on /clear and on another session', () => {
    const held = after(frame(FRAME));
    expect(reducePanelState(held, { kind: 'sending' }).suggestion).toBeUndefined();
    expect(
      reducePanelState(held, { kind: 'host', message: { type: 'remoteUserMessage', text: 'hi' } })
        .suggestion
    ).toBeUndefined();
    expect(
      reducePanelState(held, frame({ type: 'conversation_reset', trigger: 'user' })).suggestion
    ).toBeUndefined();
    expect(
      reducePanelState(held, { kind: 'host', message: { type: 'history', messages: [] } })
        .suggestion
    ).toBeUndefined();
  });

  it('drops one left over from an interrupted turn when the next turn ends', () => {
    // Interrupt: the replacement turn starts before the aborted turn's
    // result, and the aborted turn's suggestion can land after both. A
    // suggestion always follows its own result, so the replacement's result
    // takes the stale one away. Found by the review of 588e6f9..c73fe05.
    const RESULT = { type: 'result', subtype: 'success' };
    const stale = after(frame(INIT), frame(RESULT), frame(FRAME));
    expect(stale.suggestion).toBe(FRAME.suggestion);
    expect(reducePanelState(stale, frame(RESULT)).suggestion).toBeUndefined();
    // And the turn's own suggestion, after its result, is kept.
    const fresh = after(frame(RESULT), frame(FRAME));
    expect(fresh.suggestion).toBe(FRAME.suggestion);
  });

  it('changes nothing, by reference, when the same suggestion arrives twice', () => {
    const held = after(frame(FRAME));
    expect(reducePanelState(held, frame(FRAME))).toBe(held);
  });
});

describe('what the composer shows', () => {
  const idle = { ...after(frame(FRAME)), busy: false };

  it('shows it while the turn is over and the switch is on', () => {
    expect(composerSuggestion(idle)).toBe(FRAME.suggestion);
  });

  it('hides it at once when the switch goes off, though the session still sends them', () => {
    // A start option: the running CLI goes on sending until the next session.
    const off = { ...idle, settings: { ...idle.settings, promptSuggestions: false } };
    expect(composerSuggestion(off)).toBeUndefined();
  });

  it('hides one that lands while a turn is running', () => {
    // Sent a moment before the next message reached the CLI, it answers a
    // turn that is already over.
    expect(composerSuggestion({ ...idle, busy: true })).toBeUndefined();
  });
});

describe('the keys that take it', () => {
  const text = 'run the tests';

  it('is Tab or the Right arrow, in an empty box', () => {
    expect(takesSuggestion({ ...KEY, key: 'Tab' }, '', text)).toBe(true);
    expect(takesSuggestion({ ...KEY, key: 'ArrowRight' }, '', text)).toBe(true);
  });

  it('is never Enter, which would send words nobody typed', () => {
    expect(takesSuggestion({ ...KEY, key: 'Enter' }, '', text)).toBe(false);
  });

  it('leaves both keys alone once anything is typed, or with no suggestion', () => {
    expect(takesSuggestion({ ...KEY, key: 'Tab' }, 'r', text)).toBe(false);
    expect(takesSuggestion({ ...KEY, key: 'ArrowRight' }, ' ', text)).toBe(false);
    expect(takesSuggestion({ ...KEY, key: 'Tab' }, '', undefined)).toBe(false);
  });

  it('leaves Shift+Tab and modified arrows to their usual jobs', () => {
    expect(takesSuggestion({ ...KEY, key: 'Tab', shiftKey: true }, '', text)).toBe(false);
    expect(takesSuggestion({ ...KEY, key: 'ArrowRight', ctrlKey: true }, '', text)).toBe(false);
    expect(takesSuggestion({ ...KEY, key: 'ArrowRight', altKey: true }, '', text)).toBe(false);
    expect(takesSuggestion({ ...KEY, key: 'ArrowRight', metaKey: true }, '', text)).toBe(false);
  });
});
