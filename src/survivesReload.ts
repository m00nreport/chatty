/**
 * Everything this panel knows that the CLI's transcript does not, and whether
 * it comes back after a window reload.
 *
 * **Why this file exists.** On 2026-08-28 the same defect shipped twice in one
 * day, hours apart, and the second one was written by someone who had just
 * fixed the first:
 *
 *   - a Workflow run's phases and agent rows drew as `No agents yet.` after a
 *     reload, because everything a run reports arrives as `task_progress` and
 *     no transcript stores that frame;
 *   - a dismissed plan came back after a reload, because `planFromHistory`
 *     rebuilds the plan from `set_plan` calls in the transcript and a
 *     dismissal is not a thing the transcript can hold.
 *
 * One shape: **the panel decided something, and the transcript is not a place
 * that decision can live.** It is invisible at review because the code is
 * correct for the whole life of the window - the tab only lies after it is
 * reopened, which is the one moment nobody is testing.
 *
 * Enumerating the places a piece of state lives is exactly the reasoning that
 * failed. The plan's own TODO item said "three places", that count was taken
 * as given rather than re-derived, and the transcript was the fourth. So this
 * list is not a list of PLACES - it is a list of DECISIONS, each of which has
 * to answer the reload question out loud.
 *
 * **What the guard beside this can and cannot do.**
 * `test/survivesReload.test.ts` fails when a `companion_*` frame or a stored
 * key exists in the source and is not named here. That catches the case that
 * bit: something new was invented and nobody asked the question. It cannot
 * catch a decision that is neither of those two shapes - so when adding one,
 * add it here by hand, and say `survives: false` only with a reason that would
 * still read as deliberate to a stranger.
 */

/** Where a decision is kept, or that it is kept nowhere. */
export type KeptIn =
  /** VS Code's `globalState`, under the named key. */
  | { where: 'globalState'; key: string }
  /**
   * VS Code's `workspaceState`, under the named key - the same store scoped to
   * this workspace rather than to the user.
   *
   * Added 2026-08-30 because the union did not have it and an entry that used
   * it was filed as `globalState`, with its own `why` saying the opposite two
   * lines below. The guard cannot catch that: it checks that a key string is
   * NAMED here, not that what is said about it is true. So the two stores are
   * spelled apart, and a reader deciding whether a decision follows the user
   * or the folder can read it off the entry.
   */
  | { where: 'workspaceState'; key: string }
  /**
   * VS Code's `SecretStorage`, under the named key - backed by the OS
   * keychain, never synced, never in `settings.json`. Added 2026-10-13 for the
   * one secret this extension holds, the user's own Deepgram key.
   */
  | { where: 'secrets'; key: string }
  /** A file under `context.globalStorageUri`, written by the named module. */
  | { where: 'storage'; module: string }
  /** The webview's own `setState`, which VS Code hands back on revive. */
  | { where: 'webviewState' }
  /** Rebuilt from the CLI's transcript, so nothing here has to keep it. */
  | { where: 'transcript' }
  /** Re-derived on every session open, so there is nothing to keep. */
  | { where: 'rebuilt' }
  /** Deliberately not kept. `why` has to say what makes that right. */
  | { where: 'nowhere' }
  /**
   * Not panel state at all - a view id, a command, a VS Code setting.
   *
   * Listed anyway, because the guard sweeps every `claudeCodeCompanion.*`
   * literal in the source and an exclusion list is exactly where the next real
   * entry would hide. Three of these were found by the guard's FIRST run,
   * having been missed by the grep that built this file by hand - which is the
   * argument for the sweep in one line.
   */
  | { where: 'notState' };

export type InventedState = {
  /**
   * The `companion_*` frame name, or the `claudeCodeCompanion.*` storage key.
   * This is what the guard matches on, so it is the literal string.
   */
  name: string;
  /** What it is, in one line. */
  what: string;
  keptIn: KeptIn;
  /** Whether a reopened tab gets it back. */
  survives: boolean;
  /** Why that is the right answer. Required, and the point of the entry. */
  why: string;
};

