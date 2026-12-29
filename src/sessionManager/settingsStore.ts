/**
 * What a session is set to before anyone has touched it, and how a remembered
 * set of switches is folded back over it.
 *
 * Its own file because the defaults are an argument rather than a value: every
 * one of them carries the reason it is not the other way round, and that reads
 * badly wedged between the methods that push a change to a running query.
 */

import { TOGGLES } from '../types';
import type { SessionSettings } from '../types';

/** A fresh set of settings, as a session that has never been configured starts. */
export function defaultSettings(): SessionSettings {
  return {
    model: 'default',
    // Nothing, so a fresh install writes exactly what a plain CLI session
    // does. The styles are opt-in because they are a real change of voice.
    outputStyle: 'default',
    // Above what the CLI picks by itself, which is 'medium' on the 5.5 and 5.6
    // models (measured 2026-12-21 on 2.1.354). Kept on purpose, by the owner's
    // decision that day.
    effort: 'high',
    // The owner's decision of 2026-12-29, and what Claude Code itself starts
    // in since 2.1.283: a model checks each action and stops the risky ones,
    // so work goes on without a card for every command. Where auto mode is not
    // to be had the session runs in 'acceptEdits' (`askForAuto`). It reaches
    // new installs only: `modeFromBeforeAuto` keeps everybody else on theirs.
    permissionMode: 'auto',
    // Steering is the CLI's own default and the one worth having: a message
    // sent mid-turn lands at the next tool boundary rather than after it.
    sendMode: 'steer',
    // Nothing, so the CLI compacts where it would on its own. An earlier
    // window costs less and forgets sooner, and only the user can weigh the
    // second half - see COMPACT_WINDOWS.
    compactWindow: 'auto',
    liveView: 'one',
    // Off: most work does not need a plan agreed first, and a panel that
    // refuses to touch anything until it is asked would be answering a
    // question nobody put.
    planFirst: false,
    // All four on by default: the live strip and the plan are what this panel
    // was built for, and a number nobody asked to see is still worth seeing -
    // both of these are one flick away from gone, and the flick is remembered.
    showActivity: true,
    planning: true,
    showCost: true,
    showTokens: true,
    // On, and the one figure here that earns it: it is what says when a
    // conversation has to end, and the token total beside it cannot answer
    // that - it is cumulative, counts subagents, and climbs straight through
    // a compaction. Off is not silent either; the pill still shows itself once
    // the number is worth acting on.
    showContext: true,
    // Off, unlike cost and tokens - and unlike `showContext` above, which
    // still draws itself once the window is worth acting on. This one obeys
    // the switch absolutely (2026-08-28), so off really is a bar without it:
    // a rate-limit window refills on its own schedule, and the two lines the
    // transcript already carries - close to the limit, and limit reached -
    // are where that actually needs saying.
    showPlanLimits: false,
    // Off, unlike the four above, and for the opposite reason: a transcript
    // that opens every run of tool calls is mostly tool calls, and the answer
    // is what most sessions are read for. On is for watching the work.
    expandTools: false,
    // On: asked for by the owner as the way he wants to read a working
    // session, and the Claude desktop app's own default shape.
    workWindow: true,
    // Off, and the only default here decided by something outside the panel:
    // dictation is billed by the minute to the user's own Deepgram key.
    microphone: false,
    // On, unlike the microphone above, and for a different reason: this spends
    // no money. It is NOT that it grants no new capability, which is what
    // this comment used to claim and is not true - a session can already read
    // the folder and the output of commands it runs ITSELF, but it cannot
    // otherwise see what another shell has printed, and that is a source
    // rather than a rewording of one. Corrected 2026-08-29 out of a security
    // review, which raised the reach and then dropped it: the terminals are
    // the user's own, in the user's own window, going to the session the user
    // opened there, and the switch's tooltip says so including the caveat. It
    // is a disclosed source, not a hidden one - but it IS a source, and a
    // comment that says otherwise is the one a later reader trusts.
    //
    // On rather than off because the feature's value is Claude finding out
    // about a running server before starting a second one, and a switch that
    // has to be discovered first cannot do that.
    terminals: true,
    // Off: it is paid from usage credits, at a surcharge. Every new tab starts
    // here again whatever the last one had - see `forNewTabs`.
    fastMode: false,
    // On, for the reason `terminals` is: the tool earns its place by being
    // reached for instead of opening a folder, which it cannot do while off.
    filePreviews: true,
    // On, so the two controls are there to be found. Off hides them only
    // while they are OFF: a machine that is offered, or a session that is
    // on claude.ai, stays on screen whatever this says. A setting able to
    // hide the fact that this window is answerable from somewhere else
    // would be a setting for hiding it from its owner.
    showRemote: true,
    // On: the strip is how two tabs on two folders are told apart, and how a
    // linked worktree announces itself at all. Somebody who does not need it
    // has to have seen it once to know that it is there to switch off.
    showPlace: true,
    // On, as it is in the terminal: a suggestion nobody wants is ignored by
    // typing, and one that has to be switched on first is never met.
    promptSuggestions: true,
    // Off, decided by the owner on 2026-11-21 once it was measured: a
    // request per running subagent every half minute, each at that
    // subagent's whole context, for a few words on its row - see the field's
    // comment in types.ts. It is also the SDK's own default. The tokens and
    // time on the row stay live without it.
    subagentProgress: false,
    // Off: both are the CLI's experiments, and an experiment is something a
    // person opts into, not something a fresh install starts in.
    codeMode: false,
    agentTeams: false,
  };
}

/**
 * Restore every switch but `planFirst`, which its caller handles because
 * turning it on has to reach the running query. Derived from TOGGLES rather
 * than listed: a switch missing from a hand-written list here is restored as
 * its default on every reload, silently, whatever was stored for it.
 */
export function restoreToggles(settings: SessionSettings, next: Partial<SessionSettings>): void {
  for (const toggle of TOGGLES) {
    if (toggle !== 'planFirst' && typeof next[toggle] === 'boolean') {
      settings[toggle] = next[toggle] as boolean;
    }
  }
  // Tool call chain and Compact work exclude each other since 0.8.4, and a
  // setting stored before then can have both on - the menu would draw both
  // switches on while Compact work did nothing. Tool call chain wins, as it
  // always did on screen (App.tsx draws the window only without it).
  if (settings.expandTools && settings.workWindow) {
    settings.workWindow = false;
  }
}
