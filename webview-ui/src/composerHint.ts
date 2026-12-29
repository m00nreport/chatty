/**
 * What the empty box says.
 *
 * This used to be two jobs. Plan mode was a checked row inside the Settings
 * drop-up and nothing else, so the one switch deciding whether the next
 * message builds or plans was invisible at the moment it mattered - and it
 * changes without being touched, since it clears itself when a plan is agreed.
 * So the placeholder said it while the box was empty, and a pill in the
 * controls row said it the rest of the time.
 *
 * The pill is gone and so is that second job: plan mode is a rung of the
 * permission picker now (`src/permissionChoice.ts`), which sits in the
 * controls row already, carries its own colour, and reads "Plan mode" whether
 * or not anything is typed. That is strictly better than the pill was - it is
 * the CONTROL rather than a second indicator beside it, so there is no way for
 * the two to disagree, which is the failure this file was written for.
 *
 * What is left is the placeholder alone, and two decisions inside it:
 * steering wins the line while a turn is running, and otherwise the suggested
 * next message, when there is one, wins over the plain invitation and plan
 * mode. The suggestion arrives already gated (`composerSuggestion`), so it
 * is absent while a turn runs and the order cannot be got wrong.
 *
 * Two shapes were rejected and should stay rejected: recolouring the
 * composer's border, which is the focus ring and already means something, and
 * a banner above the composer, where the plan, the activity strip and the
 * permission asks already compete.
 */

export const ASK = 'Ask Claude anything...';
export const STEER = 'Send Claude a course correction...';
export const PLAN = 'Plan mode - describe what to build';
/** Under an opening screen whose own button comes first. */
export const FIRST = {
  signIn: 'Sign in above, then ask Claude anything',
  install: 'Install Claude Code above, then ask Claude anything',
} as const;

export function composerHint(state: {
  planFirst: boolean;
  /** A turn is in flight, so this message steers rather than starts. */
  busy: boolean;
  /** What the person will probably type next, greyed in for Tab or Right. */
  suggestion?: string;
  /**
   * What has to happen before a message can go anywhere. Said and not
   * enforced: the box still takes one, because "not signed in" is what the CLI
   * answered a moment ago and not a thing to lock somebody out over.
   */
  missing?: keyof typeof FIRST;
}): { placeholder: string } {
  if (state.missing) {
    return { placeholder: FIRST[state.missing] };
  }
  // Steering wins while a turn is running: what this message does to the turn
  // in flight is the more immediate fact, and plan mode applies to the turn
  // after it. Nothing is lost by that any more - the picker says plan mode is
  // on the whole time, in both states.
  if (state.busy) {
    return { placeholder: STEER };
  }
  return { placeholder: state.suggestion ?? (state.planFirst ? PLAN : ASK) };
}
