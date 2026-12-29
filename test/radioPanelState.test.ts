import { describe, it, expect } from 'vitest';
import { INITIAL_PANEL_STATE, reducePanelState } from '../webview-ui/src/session/panelState';
import type { RadioView } from '../src/radio';

describe('the radio in the panel', () => {
  it('starts off, with nothing to draw', () => {
    expect(INITIAL_PANEL_STATE.radio).toEqual({ on: false, playing: false, index: 0, count: 0, playsHere: false });
  });

  it('takes whatever the window says about it', () => {
    const view: RadioView = {
      on: true,
      playing: true,
      station: { name: 'Alpha', url: 'https://a.example/live.mp3' },
      index: 0,
      count: 1,
      playsHere: true,
    };
    expect(reducePanelState(INITIAL_PANEL_STATE, { kind: 'host', message: { type: 'radioState', radio: view } }).radio).toEqual(view);
  });
});
