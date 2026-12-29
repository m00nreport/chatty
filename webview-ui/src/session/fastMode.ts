import type { ExtraUsage, FastModeReport, ModelChoice } from '../../../src/types';

/**
 * What the Fast mode switch says on its row, from three things the host
 * reads and nothing the panel works out for itself:
 *
 * - the model's catalogue entry, whose `supportsFastMode` comes from
 *   `supportedModels()`;
 * - what the CLI last said, `fast_mode_state` and its reason, off the stream;
 * - the account's usage credits, `extra_usage` and `spend.balance` on the
 *   usage reply the plan pill already polls. Fast mode is paid from them: the
 *   row says what is left when the reply carries a balance, and what was
 *   spent against the month's cap when it does not.
 *
 * Money rather than a percentage on the row, proposed and agreed with the
 * owner on 2026-12-17: what is spent is dollars, and an account with no
 * monthly cap has no percentage at all.
 */
export type FastModeRow = {
  /** Right-aligned on the row, readable with the menu open and nothing pointed at. */
  detail?: string;
  /** The menu's footer line while the row is highlighted, when there is more to say than the label's own. */
  description?: string;
  /**
   * The row cannot be switched ON. Never set while it is on: turning it off
   * has to stay possible whatever the reason it no longer runs.
   */
  disabled: boolean;
};

export type FastModeInput = {
  on: boolean;
  report: FastModeReport | undefined;
  credits: ExtraUsage | null | undefined;
  /** The selected model's catalogue entry, or undefined when the catalogue does not list it. */
  model: ModelChoice | undefined;
};

/**
 * Why the CLI will not serve fast mode, by its own reason code
 * (`FastModeDisabledReason` in the SDK's typings), short for the row and
 * whole for the footer.
 *
 * `sdk_opt_in_required` is here because the row only reads a reason while
 * the switch is ON, and the host forgets every report from the moment the
 * switch moves until the next turn's init frame - so seeing it then means
 * the opt-in really did not take. `pending` is left out: the CLI is still
 * checking, and the next frame settles it.
 */
const BLOCKED: Record<string, { short: string; long: string }> = {
  extra_usage_disabled: { short: 'Credits off', long: 'Usage credits are off for this account' },
  free: { short: 'Paid plans only', long: 'Fast mode needs a paid plan' },
  network_error: { short: 'Unreachable', long: 'Claude Code could not check fast mode' },
  not_first_party: { short: 'Not available', long: 'Not available with this sign-in or provider' },
  disabled_by_env: { short: 'Turned off', long: 'CLAUDE_CODE_DISABLE_FAST_MODE is set' },
  model_not_allowed: { short: 'Not allowed', long: 'This model is not allowed for your organization' },
  sdk_opt_in_required: { short: 'Not running', long: 'Fast mode did not take effect in this session' },
};

const QUIET = new Set(['pending']);

export function fastModeRow({ on, report, credits, model }: FastModeInput): FastModeRow {
  // An older model the CLI does not list says nothing either way, so it is
  // not refused here; the CLI's own reason arrives if it cannot run.
  if (model && !model.older && model.supportsFastMode !== true) {
    // The model's own name in the footer only: on the row it would be
    // "Default model" as often as a real name, and the row's width is short.
    return {
      detail: 'Not on this model',
      description: `${model.displayName} has no fast mode`,
      disabled: !on,
    };
  }
  if (on && report?.state === 'cooldown') {
    return { detail: 'Paused', description: 'Paused after a rate limit, resumes by itself', disabled: false };
  }
  if (on && report?.state === 'off' && report.reason && !QUIET.has(report.reason)) {
    const blocked = BLOCKED[report.reason] ?? {
      short: 'Not running',
      long: `Claude Code reports it off: ${report.reason}`,
    };
    return { detail: blocked.short, description: blocked.long, disabled: false };
  }
  // The switch off and the CLI saying on: something other than this switch
  // turned it on. Measured 2026-12-17 that a settings file does not - an SDK
  // session stays at `sdk_opt_in_required` with `fastMode: true` in a
  // project's settings - so this is a backstop, but a cheap one: the row
  // must never say a figure as though fast mode were idle while it spends.
  if (!on && report?.state === 'on') {
    return { detail: 'On', description: 'Fast mode is on in this session', disabled: false };
  }
  return { ...creditsLine(credits), disabled: false };
}

