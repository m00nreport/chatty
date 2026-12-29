import { describe, it, expect } from 'vitest';
import { deviceTooltip, remoteTooltip } from '../webview-ui/src/deviceLabel';
import { remoteControlVisible } from '../src/sessionState';
import type { DeviceStatus } from '../src/types';

const READY: DeviceStatus = {
  state: 'connected',
  environmentId: 'env_01ExampleForTheTests',
  url: 'https://claude.ai/code?environment=env_01ExampleForTheTests',
  capacity: { used: 0, max: 32 },
  folder: 'ingest-service',
  branch: 'main',
  sessions: 'New sessions will be created in the current directory',
};

describe('what the Device button says on hover', () => {
  it('names the folder, the branch and how many sessions are running', () => {
    const said = deviceTooltip(READY);
    // Quoted, so the folder has a visible edge inside our sentence.
    expect(said).toContain('“ingest-service · main”');
    expect(said).toContain('0 of 32 sessions running here');
    expect(said).toContain('New sessions will be created in the current directory');
    expect(said).toContain('Click to disconnect.');
  });

  it('says the useful half when the command reported only some of it', () => {
    expect(deviceTooltip({ state: 'connected' })).toBe(
      'Available to your other devices. Click to disconnect.'
    );
  });

  it('repeats a failure as it was reported', () => {
    // These sentences come from the command's own output and name real things
    // to go and do - an untrusted folder, a sign-in that expired. Rewording
    // one would lose the only line that says what to fix.
    const message = 'Disconnected unexpectedly (exit 1). Last line: Workspace not trusted.';
    expect(deviceTooltip({ state: 'error', message })).toBe(message);
  });

  it('still says something when a failure came with no words', () => {
    expect(deviceTooltip({ state: 'error' })).toContain('Click to try again');
  });

  it('names the one piece of setup it cannot do itself', () => {
    // The trust prompt is a question, and a spawned process cannot answer
    // it - the device came up saying so on its first run in this folder.
    expect(deviceTooltip({ state: 'off' })).toContain('Run `claude rc` in a terminal');
  });

  it('says whose sign-in it uses, and who can then run work here', () => {
    // The one fact nobody can guess from a button labelled Device: it is an
    // inbound channel, open to anyone holding that sign-in.
    expect(deviceTooltip({ state: 'off' })).toContain(
      'Anyone signed into the Claude account used here can then run work on it'
    );
  });

  it('says it is working while it connects', () => {
    expect(deviceTooltip({ state: 'connecting' })).toContain('Connecting');
  });
});

describe('what the Remote button says on hover', () => {
  it('names the session by its title, quoted', () => {
    // Moved out of the JSX on 2026-08-30, with its twin. The words are the
    // part that gets rewritten, and this pair had already been edited twice
    // inside a render on the day it was written.
    expect(remoteTooltip({ state: 'connected', title: 'Ingest CPU spike on upload' })).toBe(
      'On claude.ai as “Ingest CPU spike on upload”. Click to disconnect.'
    );
  });

  it('says something when the title has not arrived', () => {
    expect(remoteTooltip({ state: 'connected' })).toContain('as this session');
  });

  it('repeats a failure as it was reported', () => {
    expect(remoteTooltip({ state: 'error', message: 'Your Claude login was rejected.' })).toBe(
      'Your Claude login was rejected.'
    );
  });

  it('says whose sign-in it uses before it has been pressed', () => {
    expect(remoteTooltip({ state: 'off' })).toContain(
      'the Claude account signed in here'
    );
  });
});

describe('whether a remote control is drawn at all', () => {
  it('hides both only while they are off', () => {
    // The exception is the whole rule: a switch able to hide that this window
    // is answerable from somewhere else would be a switch for hiding it from
    // its owner, and the button is the only way left to switch a live device
    // back off.
    expect(remoteControlVisible(true, 'off')).toBe(true);
    expect(remoteControlVisible(false, 'off')).toBe(false);
    expect(remoteControlVisible(false, 'connecting')).toBe(true);
    expect(remoteControlVisible(false, 'connected')).toBe(true);
    expect(remoteControlVisible(false, 'error')).toBe(true);
  });
});
