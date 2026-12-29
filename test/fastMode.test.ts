import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import * as path from 'node:path';
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { creditsLine, fastModeRow, money } from '../webview-ui/src/session/fastMode';
import type { FastModeInput } from '../webview-ui/src/session/fastMode';
import { extraUsageOf } from '../src/sessionManager/queryControls';
import { fastModeReport } from '../src/sessionManager/streamConsumer';
import { defaultSettings } from '../src/sessionManager/settingsStore';
import { forNewTabs, rememberable, sameLimits } from '../src/sessionState';
import type { ExtraUsage, ModelChoice, PlanLimits } from '../src/types';

/**
 * The Fast mode switch in Settings: what its row says, where each part of
 * that comes from, and that it never follows the user into a new tab.
 *
 * Shapes from `scripts/probe-fast-mode.mjs`, run 2026-12-17 against the
 * SDK's own CLI on an account with usage credits switched off.
 */

const opus: ModelChoice = { value: 'opus', displayName: 'Opus 5.5', supportsFastMode: true };
const sonnet: ModelChoice = { value: 'sonnet', displayName: 'Sonnet 5' };

const credits = (over: Partial<ExtraUsage>): ExtraUsage => ({
  enabled: true,
  monthlyLimit: 5000,
  used: 1240,
  currency: 'USD',
  balance: null,
  ...over,
});

const row = (over: Partial<FastModeInput>) =>
  fastModeRow({ on: false, report: undefined, credits: undefined, model: opus, ...over });

