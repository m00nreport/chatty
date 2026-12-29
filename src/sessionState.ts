/**
 * The decisions a session panel makes, with nothing from `vscode` in them.
 *
 * A panel needs a real window to exist, so anything left inside it cannot be
 * tested without launching VS Code. Pulling the decisions out here is what
 * makes them checkable at all - the same reason `filePaths.ts` imports nothing
 * from the editor either.
 */
import { IMAGE_MEDIA_TYPES, MAX_ATTACHMENT_BYTES, TOGGLES } from './types';
import { replyTitle } from './replyQuote';
import type {
  ContextUsage,
  ExtraUsage,
  HostToWebviewMessage,
  ImageAttachment,
  PlanLimits,
  PlanLimitWindow,
  SendMode,
  SendPriority,
  SessionSettings,
  Toggle,
} from './types';

/** Longest tab title derived from a user's first message. */
export const TITLE_MAX_LENGTH = 30;

/**
 * Name the tab after what the session is about, the way a session list reads.
 * `undefined` means leave the title alone - there was nothing to name it with.
 */
export function titleFromMessage(text: string): string | undefined {
  // A reply is named by its question, not by the quote it opens with.
  const firstLine = replyTitle(text.trim()).trim().split('\n')[0]?.trim() ?? '';
  if (!firstLine) {
    return undefined;
  }
  return elide(firstLine);
}

/**
 * Cut a title down to what a tab bar can show.
 *
 * One helper because there were two copies of this expression, and the panel's
 * copy ran over the output of this file's - eliding an already elided string,
 * which is harmless only for as long as the two agree on the length.
 */
function elide(title: string): string {
  return title.length > TITLE_MAX_LENGTH
    ? `${title.slice(0, TITLE_MAX_LENGTH).trimEnd()}...`
    : title;
}

/**
 * Who is allowed to name this tab, and whose title it may take.
 *
 * A tab is named twice: by the line the user typed, at once, and a moment
 * later by the title Claude Code writes for the session, which the panel
 * reads back off the transcript (`cliTitle.ts`). Anything can happen in
 * between - a rename typed by hand, a resumed session putting its stored name
 * back, a `/clear` - so a title that was being waited for may be worn only if
 * the tab is still wearing what it was waiting behind, and may be READ only
 * from the conversation the tab is naming now.
 *
 * Until 2026-11-21 the second name came from a model call of the panel's own
 * and was written to the transcript, so this class also decided when a name
 * could reach the disk: a stash for one that arrived before the session had
 * an id, redeemed on the init frame. The CLI writes its own title now, so
 * there is nothing to write and the stash went with it.
 *
 * Nothing in here touches `vscode`, which is the point: the whole race is a
 * table in `test/sessionState.test.ts`, and none of it was reachable by
 * `npm test` while it lived in the panel.
 */
export class TabTitle {
  /**
   * How many times this tab has been named.
   *
   * Not a count anyone reads - it is an identity for "the name the tab is
   * wearing right now", so a slow answer can ask whether the tab is still
   * wearing what it was aimed at.
   */
  private generation = 0;
  /** True once anything has named the tab, deliberately or not. */
  private named = false;
  /** The session this tab is naming, once it has one. */
  private id: string | undefined;
  /** A name the USER typed while there was no session to write it to. */
  private typed: string | undefined;

  /**
   * Whether the tab has a name already, so the first-message namer stands
   * down. An existing conversation is locked before its name is even looked
   * up, so a lookup that misses cannot leave the door open for the next
   * message typed into it.
   */
  get locked(): boolean {
    return this.named;
  }

  /**
   * The conversation whose title this tab may take, or nothing while there is
   * none: before the first init frame, and between a `/clear` and the init
   * frame of the session that follows it. The panel's own last-known id is
   * still the OLD conversation's in that gap, and reading a title by it would
   * put the last conversation's name on the new one.
   */
  get sessionId(): string | undefined {
    return this.id;
  }

  /** Someone named the tab. Returns the text to put on it. */
  set(title: string): string {
    this.named = true;
    this.generation += 1;
    return elide(title);
  }

  /**
   * The user renamed the tab. The text to wear, and the session to write the
   * name to if the tab is showing one.
   *
   * With no session yet - a new tab, or the gap after a `/clear` - the name
   * is held, and `claimId` hands it back with the id it was waiting for. The
   * rename prompt has always said the session would be named once it had
   * started; until 2026-11-21 nothing made that true, and a name typed into a
   * new tab was gone at the next reload.
   */
  rename(title: string): { tab: string; sessionId: string | undefined } {
    const tab = this.set(title);
    this.typed = this.id === undefined ? title : undefined;
    return { tab, sessionId: this.id };
  }

  /** Hold this while a title is being waited for and hand it back to `propose`. */
  begin(): number {
    return this.generation;
  }

  /**
   * A title that was waited for came back. The text to wear, or nothing when
   * the tab was renamed, resumed or cleared in the meantime.
   */
  propose(title: string, since: number): string | undefined {
    if (this.generation !== since) {
      return undefined;
    }
    return this.set(title);
  }

  /**
   * The init frame says which session this tab is showing. Returns a name the
   * user typed before there was one, once, so it can be written under the id.
   *
   * The frame starts EVERY turn rather than only the first, and saying the
   * same id again changes nothing and hands nothing back.
   */
  claimId(sessionId: string): string | undefined {
    this.id = sessionId;
    const typed = this.typed;
    this.typed = undefined;
    return typed;
  }

  /**
   * This tab has been pointed at an EXISTING conversation. Whatever it was
   * naming before belongs to a different one.
   *
   * Moving the generation is the point: a title still being waited for was
   * for the conversation the tab just left, and with the generation unmoved
   * it would not be stale - it would land on the tab under the resumed
   * session's own name. `resume()` calls this BEFORE it awaits the lookup of
   * that name, so nothing that resolves during the read can slip in.
   */
  adopt(sessionId: string): void {
    this.id = sessionId;
    this.named = true;
    this.generation += 1;
    // A name typed into the tab before it was pointed here was for a
    // conversation that never began, not for this one.
    this.typed = undefined;
  }