/**
 * The money, as the row and its footer say it. Nothing when nothing was read.
 *
 * **Without a balance it is the monthly spend limit, and the words say so.**
 * Measured 2026-12-17 with credits switched on: the CLI's reply carries the
 * monthly limit and what was used of it, and `spend.balance` can be null while
 * claude.ai shows a purchased balance below the cap. The first version read the
 * cap as a balance and printed more than the account could spend. So the row
 * shows spent-of-cap, as claude.ai's own "Monthly spend limit" line does, and
 * the tooltip says where the balance is.
 *
 * **With a balance, what is left is the smaller of the two**: credits are
 * spent past the plan's limits up to the cap, so neither the balance nor the
 * room under the cap alone is what can still be spent.
 */
export function creditsLine(credits: ExtraUsage | null | undefined): Omit<FastModeRow, 'disabled'> {
  if (!credits) {
    return {};
  }
  const { enabled, monthlyLimit: limit, used, currency } = credits;
  const capped = limit !== null && used !== null;
  const ofCap = () => `Spend limit: ${money(used ?? 0, currency)} of ${money(limit ?? 0, currency)} this month`;
  if (capped && used >= limit) {
    return { detail: 'Limit reached', description: ofCap() };
  }
  if (!enabled) {
    const off = BLOCKED.extra_usage_disabled;
    return { detail: off.short, description: off.long };
  }
  if (credits.balance) {
    const balance = credits.balance.minor / 10 ** credits.balance.exponent;
    const room = capped ? Math.max(0, major(limit - used, currency)) : Infinity;
    return {
      detail: `${formatMajor(Math.min(balance, room), currency, true)} left`,
      description: capped
        ? `${formatMajor(balance, currency)} in credits, ${money(used, currency, true)} of ${money(limit, currency, true)} limit used`
        : `${formatMajor(balance, currency)} in credits, no spend limit`,
    };
  }
  if (capped) {
    return { detail: `${money(used, currency, true)} of ${money(limit, currency, true)}`, description: ofCap() };
  }
  if (used !== null) {
    return {
      detail: `${money(used, currency, true)} spent`,
      description: `${money(used, currency)} spent this month, no spend limit`,
    };
  }
  return { detail: 'Credits on' };
}

/**
 * An amount in MINOR units, as the CLI sends it, in the currency's own form.
 *
 * English formatting, like the cost on the bar beside it (`$0.84`). The
 * currency's own number of minor digits, so a currency without cents is not
 * divided by a hundred. No currency named is read as USD: the SDK's typings
 * give cents for USD as the example, and the usage reply's `spend` block
 * said USD on the one account measured.
 *
 * `short` drops the cents from a whole amount, for the row: "$0 of $100" is
 * how claude.ai writes the same line, and the row's detail is narrow.
 */
export function money(minor: number, currency: string | null, short = false): string {
  return formatMajor(major(minor, currency), currency, short);
}

/** Minor units to whole ones, by the currency's own number of minor digits. */
function major(minor: number, currency: string | null): number {
  try {
    const digits =
      new Intl.NumberFormat('en-US', { style: 'currency', currency: currency ?? 'USD' }).resolvedOptions()
        .maximumFractionDigits ?? 2;
    return minor / 10 ** digits;
  } catch {
    return minor / 100;
  }
}

/** An amount in whole units of its currency, as `money` prints it. */
function formatMajor(amount: number, currency: string | null, short = false): string {
  const code = currency ?? 'USD';
  try {
    const whole = short && Number.isInteger(amount);
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: code,
      ...(whole ? { maximumFractionDigits: 0 } : {}),
    }).format(amount);
  } catch {
    // A code Intl does not know. Still a number with its code, not nothing.
    return `${amount.toFixed(2)} ${code}`;
  }
}