describe('the Fast mode row', () => {
  it('says what was spent of the monthly cap, not what is left of it', () => {
    expect(row({ credits: credits({}) })).toEqual({
      detail: '$12.40 of $50',
      description: 'Spend limit: $12.40 of $50.00 this month',
      disabled: false,
    });
  });

  it('reads a reply with a cap and no balance as the cap claude.ai calls the monthly spend limit', () => {
    // The reply does not carry a purchased balance, so the row must not claim
    // one: "$100.00 left" was the first version.
    const measured = extraUsageOf({
      extra_usage: {
        is_enabled: true,
        monthly_limit: 10000,
        used_credits: 0,
        utilization: null,
        currency: 'USD',
        decimal_places: 2,
        spend_limit_reached: false,
      },
    }).extraUsage;
    expect(row({ credits: measured })).toEqual({
      detail: '$0 of $100',
      description: 'Spend limit: $0.00 of $100.00 this month',
      disabled: false,
    });
  });

  it('says what is left once the reply carries a balance: the balance, or the room under the cap if smaller', () => {
    const balance = { minor: 7525, exponent: 2 };
    expect(row({ credits: credits({ monthlyLimit: 10000, used: 0, balance }) })).toEqual({
      detail: '$75.25 left',
      description: '$75.25 in credits, $0 of $100 limit used',
      disabled: false,
    });
    expect(creditsLine(credits({ monthlyLimit: 10000, used: 6000, balance: { minor: 20000, exponent: 2 } })).detail).toBe(
      '$40 left'
    );
    expect(creditsLine(credits({ monthlyLimit: null, used: 0, balance }))).toEqual({
      detail: '$75.25 left',
      description: '$75.25 in credits, no spend limit',
    });
  });

  it('says the credits are off even with a balance, since none of it can be spent', () => {
    expect(creditsLine(credits({ enabled: false, balance: { minor: 7525, exponent: 2 } })).detail).toBe('Credits off');
  });

  it('says what was spent when there is no cap to count down from', () => {
    expect(creditsLine(credits({ monthlyLimit: null }))).toEqual({
      detail: '$12.40 spent',
      description: '$12.40 spent this month, no spend limit',
    });
  });

  it('says the credits are off without refusing the switch', () => {
    // Not disabled on purpose: this reading can be minutes old, and someone
    // who has just switched credits on must not be locked out by it.
    const measured = extraUsageOf({
      extra_usage: {
        is_enabled: false,
        monthly_limit: null,
        used_credits: null,
        utilization: null,
        currency: null,
        user_disabled: true,
      },
    }).extraUsage;
    expect(row({ credits: measured })).toEqual({
      detail: 'Credits off',
      description: 'Usage credits are off for this account',
      disabled: false,
    });
  });

  it('says the cap is reached rather than that credits are off', () => {
    expect(creditsLine(credits({ enabled: false, used: 5000 })).detail).toBe('Limit reached');
    expect(creditsLine(credits({ used: 5000 })).detail).toBe('Limit reached');
  });

  it('says nothing of money it was never told', () => {
    expect(row({})).toEqual({ disabled: false });
    expect(row({ credits: null })).toEqual({ disabled: false });
  });

  it('cannot be switched on for a model without fast mode, and can always be switched off', () => {
    expect(row({ model: sonnet })).toEqual({
      detail: 'Not on this model',
      description: 'Sonnet 5 has no fast mode',
      disabled: true,
    });
    expect(row({ model: sonnet, on: true })).toMatchObject({ detail: 'Not on this model', disabled: false });
  });

  it('does not refuse a model it knows nothing about', () => {
    expect(row({ model: undefined }).disabled).toBe(false);
    expect(row({ model: { value: 'claude-opus-4-1', displayName: 'claude-opus-4-1', older: true } }).disabled).toBe(false);
  });

  it('says why the CLI will not run it, but only while it is on', () => {
    const report = { state: 'off', reason: 'extra_usage_disabled' };
    expect(row({ on: true, report, credits: credits({}) }).detail).toBe('Credits off');
    expect(row({ on: false, report, credits: credits({}) }).detail).toBe('$12.40 of $50');
  });

  it('says the opt-in did not take when the CLI still asks for it with the switch on', () => {
    // The host forgets every report from the moment the switch moves until
    // the next turn's init frame, so this is never the answer to the old
    // question - it is the CLI refusing the new one.
    const report = { state: 'off', reason: 'sdk_opt_in_required' };
    expect(row({ on: true, report, credits: credits({}) })).toMatchObject({
      detail: 'Not running',
      description: 'Fast mode did not take effect in this session',
    });
    expect(row({ on: false, report, credits: credits({}) }).detail).toBe('$12.40 of $50');
  });

  it('says it is on when the CLI says so with the switch off, rather than showing money as if idle', () => {
    expect(row({ on: false, report: { state: 'on' }, credits: credits({}) })).toEqual({
      detail: 'On',
      description: 'Fast mode is on in this session',
      disabled: false,
    });
  });

  it('names a reason it has no words for rather than hiding it', () => {
    expect(row({ on: true, report: { state: 'off', reason: 'new_reason' } })).toMatchObject({
      detail: 'Not running',
      description: 'Claude Code reports it off: new_reason',
    });
  });

  it('says it is paused after a rate limit', () => {
    expect(row({ on: true, report: { state: 'cooldown' } }).detail).toBe('Paused');
  });
});

describe('an amount of usage credits', () => {
  it('is in minor units of its own currency', () => {
    expect(money(3760, 'USD')).toBe('$37.60');
    expect(money(1500, 'JPY')).toBe('¥1,500');
    expect(money(3760, null)).toBe('$37.60');
  });

  it('drops the cents of a whole amount only when asked to, for the narrow row', () => {
    expect(money(10000, 'USD', true)).toBe('$100');
    expect(money(1240, 'USD', true)).toBe('$12.40');
    expect(money(10000, 'USD')).toBe('$100.00');
  });

  it('still reads as a number with a code a formatter refuses', () => {
    expect(money(3760, 'not a code')).toBe('37.60 not a code');
  });
});