  /**
   * `/clear`: the conversation the tab was named after is gone, and the next
   * message starts another one.
   *
   * Unlocked, because that next message is a first message. The id goes too:
   * the CLI moves to a NEW session id on a reset, and its init frame - which
   * follows the reset before anything else is typed - is what hands it back
   * through `claimId`. The generation moves for the same reason `adopt` moves
   * it: a title still being waited for describes the old conversation.
   */
  reset(): void {
    this.id = undefined;
    this.named = false;
    this.generation += 1;
    this.typed = undefined;
  }
}

/**
 * What is remembered between sessions: every choice the composer offers.
 *
 * The switches come in as `Toggle` rather than being listed, because listing
 * them is how this drifted before - a switch added to the menu and not to this
 * type came back on after every reload, and nothing failed to say so. Adding
 * one to `TOGGLES` now adds it here, to `rememberable()` below and to the
 * menu, in one edit.
 */
export type RememberedSettings = Pick<
  SessionSettings,
  'model' | 'effort' | 'outputStyle' | 'sendMode' | 'compactWindow' | 'permissionMode' | 'liveView' | Toggle
>;

/**
 * Where the composer's switches are kept in `globalState`: the LAST choice
 * anyone made, which is also what a new tab opens with.
 *
 * One entry, written by whichever panel changed something most recently. That
 * is right for a new tab and was wrong for every existing one, which is what
 * `SESSION_SETTINGS_KEY` in `sessionPanel/index.ts` was added to fix - read
 * its comment for the report that caused it.
 *
 * It lives here because there are two readers and they must not drift. The
 * panel writes it; `extension.ts` reads it at activation, before any panel
 * exists, to learn whether terminal collection is permitted. Until 2026-08-29
 * the literal was spelled out in both files and held together by a case in
 * `test/terminalCapture.test.ts` that ran a regex over the panel's SOURCE
 * looking for a `const SETTINGS_KEY` line - a test of a name rather than of a
 * behaviour, which would have failed on a rename while the code was perfectly
 * correct. One literal makes it unnecessary, and it was deleted with this
 * move. `src/survivesReload.ts` holds the record of what the key is for.
 */
export const REMEMBERED_SETTINGS_KEY = 'claudeCodeCompanion.sessionSettings';

/**
 * Each conversation's own choices, keyed by session id.
 *
 * Reported 2026-08-28: pick Opus in one tab, Haiku in another, reload the
 * window, and BOTH tabs came back on Haiku. With a single stored entry every
 * panel wrote it and every panel read it back, so the last choice made
 * anywhere silently re-pointed conversations that were never asked about.
 *
 * A tab is a conversation, and the model it is being held with belongs to it.
 * So this is consulted after the global one and wins where it has an answer.
 */
export const SESSION_SETTINGS_KEY = 'claudeCodeCompanion.settingsBySession';

/**
 * What to store for somebody who used the panel before Auto became the
 * default (2026-12-29), so that an update does not widen what Claude may do
 * without asking. Nothing for a new install, and nothing once a mode is stored.
 *
 * The last choice is written only when something in the menus is changed, so
 * a person who never touched them has none, and ran in "Ask for commands"
 * because it was the default. What they do have is their sessions' settings,
 * written with every new session. A new install has those too from its first
 * session on, all of them in `auto`, which is how the two are told apart.
 */
export function modeFromBeforeAuto(remembered: unknown, bySession: unknown): Partial<RememberedSettings> | undefined {
  const modeOf = (settings: unknown) => (settings as Partial<RememberedSettings> | null | undefined)?.permissionMode;
  if (modeOf(remembered)) {
    return undefined;
  }
  const sessions = bySession && typeof bySession === 'object' ? Object.values(bySession) : [];
  const usedBefore = Boolean(remembered) || sessions.some((settings) => modeOf(settings) !== 'auto');
  return usedBefore ? { ...(remembered as Partial<RememberedSettings> | undefined), permissionMode: 'acceptEdits' } : undefined;
}

/**
 * Everything the composer offers, including the permission mode.
 *
 * The permission mode is remembered like the model and the effort: the choice
 * is the user's and holds for every new tab, in any window, until they make
 * another. The README says so. This extension does not run in a folder VS Code
 * does not trust.
 */
export function rememberable(settings: SessionSettings): RememberedSettings {
  const switches = Object.fromEntries(
    TOGGLES.map((toggle) => [toggle, settings[toggle]])
  ) as Pick<SessionSettings, Toggle>;
  return {
    model: settings.model,
    effort: settings.effort,
    outputStyle: settings.outputStyle,
    sendMode: settings.sendMode,
    compactWindow: settings.compactWindow,
    permissionMode: settings.permissionMode,
    liveView: settings.liveView,
    ...switches,
  };
}

/**
 * What a NEW tab opens with: the last choice, with fast mode off.
 *
 * Fast mode is paid from usage credits, so it is turned on by a person in
 * the tab where they want it. Carried into every new tab like the other
 * switches, it would spend money in tabs nobody switched it on in, and the
 * only sign would be a figure on the menu's row. The tab that had it keeps
 * it: its own entry under the session id is written whole.
 */
export function forNewTabs<T extends Partial<RememberedSettings>>(settings: T): T {
  return { ...settings, fastMode: false };
}

/**
 * How many sessions' settings are kept.
 *
 * Every session that has ever been open in this workspace would otherwise
 * accumulate an entry forever, and the value of an old one falls off a cliff:
 * a conversation nobody has reopened in months is one whose model choice
 * nobody remembers making. Generous enough that a working set of tabs is never
 * evicted - the history list itself caps at `SESSION_HISTORY_LIMIT`, an order
 * of magnitude below this.
 */
export const REMEMBERED_SESSIONS = 200;

/** Each session's own choices, keyed by session id. Order is oldest first. */
export type SettingsBySession = Record<string, RememberedSettings>;