export const INVENTED_STATE: readonly InventedState[] = [
  {
    name: 'companion_history_end',
    what: 'A marker closing off everything a replayed transcript left open.',
    keptIn: { where: 'rebuilt' },
    survives: true,
    why: 'The panel appends it to every replay, so it is created BY the reload rather than needing to survive one. Without it a subagent that finished yesterday came back marked running, with a Stop button offering to stop it.',
  },
  {
    name: 'companion_session_end',
    what: 'A marker that the CLI process ended, so a Workflow still running in it reads as stopped and its agents stop counting time.',
    keptIn: { where: 'rebuilt' },
    survives: true,
    why: 'Never stored, and it does not need to be: a reload replays the transcript and closes it with companion_history_end, which settles the same workflows the same way. It exists only for the open tab whose CLI died under a running workflow, where no other frame would ever arrive to say so.',
  },
  {
    name: 'companion_peer',
    what: 'A message another Claude session sent this one, drawn as a named card above the answer it prompted.',
    keptIn: { where: 'rebuilt' },
    survives: true,
    why: 'The CLI writes the message into the transcript when it DELIVERS it, so the row outlives the reload and `foldUser` draws the same card from it. The frame exists only because the stream is too late: the sole live frame naming the sender is the result that ends the turn (measured, scripts/probe-peer-message.mjs), so the panel reads its own transcript at the top of each turn and posts what it finds. Both readings are of the same row, which is why nothing here has to be stored.',
  },
  {
    name: 'workflowAgentWork',
    what: "What an open workflow agent row has read of that agent's own transcript.",
    keptIn: { where: 'rebuilt' },
    survives: true,
    why: "Read, never decided: the agent's transcript is a file the CLI wrote, and the row's agent id comes back with the stored workflow snapshot, so a reopened row that is opened again reads the same file from the top. Which rows were open is not kept, the same as every other fold in the panel. Not a companion_* frame and not a stored key, so the guard cannot see it - listed by hand, which is what this file asks for.",
  },
  {
    name: 'queuedSends',
    what: 'The uuids of sends still waiting for a turn, drawn as `in queue` on the bubble.',
    keptIn: { where: 'nowhere' },
    survives: false,
    why: 'Nothing to keep: a reload takes the CLI process with it, and the queue lives inside that process. Whatever was waiting for a turn is gone with the queue that held it, so a reopened tab showing no badge is the truth rather than a gap. Not a companion_* frame and not a stored key, so the guard cannot see it - listed by hand, which is what this file asks for.',
  },
  {
    name: 'tabMark',
    what: 'The dot on a session tab and its Sessions row: a turn ended out of sight, or an ask is waiting.',
    keptIn: { where: 'nowhere' },
    survives: false,
    why: 'The waiting half is gone after a reload anyway: an ask lives inside the CLI process the reload ends, so a dot that came back would point at nothing. The finished-turn half is a real loss, accepted - a turn that ended in a background tab loses its dot when the window reloads, though nobody looked. Keeping it would take a stored key per session for a hint worth something for minutes, and the reload is a gesture the person made at this very window. Not a companion_* frame and not a stored key, so the guard cannot see it - listed by hand, which is what this file asks for.',
  },
  {
    name: 'workRepo',
    what: 'The nested repository a session is writing in, drawn as the folder on the branch row.',
    keptIn: { where: 'transcript' },
    survives: true,
    why: 'Nothing has to keep it, because the transcript already answers it: `workRepoIn` folds the same `editedPathsIn` the live stream folds over the replayed messages, so a reopened tab reaches the value the live one had rather than a stored copy of it. Without that it went back to the workspace root - the branch row said `main` while every edit was landing on a feature branch, which is the report it was written for. Not a `companion_*` frame and not a stored key, so the guard cannot see it - listed by hand, which is what this file asks for.',
  },
  {
    name: 'sentMidTurn',
    what: 'That a message was sent while a turn ran, which makes the text Claude writes after taking it in its reply, standing outside the work window.',
    keptIn: { where: 'transcript' },
    survives: false,
    why: "Stamped on the bubble the panel invents on send, which a reload replaces with the transcript's row. The CLI marks that row isQueuedCommand only when it folded the send into the running turn, and puts it where it went in, so a folded send keeps its reply. A send that waited and then ran as a turn of its own comes back as an ordinary message, and its first text is then an opening line rather than a reply - drawn in full only when it is long enough. Not a companion_* frame and not a stored key, so the guard cannot see it - listed by hand, which is what this file asks for.",
  },
  {
    name: 'companion_plan',
    what: 'The receipt card for a plan that finished, with what each step cost.',
    keptIn: { where: 'nowhere' },
    survives: false,
    why: 'Open, not settled - it is in docs/TODO.md. Putting it back means replaying the plan fold per message position rather than only at the end, and its per-step figures cannot come back at all without the panel keeping its own copy of the live state. Today a reopened session simply has no card.',
  },
  {
    name: 'companion_questions',
    what: 'What a question card was answered with, written where the question was asked.',
    keptIn: { where: 'nowhere' },
    survives: false,
    why: 'The ANSWER is not in the transcript, but the question and the tool result that carries the answer are - so a reopened session shows the exchange through the ordinary tool fold instead of the card. Less pretty, not less true. That was written of an ANSWERED question and is true of no other: an unanswered one has no tool result at all, because the card IS the `canUseTool` call and a reload takes the process holding it. It reopened as a tool row named after a call that appeared to have finished, which is the reverse of the truth - so `unansweredQuestions.ts` now rebuilds those from the dangling `tool_use` and this frame is posted with `unanswered: true`. The card cannot be made answerable and this does not try: the turn it blocked is over.',
  },
  {
    name: 'companion_note',
    what: 'A line about something the reader did, e.g. `Plan dismissed`.',
    keptIn: { where: 'nowhere' },
    survives: false,
    why: 'Feedback for a press, not a record of it: it exists so the pin does not vanish silently. What the press CHANGED does survive - see claudeCodeCompanion.dismissedPlan - which is the half that matters.',
  },
  {
    name: 'companion_mcp',
    what: 'The `/mcp` card: where in the conversation the reader asked for the MCP servers.',
    keptIn: { where: 'nowhere' },
    survives: false,
    why: 'A live view of the servers as they are now, not a record of how they were - the bare `/mcp` never reaches the CLI, so the transcript has no row for it, and a card redrawn from a stored copy would show statuses that have long since moved. What a button on it CHANGED does survive, because the CLI writes it: turning a server off lands in `disabledMcpServers` for the folder in `.claude.json` (measured, `scripts/probe-mcp-status.mjs`). Typing `/mcp` again draws it fresh.',
  },
  {
    name: 'claudeCodeCompanion.dismissedPlan',
    what: 'The signature of the plan this session’s reader threw away.',
    keptIn: { where: 'globalState', key: 'claudeCodeCompanion.dismissedPlan' },
    survives: true,
    why: 'The plan is rebuilt from the transcript on every reopen and a dismissal can never be in it, so without this the pin came straight back after a reload. Reported 2026-08-28 and the reason this file exists.',
  },
  {
    name: 'claudeCodeCompanion.sessionGroups',
    what: 'The groups the reader sorted past sessions into: names, which are folded, and whose sessions are whose.',
    keptIn: { where: 'workspaceState', key: 'claudeCodeCompanion.sessionGroups' },
    survives: true,
    why: 'Sorting is work somebody did, and the CLI has no notion of a group to keep it in. Per workspace because the list of past sessions is.',
  },
  {
    name: 'claudeCodeCompanion.bookmarks',
    what: 'The replies each session’s reader bookmarked: a name made from the words, and their first line.',
    keptIn: { where: 'globalState', key: 'claudeCodeCompanion.bookmarks' },
    survives: true,
    why: 'To be found again later is the whole of what a bookmark is for, and the transcript has nowhere to say one was made. Named by the words of the reply, because its place in the list is counted anew by every fold. Global because a session id is, and the same session can be reopened from another window.',
  },
  {
    name: 'claudeCodeCompanion.idleCompactions',
    what: 'Which compaction boundaries the panel started because the session sat idle, per session.',
    keptIn: { where: 'globalState', key: 'claudeCodeCompanion.idleCompactions' },
    survives: true,
    why: 'The panel sends `/compact` itself, so the transcript records the boundary as a manual one and the command as a row the reader typed, and a reopened session would say the reader compacted by hand. `restoreTranscript` puts the mark back on those uuids and drops the command row. Global rather than per workspace because a session id is, and the same session can be reopened from another window. See src/idleCompaction.ts.',
  },
  {
    name: 'claudeCodeCompanion.limitNotices',
    what: 'Which plan-limit warnings were already said, per limit window: the period and the highest threshold.',
    keptIn: { where: 'globalState', key: 'claudeCodeCompanion.limitNotices' },
    survives: true,
    why: 'The CLI repeats a warning on every request until the window resets, weeks for usage credits, and a frame cannot say it was sent before. A plan limit is an account fact, so a new tab or a reload is not news. See src/limitNotice.ts.',
  },
  {
    name: 'claudeCodeCompanion.signInEndingDismissed',
    what: 'Which sign-in the warning that it is about to end was dismissed for, as its end date.',
    keptIn: { where: 'globalState', key: 'claudeCodeCompanion.signInEndingDismissed' },
    survives: true,
    why: 'The warning is raised again by every `result`, and no transcript holds a dismissal, so without this it came back on the next turn after a reload. Global because the sign-in is the account\'s and not a session\'s. A new sign-in has a new date, which is what ends the dismissal. See src/signInEnding.ts.',
  },
  {
    name: 'rooted',
    what: 'That this tab was moved into a worktree, and which one.',
    keptIn: { where: 'webviewState' },
    survives: true,
    why: 'It has to, or a reload silently loses the session. The root decides the project key the transcript is filed under, so a revived tab that came back rooted in the main checkout would resume an id that exists only under the worktree and find nothing. Kept in the webview state rather than in a host store because that is the only thing VS Code hands back per PANEL - the host has no id for a tab to file it under - and `revive` reads it BEFORE the resume, in that order, for the reason above.',
  },
  {
    name: 'claudeCodeCompanion.deviceOffered',
    what: 'That this window was offering its machine to the phone, and which folder it was.',
    keptIn: { where: 'workspaceState', key: 'claudeCodeCompanion.deviceOffered' },
    survives: true,
    why: 'Workspace-scoped, not global - a device registers ONE directory. What survives is the ANSWER rather than a connection: the device is a child process that dies with the extension host, while the remote SESSION beside it lives on claude.ai and is re-attached by id. Reported 2026-08-30 as exactly that asymmetry - the panel came back still mirrored and the machine came back switched off. The auto-start is not a window deciding to register a device on somebody account, which is why the control still ships off: it is a window honouring a yes already given, and a reload is not the user saying no.',
  },
  {
    name: 'claudeCodeCompanion.settingsBySession',
    what: 'Each conversation’s own model, effort, style, mode and switches.',
    keptIn: { where: 'globalState', key: 'claudeCodeCompanion.settingsBySession' },
    survives: true,
    why: 'Chosen in a tab and belonging to it. There used to be one shared entry, so the last choice made anywhere re-pointed every open conversation on the next reload.',
  },
  {
    name: 'claudeCodeCompanion.sessionSettings',
    what: 'The last choice anyone made, which is what a NEW tab opens with.',
    keptIn: { where: 'globalState', key: 'claudeCodeCompanion.sessionSettings' },
    survives: true,
    why: 'Deliberately not per session: a choice should stick without being re-made in every new tab. The per-session entry above wins where it has an answer.',
  },
  {
    name: 'claudeCodeCompanion.catalogue',
    what: 'Which commands are skills and which subagents exist, per workspace.',
    keptIn: { where: 'globalState', key: 'claudeCodeCompanion.catalogue' },
    survives: true,
    why: 'A property of the machine and the project rather than of a session, and the init frame that reports it does not arrive until the first TURN - so a fresh tab would show all 84 commands as one pile until something had been sent.',
  },
  {
    name: 'claudeCodeCompanion.planLimits',
    what: 'The last reading of the plan’s rate-limit windows.',
    keptIn: { where: 'globalState', key: 'claudeCodeCompanion.planLimits' },
    survives: true,
    why: 'An ACCOUNT fact, so one tab’s reading is the right answer for the next tab and the next window. Thrown away once it is old enough to have moved.',
  },
  {
    name: 'claudeCodeCompanion.deepgramKey',
    what: 'The user’s own Deepgram API key, which dictation runs on.',
    keptIn: { where: 'secrets', key: 'claudeCodeCompanion.deepgramKey' },
    survives: true,
    why: 'Typed once and meant to stay: asking for a credential again after every reload would train people to paste it carelessly. Kept in secret storage rather than a setting because settings sync, sit in plain text and get pasted into issues; forgotten only by "Chatty: Forget Deepgram Key".',
  },
  {
    name: 'claudeCodeCompanion.session',
    what: 'The webview panel type VS Code registers a serializer against.',
    keptIn: { where: 'notState' },
    survives: true,
    why: 'An identifier rather than a value. It is what lets VS Code revive a tab at all, so in a sense everything here survives BECAUSE of it, but nothing is stored under it.',
  },
  {
    name: 'claudeCodeCompanion.sessions',
    what: 'The id of the Sessions tree view in the sidebar.',
    keptIn: { where: 'notState' },
    survives: true,
    why: 'An identifier, and the list under it is rebuilt from the session files on disk every time it is shown - so there is nothing to keep. Found by this guard rather than by the hand-written sweep that preceded it.',
  },
  {
    name: 'claudeCodeCompanion.claudePath',
    what: 'The VS Code setting that names a copy of Claude Code, opened from the screen that says there is none.',
    keptIn: { where: 'notState' },
    survives: true,
    why: 'VS Code owns it. That Claude Code is missing is not kept either: every tab looks for itself when it opens. See src/claudeWatch.ts.',
  },
  {
    name: 'claudeCodeCompanion.dictationLanguage',
    what: 'The VS Code setting the microphone button names on itself.',
    keptIn: { where: 'notState' },
    survives: true,
    why: 'VS Code owns it, so it survives a reload the way every setting does and nothing here has to help. Listed because it looks exactly like a storage key from the source and would otherwise need an exclusion.',
  },
  {
    name: 'claudeCodeCompanion.dictationLanguageCode',
    what: 'The code typed by hand when the offered list does not name the language.',
    keptIn: { where: 'notState' },
    survives: true,
    why: 'The same answer as the setting above and for the same reason - VS Code owns it. Listed because the guard sweeps every `claudeCodeCompanion.*` literal, and because it is read only when the other one says `custom`, which is the kind of pairing that would otherwise look like invented state.',
  },
  {
    name: 'workflowSnapshots',
    what: 'The last thing each Workflow run said about itself: phases, rows, models, tokens, durations.',
    keptIn: { where: 'storage', module: 'src/workflowStore.ts' },
    survives: true,
    why: 'All of it arrives as `task_progress`, which no transcript stores - the only system subtypes ever written are stop_hook_summary, api_error, compact_boundary, turn_duration and local_command. The agents’ own files on disk carry their costs and not their names or grouping, so a copy is the only answer.',
  },
  {
    name: 'forkedSkillBox',
    what: 'The box a user-typed forked skill (`/code-review`) draws, and everything inside it.',
    keptIn: { where: 'nowhere' },
    survives: false,
    why: 'Measured 2026-08-29, `scripts/probe-skill-fork.mjs`: a user-typed forked command puts NOTHING on the wire, so the panel builds the box by reading the fork’s own `subagents/agent-<id>.jsonl` while it is written, and frames the panel invented are not in any transcript. What the reopened tab keeps is what the CLI stored - the `/code-review` the user typed and a `system/local_command` carrying the fork’s final answer - so the conversation reads correctly and only the working-out is gone. Deliberate for now rather than free: the file IS still on disk and could be replayed, but nothing in the main transcript names the agentId, so pairing them means matching on timestamps between the user message and the local_command entry. Written up in docs/TODO.md; do not treat the absence as an oversight.',
  },
  {
    name: 'prefill',
    what: 'Text an editor menu or a keystroke put in the composer, waiting for the rest of the sentence.',
    keptIn: { where: 'nowhere' },
    survives: false,
    why: 'The composer draft is not kept across a reload for ANYTHING - what was typed by hand goes the same way, and has since the first version - so a prefill surviving would be the odd one out rather than the fix. Nothing is lost that a second right click does not put back, and the alternative is worse: a reference to lines that have moved since, restored into a tab whose file may not even be open. Neither a companion_* frame nor a stored key, so the guard cannot see this one - listed by hand, which is what this file asks for.',
  },
  {
    name: 'claudeCodeCompanion.radio',
    what: 'The radio: whether its strip is switched on, the stations the user saved, and which one is current.',
    keptIn: { where: 'globalState', key: 'claudeCodeCompanion.radio' },
    survives: true,
    why: 'The stations are the user\'s own, found by searching a directory, and nothing else holds them - losing the list on a reload would mean searching for each one again. Whether it was PLAYING is deliberately not kept: music starting by itself when a window reloads is a surprise, so it comes back paused (restoreRadio). Whether a microphone is ducking it is runtime only.',
  },
  {
    name: 'replyQuote',
    what: 'The part of a reply picked with Reply, waiting above the input for the message that answers it.',
    keptIn: { where: 'nowhere' },
    survives: false,
    why: 'It belongs to the draft, and the draft is not kept across a reload for anything (see prefill above). Once SENT it is in the transcript as the blockquote the message opens with, and the bubble draws it from there - so what a reload loses is only a quote nobody answered yet, which one selection puts back. Neither a companion_* frame nor a stored key, so listed by hand.',
  },
  {
    name: 'costAndTokens',
    what: 'What the session has spent, and how many tokens have gone through it.',
    keptIn: { where: 'webviewState' },
    survives: true,
    why: 'A stored session file carries a total only from Claude Code 2.1.277 on, and only as of the last CLEAN exit (a `cost-state` row), so a reload after a killed process has nothing newer to go on. The CLI’s own counter either starts over on a resume (before 2.1.277) or carries on from that saved total (since) - both measured, `scripts/probe-cost-resume.mjs` - so the remembered figure is CARRIED, and `rebasedCost` takes off the part the resumed CLI reports it already counts.',
  },
] as const;
