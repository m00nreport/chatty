import { describe, expect, it } from 'vitest';
import { settingsTrigger } from '../webview-ui/src/components/Composer/labels';
import type { ModelChoice } from '../src/types';

/**
 * The catalogue as CLI 2.1.302 answers `supportedModels()` (read 2026-10-18),
 * trimmed to the rows and fields the trigger reads.
 */
const LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'];
const CATALOGUE: ModelChoice[] = [
  {
    value: 'default',
    displayName: 'Default (recommended)',
    resolvedModel: 'claude-opus-5-5',
    supportsEffort: true,
    supportedEffortLevels: LEVELS,
  },
  { value: 'opus', displayName: 'Opus 5.5', resolvedModel: 'claude-opus-5-5', supportsEffort: true, supportedEffortLevels: LEVELS },
  { value: 'sonnet', displayName: 'Sonnet 5.5', resolvedModel: 'claude-sonnet-5-5', supportsEffort: true, supportedEffortLevels: LEVELS },
  { value: 'claude-haiku-4-5-20251001', displayName: 'Haiku 4.5', resolvedModel: 'claude-haiku-4-5-20251001' },
];

const shown = { models: CATALOGUE, slot: 'shown' as const, settled: true };

describe('settingsTrigger', () => {
  it('names the model on the button, the effort as a meter, and both in the tooltip', () => {
    expect(settingsTrigger({ ...shown, model: 'opus', effort: 'xhigh' })).toEqual({
      label: 'Opus 5.5',
      tooltip: 'Opus 5.5 · Extra high',
      meter: { lit: 4, rungs: 5 },
    });
  });

  it('says which model Default is, not "Default (recommended)"', () => {
    expect(settingsTrigger({ ...shown, model: 'default', effort: 'high' }).label).toBe('Opus 5.5');
  });

  it('lights one bar per level, up to the current one', () => {
    expect(settingsTrigger({ ...shown, model: 'sonnet', effort: 'low' }).meter).toEqual({ lit: 1, rungs: 5 });
    expect(settingsTrigger({ ...shown, model: 'sonnet', effort: 'max' }).meter).toEqual({ lit: 5, rungs: 5 });
  });

  it('counts the bars from what the model offers', () => {
    const three: ModelChoice[] = [
      { value: 'opus', displayName: 'Opus 5.5', supportsEffort: true, supportedEffortLevels: ['low', 'medium', 'high'] },
    ];
    expect(settingsTrigger({ ...shown, models: three, model: 'opus', effort: 'medium' }).meter).toEqual({
      lit: 2,
      rungs: 3,
    });
  });

  it('colours the button for Ultracode, and lights it to xhigh rather than past Max', () => {
    // Ultracode is xhigh with the work fanned out, not a step above Max.
    expect(settingsTrigger({ ...shown, model: 'opus', effort: 'ultracode' })).toEqual({
      label: 'Opus 5.5',
      tooltip: 'Opus 5.5 · Ultracode',
      tone: 'ultracode',
      meter: { lit: 4, rungs: 5 },
    });
    expect(settingsTrigger({ ...shown, model: 'opus', effort: 'max' }).tone).toBeUndefined();
  });

  it('shows no effort for a model that has none', () => {
    expect(
      settingsTrigger({ ...shown, slot: 'hidden', model: 'claude-haiku-4-5-20251001', effort: 'ultracode' })
    ).toEqual({ label: 'Haiku 4.5', tooltip: 'Haiku 4.5' });
  });

  it('names a model by its alias or its wire id, and a model it does not list by its id', () => {
    expect(settingsTrigger({ ...shown, model: 'claude-sonnet-5-5', effort: 'low' }).label).toBe('Sonnet 5.5');
    expect(settingsTrigger({ ...shown, model: 'claude-opus-4-1', effort: 'low' }).label).toBe('claude-opus-4-1');
  });

  it('says Loading while the catalogue is on its way', () => {
    expect(settingsTrigger({ models: [], slot: 'unknown', settled: false, model: 'opus', effort: 'high' })).toEqual({
      label: 'Loading…',
      tooltip: 'Settings',
    });
  });

  it('falls back to Settings once no catalogue is coming', () => {
    expect(settingsTrigger({ models: [], slot: 'unknown', settled: true, model: 'opus', effort: 'high' })).toEqual({
      label: 'Settings',
      tooltip: 'Settings',
    });
  });
});