/**
 * Anything else kept per conversation, under the same cap and the same
 * eviction. Today: which plan the reader dismissed, so it does not come back
 * when the transcript is replayed.
 */
export type BySession<T> = Record<string, T>;

/**
 * Put one session's settings into the record, evicting the oldest if it is
 * full.
 *
 * **Why a session needs its own copy at all**, reported 2026-08-28: there was
 * one global entry, every panel wrote it and every panel read it back when the
 * window reloaded. So choosing Haiku in a new tab silently re-pointed an older
 * tab that was on Opus, and the reader only found out after the reload. A tab
 * is a conversation; the model it is being held with belongs to it.
 *
 * The global entry stays and is still what a NEW tab opens with - that half
 * was never wrong and is what makes a choice stick without being re-made every
 * time.
 *
 * Rebuilt rather than mutated so the insertion order IS the recency order:
 * re-writing an existing key moves it to the end, which is what makes the
 * eviction below take the genuinely stalest one rather than the first ever
 * written.
 */
export function rememberForSession<T>(
  stored: BySession<T> | undefined,
  sessionId: string,
  value: T,
  limit = REMEMBERED_SESSIONS
): BySession<T> {
  const entries = Object.entries(stored ?? {}).filter(([id]) => id !== sessionId);
  entries.push([sessionId, value]);
  return Object.fromEntries(entries.slice(-limit));
}

/** Drop one session's entry, for when whatever it recorded no longer applies. */
export function forgetForSession<T>(
  stored: BySession<T> | undefined,
  sessionId: string
): BySession<T> {
  return Object.fromEntries(Object.entries(stored ?? {}).filter(([id]) => id !== sessionId));
}

/**
 * One session's entry of any shape, or nothing.
 *
 * `globalState` outlives the code that wrote it, so the caller says what it
 * expects and anything else reads as absent rather than being handed back.
 */
export function valueForSession<T>(
  stored: BySession<T> | undefined,
  sessionId: string | undefined,
  looksRight: (value: unknown) => boolean
): T | undefined {
  if (!sessionId || !stored || typeof stored !== 'object') {
    return undefined;
  }
  const found = (stored as Record<string, unknown>)[sessionId];
  return looksRight(found) ? (found as T) : undefined;
}

/**
 * One session's remembered settings, or nothing.
 *
 * Nothing is the ordinary answer for a session that predates this, and the
 * caller then keeps whatever the global entry gave it - which is exactly the
 * old behaviour, so nobody's existing tabs change on the upgrade.
 */
export function settingsForSession(
  stored: SettingsBySession | undefined,
  sessionId: string | undefined
): RememberedSettings | undefined {
  return valueForSession<RememberedSettings>(
    stored,
    sessionId,
    (value) => Boolean(value) && typeof value === 'object'
  );
}

/**
 * The plan this session's reader threw away, as its signature.
 *
 * Kept because the plan is rebuilt from the TRANSCRIPT on every reopen, and a
 * dismissal is not in the transcript - so without this the pin came straight
 * back after a window reload, which is how it was reported (2026-08-28).
 */
export function dismissedPlanFor(
  stored: BySession<string> | undefined,
  sessionId: string | undefined
): string | undefined {
  return valueForSession<string>(stored, sessionId, (value) => typeof value === 'string' && value !== '');
}

/**
 * The SDK priority each send mode means. Measured 2026-08-24, all three:
 * absent and `next` both fold the message into the running turn at its next
 * tool boundary, `now` aborts that turn in milliseconds, `later` waits the
 * whole turn out.
 *
 * `steer` sends no priority rather than `next`. The two measured identically,
 * and the absent one is what the CLI does by default - so it is the value that
 * cannot drift away from the default behaviour later.
 */
export function priorityFor(mode: SendMode): SendPriority {
  switch (mode) {
    case 'interrupt':
      return 'now';
    case 'queue':
      return 'later';
    default:
      return undefined;
  }
}

/**
 * Whether this frame means a turn has BEGUN.
 *
 * Both halves of the panel used to work this out from their own outgoing
 * sends, which cannot see a turn the CLI starts by itself - and the CLI does
 * exactly that with a queued message, because it holds it until the running
 * turn is over and its result has already gone out. For those seconds the
 * activity strip was hidden and the tab showed no spinner while work was
 * plainly happening.
 *
 * Measured 2026-08-25 with `scripts/probe-turnstart.mjs`, one prompt and a
 * second queued during it:
 *
 *     25.095s  result/success        <- the panel stops here
 *     25.777s  system/init           <- and this is the turn it missed
 *     27.202s  assistant  text("DONE-TWO")
 *     27.396s  result/success
 *
 * `init` and nothing else. The same probe run against a session never sent to
 * shows `hook_started`, `hook_response` and `hook_progress` arriving at
 * pre-warm and no init at all in fifteen seconds - which is what makes this
 * safe: a frame that arrived on an idle tab would leave every one of them
 * claiming to be working.
 *
 * Shared by the host and the webview because they were both wrong in the same
 * way, and a rule written twice is a rule that drifts.
 */
export function startsTurn(message: { type?: unknown; subtype?: unknown }): boolean {
  return message.type === 'system' && message.subtype === 'init';
}

/**
 * Whether a session is working, from the outside.
 *
 * The Sessions list shows a spinner from this, so it has to follow TURNS, not
 * the session: clearing it only when the whole stream ends leaves every idle
 * session spinning until its tab is closed.
 *
 * The catch is that sending with `Interrupt` produces a result for the turn
 * being replaced, which arrives after the new turn has already started. Taken
 * at face value it stops the spinner while work is running - the same trap the
 * webview has, and the reason this is one object rather than two booleans.
 */
export class TurnTracker {
  private working = false;
  private expectingDroppedTurn = false;

  get isWorking(): boolean {
    return this.working;
  }

  /** A message went out. Returns whether the state changed. */
  send(priority?: SendPriority): boolean {
    if (this.working && priority === 'now') {
      this.expectingDroppedTurn = true;
    }
    const changed = !this.working;
    this.working = true;
    return changed;
  }