describe('the extra_usage block of the usage reply', () => {
  it('is kept only when the reply had one', () => {
    expect(extraUsageOf(null)).toEqual({});
    expect(extraUsageOf({})).toEqual({});
    expect(extraUsageOf({ extra_usage: null })).toEqual({ extraUsage: null });
  });

  it('keeps the amounts as numbers and nothing that is not one', () => {
    expect(
      extraUsageOf({
        extra_usage: { is_enabled: true, monthly_limit: 5000, used_credits: '12', utilization: 24.8, currency: 'EUR' },
      })
    ).toEqual({
      extraUsage: { enabled: true, monthlyLimit: 5000, used: null, currency: 'EUR', balance: null },
    });
  });

  it('takes the balance from the spend block in either of the shapes its amounts come in', () => {
    const withBalance = (balance: unknown) =>
      extraUsageOf({ extra_usage: { is_enabled: true }, spend: { balance } } as never).extraUsage?.balance;
    // Null on every reply measured so far (2026-12-17); read for the day it is not.
    expect(withBalance(null)).toBeNull();
    expect(withBalance({ amount_minor: 7525, currency: 'USD', exponent: 2 })).toEqual({ minor: 7525, exponent: 2 });
    expect(withBalance({ money: null, credits: { amount_minor: 7525, exponent: 2 } })).toEqual({ minor: 7525, exponent: 2 });
    expect(withBalance(75)).toBeNull();
    expect(extraUsageOf({ extra_usage: { is_enabled: true } }).extraUsage?.balance).toBeNull();
  });

  it('is part of what decides whether a new reading is worth posting', () => {
    const base: PlanLimits = { available: true, fiveHour: null, sevenDay: null, extraUsage: credits({}) };
    expect(sameLimits(base, { ...base, extraUsage: credits({}) })).toBe(true);
    expect(sameLimits(base, { ...base, extraUsage: credits({ used: 1300 }) })).toBe(false);
    expect(sameLimits(base, { ...base, extraUsage: undefined })).toBe(false);
  });
});

describe('what the stream says about fast mode', () => {
  it('is read off the init frame and the result', () => {
    expect(
      fastModeReport({
        type: 'system',
        subtype: 'init',
        fast_mode_state: 'off',
        fast_mode_disabled_reason: 'extra_usage_disabled',
      } as unknown as SDKMessage)
    ).toEqual({ state: 'off', reason: 'extra_usage_disabled' });
    expect(
      fastModeReport({ type: 'result', subtype: 'success', fast_mode_state: 'on' } as unknown as SDKMessage)
    ).toEqual({ state: 'on' });
  });

  it('is nothing on a frame that does not carry it', () => {
    expect(fastModeReport({ type: 'system', subtype: 'init' } as unknown as SDKMessage)).toBeUndefined();
    expect(
      fastModeReport({ type: 'system', subtype: 'status', fast_mode_state: 'on' } as unknown as SDKMessage)
    ).toBeUndefined();
  });
});

describe('a new tab', () => {
  it('is handed the last choice only through forNewTabs, by every writer of that key', () => {
    // The helper below is pure; what makes the promise true is that nothing
    // writes the key a new tab opens from without passing through it.
    const files = readdirSync(path.join(__dirname, '..', 'src'), { recursive: true, encoding: 'utf8' })
      .filter((name) => name.endsWith('.ts'))
      .map((name) => readFileSync(path.join(__dirname, '..', 'src', name), 'utf8'));
    const writes = files.flatMap((source) => [...source.matchAll(/update\(\s*REMEMBERED_SETTINGS_KEY,\s*([^)]*)/g)]);
    expect(writes.length).toBeGreaterThan(0);
    for (const write of writes) {
      expect(write[1]).toMatch(/^forNewTabs\(/);
    }
  });

  it('opens with fast mode off whatever the last tab had, and everything else as it was', () => {
    const last = rememberable({ ...defaultSettings(), fastMode: true, terminals: false });
    const next = forNewTabs(last);
    expect(next.fastMode).toBe(false);
    expect({ ...next, fastMode: true }).toEqual(last);
  });

  it('opens with fast mode off on a fresh install', () => {
    expect(defaultSettings().fastMode).toBe(false);
  });
});
