import { describe, it, expect, vi } from 'vitest';
import { serverSwitches } from './serverSwitches';

vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  createSdkMcpServer: (options: unknown) => ({ type: 'sdk', ...(options as object) }),
  tool: (name: string) => ({ name }),
}));

import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { tourGuide } from '../src/chattyTour';
import { buildOptions } from '../src/sessionManager/sessionOptions';
import { defaultSettings } from '../src/sessionManager/settingsStore';

const README = readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8');

function optionsWith(guide: string | undefined) {
  return buildOptions({
    cwd: '/tmp/project',
    // Every in-process server off, so the only append is the guide's.
    settings: { ...defaultSettings(), ...serverSwitches(false) },
    resumeId: undefined,
    extensionPath: '/tmp/extension',
    configuredExecutable: undefined,
    canUseTool: async () => ({ behavior: 'allow', updatedInput: {} }) as never,
    planItems: () => [],
    guide,
  });
}

describe('the guide Claude is given for "What can Chatty do?"', () => {
  it('carries the README itself, so the tour moves when the README does', () => {
    const guide = tourGuide(README, 'en');
    expect(guide).toContain('## What only this panel does');
    expect(guide).toContain('Live Subagent Tree.');
  });

  it('keeps what a screenshot shows and drops where it is hosted', () => {
    // The alt text says where a thing sits in the panel, which is what a tour
    // is for. The URL is a store asset the model can neither see nor use.
    const guide = tourGuide(README, 'en');
    expect(guide).not.toContain('raw.githubusercontent.com');
    expect(guide).not.toContain('<img');
    expect(guide).toContain("The model's thinking appearing word by word");
  });

  it('names the language to answer in, by name and code', () => {
    expect(tourGuide(README, 'ru')).toMatch(/Russian \(ru\)/);
    expect(tourGuide(README, 'en')).toMatch(/English \(en\)/);
  });

  it('falls back to the bare code for a locale it cannot name', () => {
    expect(tourGuide(README, 'not a locale!')).toContain('not a locale!');
  });

  it('goes on the end of the system prompt when a guide is set', () => {
    const guide = tourGuide(README, 'en');
    const { systemPrompt } = optionsWith(guide) as { systemPrompt: { append?: string } };
    expect(systemPrompt.append?.endsWith(guide)).toBe(true);
  });

  it('leaves every other session exactly as it was', () => {
    expect(optionsWith(undefined).systemPrompt).toEqual({ type: 'preset', preset: 'claude_code' });
  });
});
