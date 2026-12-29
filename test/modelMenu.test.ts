import { describe, expect, it } from 'vitest';
import type { ModelInfo } from '@anthropic-ai/claude-agent-sdk';
import { modelChoices } from '../src/sessionManager/catalogue';
import { effortSlot } from '../src/sessionState';
import { modelOptions } from '../webview-ui/src/components/Composer/labels';

/** Rows as CLI 2.1.354 answers `supportedModels()`, read 2026-12-21, cut to what differs. */
const LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'];
const row = (value: string, displayName: string, more: object = {}) =>
  ({
    value,
    displayName,
    description: 'For complex work and everyday tasks',
    resolvedModel: value,
    supportsEffort: true,
    supportedEffortLevels: LEVELS,
    ...more,
  }) as unknown as ModelInfo;
const CLI: ModelInfo[] = [
  row('default', 'Default (recommended)', { resolvedModel: 'claude-opus-5-5' }),
  row('opus', 'Opus 5.6', { resolvedModel: 'claude-opus-5-6' }),
  row('claude-opus-5-5', 'Opus 5.5', { supportsFastMode: true }),
  row('claude-haiku-4-5-20251001', 'Haiku 4.5', {
    overflow: true,
    supportsEffort: undefined,
    supportedEffortLevels: undefined,
  }),
  row('sonnet', 'Sonnet 5.6', { resolvedModel: 'claude-sonnet-5-6' }),
  row('claude-opus-4-8', 'Opus 4.8', { overflow: true }),
];

describe('the model catalogue, as the menu gets it', () => {
  it('keeps the mark the CLI puts on a superseded model', () => {
    const choices = modelChoices(CLI, []);
    expect(choices.filter((model) => model.overflow).map((model) => model.value)).toEqual([
      'claude-haiku-4-5-20251001',
      'claude-opus-4-8',
    ]);
    expect(choices.some((model) => model.older)).toBe(false);
  });

  it('adds our own older ids after it, without the ones the CLI lists by now', () => {
    const choices = modelChoices(CLI, ['claude-opus-4-8', 'claude-sonnet-4-6']);
    expect(choices.filter((model) => model.older)).toEqual([
      { value: 'claude-sonnet-4-6', displayName: 'claude-sonnet-4-6', older: true },
    ]);
  });

  it('posts nothing at all before the CLI has answered', () => {
    expect(modelChoices([], ['claude-sonnet-4-6'])).toEqual([]);
  });

  it('believes the CLI that a superseded model has no effort levels', () => {
    // Haiku 4.5. Marked `older` it would get the picker, because for one of
    // OUR ids a missing answer means nobody asked.
    const choices = modelChoices(CLI, ['claude-sonnet-4-6']);
    expect(effortSlot(choices, 'claude-haiku-4-5-20251001', true)).toBe('hidden');
    expect(effortSlot(choices, 'claude-sonnet-4-6', true)).toBe('shown');
  });
});

describe('the rows of the model menu', () => {
  const options = modelOptions(modelChoices(CLI, ['claude-sonnet-4-6']));

  it('puts Default first, then the current models, then every superseded one under one heading', () => {
    expect(options.map((option) => [option.label, option.group])).toEqual([
      ['Default model', undefined],
      ['Opus 5.6', undefined],
      ['Opus 5.5', undefined],
      ['Sonnet 5.6', undefined],
      ['Haiku 4.5', 'Legacy models'],
      ['Opus 4.8', 'Legacy models'],
      ['claude-sonnet-4-6', 'Legacy models'],
    ]);
  });

  it('says which model Default runs, and describes only the current ones', () => {
    expect(options[0].description).toBe('Currently Opus 5.5');
    expect(options.filter((option) => option.group).every((option) => option.description === undefined)).toBe(true);
    expect(options[1].description).toBe('For complex work and everyday tasks');
  });
});