  /**
   * Stop was pressed, and the CLI has said what became of anything this panel
   * had sent behind the turn being aborted. Returns whether the state changed.
   *
   * **`queuedSurvives` is READ from the interrupt receipt, never worked out
   * here.** This used to track a `hasQueuedFollowUp` flag armed by any
   * mid-turn send and cleared only by a result frame - and that flag is a lie
   * for most of its life, because the CLI takes a steering message out of the
   * queue at the turn's next TOOL BOUNDARY and folds it into the turn that is
   * already running, long before that turn ends. From the fold onwards there
   * is nothing queued, so an abort starts no new turn, and a spinner held up
   * for the turn that is "still coming" never comes down again.
   *
   * Measured 2026-08-26, `node scripts/probe-stop-during-tool.mjs 20000 fold`:
   * the message went in at 8.0s, the model folded it at the boundary and said
   * "ACK" at 15.4s, and the interrupt at 28.0s answered `still_queued: []` with
   * no init after it. The same run through the real host pipeline
   * (`scripts/probe-panel-stop.ts`) left this tracker working with the session
   * idle - the owner's report exactly. The `tool` scenario, where no boundary
   * passes and the message really is still queued, answers `still_queued:
   * [<our uuid>]` and does start its own turn.
   *
   * Nothing to do when the abort's own result has already got here: it stopped
   * the spinner, and a message that did survive raises it again through
   * `started()`.
   */
  interrupted(queuedSurvives: boolean): boolean {
    if (!this.working) {
      return false;
    }
    if (queuedSurvives) {
      // Its turn is about to start, so the abort's result is not the end of
      // the story - the same bookkeeping `send('now')` does.
      this.expectingDroppedTurn = true;
      return false;
    }
    this.expectingDroppedTurn = false;
    this.working = false;
    return true;
  }

  /**
   * The stream says a turn has begun. Returns whether the state changed.
   *
   * Deliberately does NOT touch `expectingDroppedTurn`: interrupting starts a
   * new turn whose init arrives BEFORE the abandoned turn's result, so
   * clearing that expectation here would let the stale result stop the spinner
   * on the turn that is actually running.
   */
  started(): boolean {
    const changed = !this.working;
    this.working = true;
    return changed;
  }

  /** A turn finished. Returns whether the state changed. */
  finish(): boolean {
    if (this.expectingDroppedTurn) {
      // The turn we had abandoned, not the one now running.
      this.expectingDroppedTurn = false;
      return false;
    }
    const changed = this.working;
    this.working = false;
    return changed;
  }

  /** The session itself is over, whatever was in flight. */
  stop(): boolean {
    this.expectingDroppedTurn = false;
    const changed = this.working;
    this.working = false;
    return changed;
  }
}

/**
 * Everything posted to a webview that has not said `ready` yet, held until it
 * does.
 *
 * The trap it exists for is written on the `ready` handler in
 * `sessionPanel/index.ts`: a message posted before the webview announces
 * itself does not queue and does not fail, it simply vanishes. This repo paid
 * for that twice - once for files dropped on a session that was still opening,
 * once for the editor menu, which creates the tab and asks it a question in
 * the same breath, so the FIRST case is the broken one. Both times the answer
 * was another hold-until-open class beside the last, and the third feature to
 * post early would have needed a third.
 *
 * So the gate moved to the one place every message already goes through,
 * `postToWebview`, and the rule stopped being something a caller has to know:
 * post whenever there is something to say, and it arrives.
 *
 * ## Why this is not a plain array
 *
 * Replaying the backlog message by message is NOT the same as never having
 * lost it, and the difference is measured rather than assumed. Several frames
 * land in the same task - `App.tsx` says so on the token handler, which was
 * written after a ref one render behind wiped a figure - so React folds them
 * into one render. The reducer still runs per message, but a field consumed by
 * an EFFECT reading the latest value is read once: two `prefill` frames in one
 * task append the second text and drop the first.
 *
 * `fold` below is that list, and it is short by construction - a type belongs
 * in it only when the panel appends what arrives instead of replacing it. The
 * two that do are exactly the two the deleted classes covered, and they merge
 * the way the webview would have merged them had it been listening. Its third
 * entry answers a different question and says so on itself.
 */
export class PendingUntilListening {
  private waiting: HostToWebviewMessage[] = [];
  private listening = false;

  /**
   * The webview is listening. Everything held comes back, oldest first, and
   * only once - a second `ready` after a re-mount must not re-deliver a file.
   */
  open(): HostToWebviewMessage[] {
    this.listening = true;
    const waiting = this.waiting;
    this.waiting = [];
    return waiting;
  }

  /**
   * Whether to post this now. `false` means it was stored and comes back from
   * `open()`, which is the only other way it can be delivered.
   */
  offer(message: HostToWebviewMessage): boolean {
    if (this.listening) {
      return true;
    }
    // Not held at all: a page not yet listening has queued no motion to
    // settle, and delivered once it is - visible by then - it would finish
    // the opening's own entrances in its first frame (found in the release
    // review, 2026-11-30).
    if (message.type === 'hidden') {
      return false;
    }
    // Into the newest one of its own type wherever that is, rather than the
    // tail: an ask, a drop and a second ask must still join the first ask,
    // which is what two asks with nothing between them would have done.
    for (let at = this.waiting.length - 1; at >= 0; at -= 1) {
      const held = this.waiting[at];
      if (held.type !== message.type) {
        continue;
      }
      const merged = fold(held, message);
      if (merged) {
        this.waiting[at] = merged;
        return false;
      }
      // Same type and no fold for it: the newer one is the answer and both go,
      // so nothing older can be a better match either.
      break;
    }
    this.waiting = [...this.waiting, message];
    return false;
  }
}

