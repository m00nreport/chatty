/**
 * The warning that the Claude sign-in this panel runs on is about to end.
 *
 * From CLI 2.1.318 a `result` can carry `credential_expires_at`: when the
 * refresh chain of a claude.ai login runs out. It is the CLI's own statement in
 * the stream, so reading it reads no credentials. Until then the panel could
 * only say so once a turn had already failed on it (`SIGNED_OUT_MESSAGE`).
 *
 * The date is not exact: the server's own or else a 30-day estimate, and the
 * real end can be up to three days earlier. So the warning counts to that
 * earliest end rather than to the date, which is why it comes up eight days
 * before the date, says "could" and stops counting at the last day.
 *
 * Nothing here imports `vscode` or the SDK.
 */

/** Holds the date a warning was dismissed for. See `survivesReload.ts`. */
export const SIGN_IN_ENDING_DISMISSED_KEY = 'claudeCodeCompanion.signInEndingDismissed';

const DAY_MS = 24 * 60 * 60 * 1000;
/** How far before its date a sign-in can really end, by the SDK's doc. */
const IMPRECISION_MS = 3 * DAY_MS;
const WARN_WITHIN_DAYS = 5;

export type SignInEnding = {
  /** The date as the CLI wrote it, which is what a dismissal is kept against. */
  endsAt: string;
  text: string;
};

/**
 * Whether this date is the sign-in a warning was dismissed for, so that the
 * dismissal lasts exactly as long as that sign-in.
 *
 * Not string equality. The SDK's doc says renewing does not move the date;
 * whether it ever does is not measured, and a warning coming back after Dismiss is the failure that costs. A new sign-in lands weeks
 * later, so the date's own imprecision is slack enough to tell them apart.
 */
function isDismissed(at: number, dismissed: string | undefined): boolean {
  return dismissed !== undefined && at <= Date.parse(dismissed) + IMPRECISION_MS;
}

/**
 * The warning a date calls for, or undefined for none: further off than the
 * window, already dismissed, or not a date at all.
 */
export function signInEnding(
  endsAt: string,
  now: number,
  dismissed: string | undefined
): SignInEnding | undefined {
  const at = Date.parse(endsAt);
  if (Number.isNaN(at) || isDismissed(at, dismissed)) {
    return undefined;
  }
  const days = Math.ceil((at - IMPRECISION_MS - now) / DAY_MS);
  if (days > WARN_WITHIN_DAYS) {
    return undefined;
  }
  // A date in the past stays "about to end" rather than "has ended": the CLI
  // says such a login has probably ended, not that it has. One that really has
  // is the red banner's to say, off the CLI's own tag.
  const when = days > 1 ? `could end in about ${days} days` : 'is about to end';
  return {
    endsAt,
    text: `Your Claude sign-in ${when}. Sign in again now so it does not stop your work.`,
  };
}