/**
 * Two held messages of one type as the panel would have taken them separately,
 * or nothing when that type has no such answer and both must be delivered.
 *
 * The two APPENDING entries are the ones this exists for: `prefill` is glued
 * onto the draft by `draftWithAppended` and `attachPaths` becomes chips added
 * to the ones already there, so a replay that loses one loses a question or a
 * file. That is the whole test for joining this list.
 *
 * The third entry goes the other way and is here for size rather than for
 * correctness, which is worth keeping straight: `activeFile` REPLACES, so the
 * newest is already the whole answer.
 *
 * Every other type is delivered twice, which is right by default. A status, a
 * settings frame, an error: keeping only the newest is what the panel does
 * with them anyway, and inventing a merge for one that turns out to append is
 * the bug this file is about.
 */
function fold(
  held: HostToWebviewMessage,
  next: HostToWebviewMessage
): HostToWebviewMessage | undefined {
  if (held.type === 'prefill' && next.type === 'prefill') {
    // `draftWithAppended`'s own rule, so that joining here and appending there
    // cannot disagree: nothing to append to means no separator.
    return { type: 'prefill', text: held.text ? `${held.text} ${next.text}` : next.text };
  }
  if (held.type === 'attachPaths' && next.type === 'attachPaths') {
    return { type: 'attachPaths', paths: [...held.paths, ...next.paths] };
  }
  if (held.type === 'activeFile' && next.type === 'activeFile') {
    // The one producer here with no bound on how many it can make. The editor
    // watch posts one of these per selection change for as long as nothing is
    // listening, so a webview that never mounts - a stale `webview-dist`, the
    // failure this repo has daily - would otherwise grow the queue for the
    // life of the window. Safe to drop the older ones on two counts rather
    // than one: the panel replaces on this type, and the `ready` arm posts
    // `this.activeFile` itself a moment after the flush, so the backlog was
    // saying what the handler is about to say again.
    return next;
  }
  return undefined;
}

/**
 * Which session a drop belongs to. Dropped on a row, that row; dropped on the
 * empty space below them, the first open session - it is the one just revealed
 * by clicking, so it is the one being looked at. With none open there is
 * nowhere to put it and the caller has to make one.
 */
export function chooseDropTarget<T>(target: T | undefined, open: readonly T[]): T | undefined {
  return target ?? open[0];
}

/**
 * The model the picker should show, given what the CLI says it is running.
 *
 * The bar used to show what the panel had ASKED for, which is not the same
 * thing. The model can change by routes the panel never sees - a `/model`
 * slash command in the conversation, a resumed session carrying its own
 * choice, a CLI-side default - and after any of those the picker states
 * something that is simply not true.
 *
 * Every `init` frame reports the model, and `init` arrives ahead of every
 * turn, so the stream is the one source that cannot drift. Returns `undefined`
 * when there is nothing to change.
 */
export function reconcileModel(
  current: string,
  reported: string | undefined,
  models: { value: string; resolvedModel?: string }[]
): string | undefined {
  if (!reported) {
    return undefined;
  }
  // `default` is a standing instruction to follow the account, not a claim
  // about which model that is - and the menu already names the resolved one
  // underneath it. Rewriting it to a concrete id would throw the instruction
  // away the first time a turn ran.
  if (current === 'default') {
    return undefined;
  }
  if (current === reported) {
    return undefined;
  }
  // An id and an alias for the same model are not a disagreement. Without this
  // a session picked as `sonnet` would be rewritten to the wire id on its
  // first turn, and the menu would stop matching any row it offers.
  const chosen = models.find((model) => model.value === current);
  if (chosen?.resolvedModel === reported) {
    return undefined;
  }
  // With no list there is no way to tell an alias from a real disagreement,
  // and guessing wrong here makes the picker flap on every turn.
  if (models.length === 0) {
    return undefined;
  }
  // Prefer the row the user could have picked, so the menu shows a name
  // rather than a wire id.
  return modelRowFor(models, reported)?.value ?? reported;
}

/**
 * The catalogue row a wire id or an alias names - the one lookup for anything
 * that puts a NAME on a model.
 *
 * Never the `default` row on a `resolvedModel` match. Measured 2026-10-03 with
 * `supportedModels()`: the CLI lists `default` FIRST and gives it the
 * resolvedModel of a real row (`default` and `opus` both claude-opus-5-5, the
 * second called "Opus 5.5"). A first-match find stopped on "Default (recommended)"
 * for every workflow agent on the default model, and put a picker that had
 * been on `sonnet` onto `default` - a standing instruction, never reconciled
 * again - after a `/model opus`.
 *
 * An exact `value` first, so an alias (`sonnet`) names its own row. The
 * default row only as the last resort, for a model no other row lists - a name
 * the menu offers beats a bare wire id that matches nothing in it.
 */
/**
 * What to CALL a model: its row's name, unless the only row naming it is
 * `default` - "Default (recommended)" is a choice, not a model, and is the
 * very label this exists to keep off a workflow row. Nothing then, and the
 * caller shows the wire id.
 */
export function modelNameFor(
  models: readonly { value: string; resolvedModel?: string; displayName: string }[],
  model: string
): string | undefined {
  const row = modelRowFor(models, model);
  return row && row.value !== 'default' ? row.displayName : undefined;
}

export function modelRowFor<T extends { value: string; resolvedModel?: string }>(
  models: readonly T[],
  model: string
): T | undefined {
  return (
    models.find((row) => row.value === model) ??
    models.find((row) => row.value !== 'default' && row.resolvedModel === model) ??
    models.find((row) => row.resolvedModel === model)
  );
}

/**
 * Whether the effort picker belongs on the bar, given what is known so far.
 *
 * Three states rather than two, and that is the whole point: the catalogue
 * arrives a moment after the panel does, and until it lands nothing here is
 * known. The old answer defaulted to "yes" while unknown, so the picker drew
 * itself confidently and then vanished when the list said Haiku has no effort
 * levels - a control that appears and disappears on every reload.
 *
 * Measured 2026-08-24: Opus, Fable and Sonnet report all five levels, and
 * Haiku reports `supportsEffort` unset with no levels at all.
 */
export type EffortSlot = 'unknown' | 'hidden' | 'shown';

export function effortSlot(
  models: { value: string; supportsEffort?: boolean; older?: boolean }[],
  chosen: string,
  catalogueKnown: boolean
): EffortSlot {
  if (!catalogueKnown) {
    return 'unknown';
  }
  const current = models.find((model) => model.value === chosen);
  // A model the catalogue does not list still runs - an older id, typed in by
  // hand. Nothing says it has no effort levels, so it keeps the picker.
  if (!current) {
    return 'shown';
  }
  // The same fact in the other shape, and missing it undid the rule above.
  // `modelChoices` appends the configured older ids to the catalogue rather
  // than leaving them out of it, marked `older` and carrying no
  // supportsEffort - because the CLI never told us, which is why that setting
  // exists. Being present was then enough to be read as "reports no levels".
  // An explicit `false` from the catalogue still wins: `older` means nobody
  // checked, not that we know better.
  if (current.older && current.supportsEffort === undefined) {
    return 'shown';
  }
  return current.supportsEffort === true ? 'shown' : 'hidden';
}

/**
 * The legacy model ids worth offering beside the CLI's own catalogue.
 *
 * Empty when there is no catalogue yet, and that is the point rather than a
 * detail. These ids are OURS - a configured list of older models the CLI does
 * not advertise but does run - so appending them to nothing produces a list
 * that is not empty and not a catalogue either. The bar then reads it as
 * "answered", drops its placeholder, fails to find the real model among the
 * legacy ids, and falls back to showing a raw id with a picker beside it.
 *
 * Measured 2026-08-25: that is exactly what a reload showed while an older
 * session was still loading, because `olderModels` ships a non-empty default.
 */
export function legacyModels(listed: { value: string }[], configured: string[]): string[] {
  if (listed.length === 0) {
    return [];
  }
  const known = new Set(listed.map((model) => model.value));
  const kept: string[] = [];
  for (const entry of configured) {
    if (typeof entry !== 'string') {
      continue;
    }
    const value = entry.trim();
    if (value === '' || known.has(value)) {
      continue;
    }
    known.add(value);
    kept.push(value);
  }
  return kept;
}

/**
 * How long a plan-limits reading stays good enough to reuse, in milliseconds.
 *
 * The windows this guards are a 5-hour one and a weekly one, so they move
 * slowly, and the request behind them reaches the claude.ai usage endpoint
 * rather than anything local - 2.2s when measured by
 * `scripts/probe-plan-limits-warm.mjs`. A minute is therefore generous: it
 * exists to stop a burst, not to pace the refresh, which the caller's own
 * interval does.
 */
export const LIMITS_QUIET_MS = 60_000;

/**
 * The quiet for opening the Settings menu, where the Fast mode row shows the
 * month's usage credits. Asked for 2026-12-18: the figures should be fresh
 * when the menu opens, not up to a minute old. Short, because it only stops a
 * menu flicked open and shut: the request is 2ms when the CLI answers from its
 * snapshot and 30-420ms when it asks the endpoint (`LIVE_FIGURES_MS`), and a
 * snapshot answer can leave the credits out, so what shows may be the kept ones.
 */
export const LIMITS_ON_OPEN_QUIET_MS = 5_000;

/**
 * Whether two readings of the plan windows say the same thing.
 *
 * The live tick asks every four seconds while a turn runs and gets a fresh
 * OBJECT every time, so posting whatever comes back means a new panel state
 * and a full re-render for a pair of numbers that move on the order of hours -
 * and a `globalState` write, which is disk-backed, seventy-odd times over a
 * five-minute turn where the slow watch did it once.
 */
export function sameLimits(a: PlanLimits | undefined, b: PlanLimits): boolean {
  if (!a || a.available !== b.available) {
    return false;
  }
  const sameWindow = (left: PlanLimitWindow | null, right: PlanLimitWindow | null): boolean =>
    left === right ||
    (!!left && !!right && left.utilization === right.utilization && left.resetsAt === right.resetsAt);
  return (
    sameWindow(a.fiveHour, b.fiveHour) &&
    sameWindow(a.sevenDay, b.sevenDay) &&
    sameExtraUsage(a.extraUsage, b.extraUsage)
  );
}

/** Whether two readings of usage credits say the same thing, field by field. */
function sameExtraUsage(a: ExtraUsage | null | undefined, b: ExtraUsage | null | undefined): boolean {
  if (!a || !b) {
    return a === b;
  }
  return (
    a.enabled === b.enabled &&
    a.monthlyLimit === b.monthlyLimit &&
    a.used === b.used &&
    a.currency === b.currency &&
    a.balance?.minor === b.balance?.minor &&
    a.balance?.exponent === b.balance?.exponent
  );
}

/**
 * Whether two readings of the context window say the same thing.
 *
 * Same reason as `sameLimits`, one cadence faster. Measured over one turn by
 * `scripts/probe-live-figures.mjs`, the figure moved on 3 of 16 readings: the
 * other 13 would each have re-rendered the panel to redraw the number already
 * on it.
 *
 * `used`, `max` and `source` settle it - the percentage is derived from the
 * first two, the category breakdown behind the tooltip cannot move while they
 * do not, and the tooltip names `source`: a window that kept its size but
 * changed hands (Auto's 1M, then 1M chosen in Settings) is a new sentence.
 */
export function sameContextUsage(a: ContextUsage | undefined, b: ContextUsage): boolean {
  return !!a && a.used === b.used && a.max === b.max && a.source === b.source;
}

/**
 * A reading taken before the CLI's first turn, with only what that turn cannot
 * change. Claude Code settles its own Auto at the turn's `system/init`, so
 * until then an Auto-family `source` is provisional: measured 2026-12-03, a
 * reopened 284K conversation read 1M / Auto and then 400K after the first
 * message. A window set explicitly (`settings`, `env`) is final and keeps its
 * line; the rest makes no claim until a turn's reading arrives.
 */
export function preTurnReading(usage: ContextUsage): ContextUsage {
  if (usage.source === undefined || usage.source === 'settings' || usage.source === 'env') {
    return usage;
  }
  const reading = { ...usage };
  delete reading.source;
  return reading;
}

/**
 * Whether the plan's rate-limit windows are worth asking for again.
 *
 * Three callers share this and none may spam: a tab becoming visible, which
 * fires on every flick between tabs, a timer that ticks only while the panel
 * is on screen, and the Settings menu opening (`LIMITS_ON_OPEN_QUIET_MS`).
 * Without a throttle the first of those alone turns alt-tabbing into a
 * request per keystroke.
 *
 * Undefined - never asked - is always yes. So is anything unusable, and so is
 * a stamp in the FUTURE: a machine that slept or a clock corrected between
 * two readings would otherwise pin the pill for the life of the tab, which is
 * a worse failure than one extra request.
 */
export function shouldRefreshLimits(
  lastAskedAt: number | undefined,
  now: number,
  quietMs: number = LIMITS_QUIET_MS
): boolean {
  if (typeof lastAskedAt !== 'number' || !Number.isFinite(lastAskedAt) || lastAskedAt < 0) {
    return true;
  }
  const since = now - lastAskedAt;
  if (since < 0) {
    return true;
  }
  return since >= quietMs;
}

/**
 * `next`, with the usage credits of `previous` when `next` says nothing
 * about them.
 *
 * Measured 2026-12-18 (`scripts/probe-rate-limit-frame.mjs`): a usage reply
 * after a turn can come back with the windows alone, answered from the CLI's
 * own cache - its reset in another date format - and the Fast mode row went
 * blank until a full reply came. A field the reply left out is no answer,
 * so it does not wipe one; `null` is an answer and is taken.
 */
export function withKnownCredits(next: PlanLimits, previous: PlanLimits | undefined): PlanLimits {
  // A reading plan limits do not apply to (an API key, Bedrock, Vertex, a
  // sign-out) has no credits of its own, and the last ones were not its.
  if (!next.available || next.extraUsage !== undefined || previous?.extraUsage === undefined) {
    return next;
  }
  return { ...next, extraUsage: previous.extraUsage };
}

/** Stored usage credits in the shape this build writes, or undefined for anything else. */
function storedCredits(value: unknown): ExtraUsage | null | undefined {
  if (value === null) {
    return null;
  }
  if (typeof value !== 'object') {
    return undefined;
  }
  const credits = value as Record<string, unknown>;
  const amount = (field: unknown) => field === null || (typeof field === 'number' && Number.isFinite(field));
  const balance = credits.balance as Record<string, unknown> | null | undefined;
  const balanceOk =
    balance === null ||
    (typeof balance === 'object' &&
      typeof balance.minor === 'number' &&
      Number.isFinite(balance.minor) &&
      typeof balance.exponent === 'number' &&
      Number.isInteger(balance.exponent));
  return typeof credits.enabled === 'boolean' &&
    amount(credits.monthlyLimit) &&
    amount(credits.used) &&
    (credits.currency === null || typeof credits.currency === 'string') &&
    balanceOk
    ? (value as ExtraUsage)
    : undefined;
}

/**
 * How old a stored plan-limits reading may be and still worth putting on
 * screen, in milliseconds.
 *
 * This value exists only to bridge the gap a new tab has before its own
 * reading lands - measured 2026-08-26 by `scripts/probe-warmup-order.mjs` at
 * 2.4s, of which 1.2s is the CLI starting and 1.2s the usage request itself.
 * So the bar is not "still true" but "cannot have moved much in the seconds
 * before it is overwritten": three ticks of the visible-panel refresh, which
 * is as old as a reading gets while anyone is actually looking at a tab.
 */
export const LIMITS_REUSE_MS = 15 * 60_000;

/** A plan-limits reading, kept with the moment it was taken. */
export type StoredPlanLimits = {
  limits: PlanLimits;
  readAt: number;
};

/** A window is reusable until it resets - after that its percentage is about a period that ended. */
function windowStillRunning(window: PlanLimitWindow | null, now: number): PlanLimitWindow | null {
  if (!window || typeof window.utilization !== 'number' || !Number.isFinite(window.utilization)) {
    return null;
  }
  if (!window.resetsAt) {
    // Undatable, so there is no way to know the period it describes is still
    // the current one. The live read is 2.4s away; wait for it.
    return null;
  }
  const resets = new Date(window.resetsAt).getTime();
  return Number.isNaN(resets) || resets <= now ? null : window;
}

/**
 * The stored reading, if it is still worth showing while the real one is on
 * its way - and nothing at all otherwise.
 *
 * Two ways it stops being worth showing, and they are different questions.
 * The reading as a whole goes off with age (`LIMITS_REUSE_MS`), which covers
 * a window reopened the next morning. A single window goes off at its own
 * `resetsAt`, which covers the case age cannot see: a 5-hour window that
 * rolled over an hour ago is 0% now, and 84% would be a wrong number rather
 * than an old one.
 *
 * Takes `unknown` because it reads what a previous version of this extension
 * wrote into global state, which is not a promise about the shape.
 */
export function reusablePlanLimits(stored: unknown, now: number): PlanLimits | undefined {
  if (typeof stored !== 'object' || stored === null) {
    return undefined;
  }
  const { limits, readAt } = stored as Partial<StoredPlanLimits>;
  if (typeof readAt !== 'number' || !Number.isFinite(readAt)) {
    return undefined;
  }
  const age = now - readAt;
  // A stamp from the future is a clock that moved, not a fresh reading.
  if (age < 0 || age > LIMITS_REUSE_MS) {
    return undefined;
  }
  if (typeof limits !== 'object' || limits === null || limits.available !== true) {
    return undefined;
  }
  const fiveHour = windowStillRunning(limits.fiveHour ?? null, now);
  const sevenDay = windowStillRunning(limits.sevenDay ?? null, now);
  if (!fiveHour && !sevenDay) {
    return undefined;
  }
  // The Fast mode row's figure, kept with the windows: without it a new tab's
  // row was empty until its own reading landed (reported 2026-12-18).
  const credits = storedCredits(limits.extraUsage);
  return { available: true, fiveHour, sevenDay, ...(credits !== undefined ? { extraUsage: credits } : {}) };
}

/**
 * One path, in a form two paths can be compared in.
 *
 * String work rather than `node:path`, because this module is imported by the
 * webview bundle and `test/webviewBundleBoundary.test.ts` fails on a node
 * import reaching it. Which is fine: the whole job is separators and `..`.
 */
/**
 * Base64 and nothing else: the alphabet, and padding only at the end.
 *
 * A `data:image/png;base64,` prefix is the failure this is really looking for.
 * The webview strips it before sending, but nothing checks, and passing one
 * through sends the model those twenty-two letters as image bytes - which the
 * API either rejects or, worse, accepts as a corrupt image.
 */
const BASE64_ONLY = /^[A-Za-z0-9+/]*={0,2}$/;

/** What a uuid looks like, so a value shaped like anything else is refused. */
const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * `SDKUserMessage.uuid` is not `string` - it is Node's own `crypto.UUID`, a
 * template literal type, which `randomUUID()` satisfies and a checked string
 * does not without being told. Written out here rather than imported: the SDK
 * declares no `UUID` of its own, so there is nothing to import, and the shape
 * is guarded by the regex directly above.
 */
export type SendUuid = `${string}-${string}-${string}-${string}-${string}`;

/**
 * The send uuid on an inbound `sendUserMessage`, or nothing.
 *
 * Same reasoning as `safeImages` below: the message arrives as untyped data,
 * and this field is passed to the SDK as `SDKUserMessage.uuid`, typed there as `UUID`.
 * Undefined rather than refused - the host then mints its own, which is what
 * it did for everything before the webview started minting - so a bad value
 * costs the badge on one bubble and never the message itself.
 */
export function safeSendUuid(value: unknown): SendUuid | undefined {
  return typeof value === 'string' && UUID_SHAPE.test(value) ? (value as SendUuid) : undefined;
}

/**
 * The images on an inbound `sendUserMessage`, with anything malformed dropped.
 *
 * The message arrives as untyped data, and the images are handed to the
 * Messages API directly, which takes the media type as STATED rather than
 * sniffed from the bytes.
 *
 * Dropped rather than refused: one malformed entry must not take a real
 * attachment, or the message it is attached to, down with it.
 */
export function safeImages(value: unknown): ImageAttachment[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((image): image is ImageAttachment => {
    if (typeof image !== 'object' || image === null) {
      return false;
    }
    const { mediaType, data } = image as { mediaType?: unknown; data?: unknown };
    return (
      typeof mediaType === 'string' &&
      (IMAGE_MEDIA_TYPES as readonly string[]).includes(mediaType) &&
      typeof data === 'string' &&
      data.length > 0 &&
      // The ceiling the webview already applies to a file it reads. Applied
      // again here because this side cannot assume the sender applied it.
      data.length <= MAX_ATTACHMENT_BYTES &&
      BASE64_ONLY.test(data)
    );
  });
}

const SEPARATORS = /[/\\]/;

function normalisePath(value: string): string {
  const segments: string[] = [];
  for (const segment of value.split(SEPARATORS)) {
    if (segment === '' || segment === '.') {
      continue;
    }
    if (segment === '..') {
      segments.pop();
      continue;
    }
    segments.push(segment);
  }
  // The leading slash matters: without it '/etc' and 'etc' compare equal, and
  // a relative path would be readable as an absolute one.
  return (SEPARATORS.test(value.slice(0, 1)) ? '/' : '') + segments.join('/');
}

/**
 * Whether a path the STREAM named is one of the places we agreed to read.
 *
 * `readMemoryFile` exists because a `memory_recall` frame names a file without
 * its content, and the fold should show what was recalled rather than a bare
 * path. But it reads whatever it is given, with no user gesture in the loop,
 * and posts the contents into the panel - which, with claude.ai remote control
 * on, is also a channel back off the machine. "Any absolute path" is a wider
 * grant than that feature needs.
 *
 * Refusing absolute paths outright is not the answer either: memory files
 * genuinely live outside the workspace, under `~/.claude`. So the rule is a
 * list of roots, and this decides membership properly rather than by
 * `startsWith` - `/home/me/proj` is a prefix of `/home/me/proj-secrets`, and
 * those are different directories.
 *
 * Case is ignored only under a drive letter. A Windows filesystem is
 * case-insensitive so comparing exactly there would reject real paths; a posix
 * one is not, and ignoring case there would be a hole rather than a kindness.
 */
export function withinRoots(candidate: string, roots: string[]): boolean {
  if (!candidate) {
    return false;
  }
  const target = normalisePath(candidate);
  return roots.some((root) => {
    const base = normalisePath(root);
    if (!base) {
      return false;
    }
    const windows = /^[a-zA-Z]:/.test(base);
    const left = windows ? target.toLowerCase() : target;
    const right = windows ? base.toLowerCase() : base;
    // Segment-wise containment: equal, or sitting under it with a separator
    // between. Anything else is a different directory that merely starts the
    // same way.
    return left === right || left.startsWith(`${right}/`);
  });
}

/**
 * Whether one of the two remote controls is drawn.
 *
 * The `showRemote` switch is not a plain show/hide like the counters beside
 * it: a control that is connecting, connected or in error stays on screen
 * whatever it says. That exception is a safety property rather than a taste -
 * a switch able to hide that this window is answerable from somewhere else
 * would be a switch for hiding it from its owner, and once the status bar item
 * was dropped the button became the only way to switch a live device back off.
 *
 * A function rather than the expression it replaces, which was written twice
 * inline in JSX - in the one file no automatic lane looks at, guarding the one
 * rule here worth a test. `grep showRemote` used to find eleven mentions and
 * not one assertion.
 */
export function remoteControlVisible(showRemote: boolean, state: string): boolean {
  return showRemote || state !== 'off';
}
