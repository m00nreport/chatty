/**
 * The words the Settings menu is written in, and nothing else.
 *
 * Its own file because every line here is a WORDING decision - what a switch
 * is called, what one line under it may say, which pile it is filed in - and
 * those get argued about and rewritten far more often than the component that
 * draws them. Each dictionary carries the reasoning that settled it, which is
 * most of the length: keeping them beside 500 lines of JSX is what made the
 * copy hard to find and hard to change.
 *
 * `test/settingsSwitches.test.ts` reads TOGGLE_LABELS out of this file as text
 * - the descriptions' width - so it is a literal on purpose and not built.
 * The lists that file a switch under a heading it imports.
 */

import type { CompactWindow, ModelChoice, PermissionChoice, SendMode, Toggle } from '../../../../src/types';
import {
  DICTATION_IDLE_MS,
  DICTATION_MAX_MS,
  EFFORT_CHOICES,
  EXPERIMENT_TOGGLES,
  TOGGLES,
} from '../../../../src/types';
import { modelNameFor } from '../../../../src/sessionState';
import type { EffortSlot } from '../../../../src/sessionState';
import { paragraphs } from '../../paragraphs';
import { levelFill } from '../Pick/entries';
import type { PickLevel, PickOption } from '../Pick';

/**
 * The model "Default model" actually runs, by its own name. One rule for the
 * menu's row and the Settings trigger, which sit side by side on screen.
 */
function defaultRunsAs(models: ModelChoice[]): string | undefined {
  const resolved = models.find((model) => model.value === 'default')?.resolvedModel;
  return resolved && (modelNameFor(models, resolved) ?? resolved);
}

/** Which model "Default model" actually runs, in the words the menu uses. */
function defaultModelName(models: ModelChoice[]): string | undefined {
  const name = defaultRunsAs(models);
  return name ? `Currently ${name}` : undefined;
}

/** The heading the superseded models sit under. */
const LEGACY_MODELS = 'Legacy models';

/**
 * The rows of the model menu: Default, the current models, then the superseded
 * ones under a heading - the CLI's own and the ids added by hand alike, since
 * to a reader they are one pile. They stay in this list rather than moving to a
 * second control, which could not show which model is selected.
 */
export function modelOptions(models: ModelChoice[]): PickOption[] {
  const legacy = (model: ModelChoice) => Boolean(model.older || model.overflow);
  const listed = models.filter((model) => model.value !== 'default');
  return [
    {
      value: 'default',
      label: 'Default model',
      // "Default" names no model, and someone who last picked Haiku will read
      // it as Haiku. Say which one it actually is.
      description: defaultModelName(models),
    },
    ...listed
      .filter((model) => !legacy(model))
      .map((model) => ({ value: model.value, label: model.displayName, description: model.description })),
    // No description: the heading already says what they are, and saying it
    // again on every row is the same fact charged twice.
    ...listed
      .filter(legacy)
      .map((model) => ({ value: model.value, label: model.displayName, group: LEGACY_MODELS })),
  ];
}

/**
 * What a message sent mid-turn does. Every one of these was measured rather
 * than inferred - the SDK documents none of the three
 * (`scripts/probe-steering.mjs`).
 *
 * **Every description is one line**, and that is a measured limit rather than
 * a preference: the menu is 24em wide, which fits about 47 characters at the
 * description's 0.85em. Over it the row grows to two or three lines, and a
 * column of paragraphs is what the menu had become - the switches were harder
 * to read than the sentences explaining them.
 * `test/settingsSwitches.test.ts` holds the cap. What genuinely does not fit
 * goes in `title`, which is the row's tooltip.
 */
export const TOGGLE_LABELS: Record<
  Toggle,
  {
    label: string;
    description: string;
    title?: string;
    /** Its word as a chip, for a switch drawn on a shared line (`PickOption.chip`). */
    chip?: string;
  }
> = {
  planFirst: {
    label: 'Plan mode',
    description: 'Claude plans before it touches anything',
  },
  showActivity: {
    label: 'Activity strip',
    description: 'The live strip and subagent pins above this box',
  },
  planning: {
    // Not "Planning", which is a second row starting with the same word as
    // Plan mode above it and meaning something else entirely. This one is
    // about the plan Claude keeps WHILE it works, so it is named after that.
    label: 'Live plan pin',
    description: 'Claude keeps a plan as it works',
    // The switch has two speeds and the slow one is invisible: the plan is
    // gated in the panel (App.tsx) so it shows and hides at once, while the
    // plan tools and the prompt are START options (sessionManager
    // buildOptions) and cannot change under a running session. So turning it
    // on puts an empty pin on screen and nothing fills it until the next
    // session - which reads as broken, and is the one thing here worth a
    // second sentence. It is on hover rather than in the row because it
    // answers a question nobody has until they hit it.
    //
    // "Claude picks it up" rather than "reaches the CLI": which half of this
    // extension talks to which is not the reader's problem.
    title: 'The pin shows or hides right away. Claude starts keeping a plan from the next session.',
  },
  showCost: { label: 'Cost counter', chip: 'Cost', description: 'What this session has cost so far' },
  showTokens: {
    label: 'Token counter',
    chip: 'Tokens',
    description: 'How many tokens this session has run through',
  },
  showContext: {
    label: 'Context meter',
    chip: 'Context',
    description: 'How full the context window is',
    title: 'When off, it still appears once the conversation is nearly full.',
  },
  showPlanLimits: {
    label: 'Plan limit meters',
    chip: 'Plan limits',
    description: 'The 5-hour and weekly plan rate limits',
    // The tooltip used to explain a self-gate: "off, the meter still appears
    // on its own once a window crosses 80%". It no longer does, so there is
    // nothing to explain - the switch shows and hides, like the two counters
    // above it. What the tooltip says now is where the WARNING went, because
    // that is the thing someone turning this off might reasonably worry about
    // losing, and they do not lose it.
    title: 'When off, you still get a warning in the chat near a limit.',
  },
  expandTools: {
    // "Tool calls" on its own read as a label for the calls themselves rather
    // than for what the switch does to them - "chain" names the thing that
    // actually expands or collapses: the run of consecutive tool calls the
    // transcript folds into one line.
    label: 'Tool call chain',
    // Named as the ACTION the switch performs, not as the state it leaves the
    // transcript in. "Arrive open rather than folded away" described the
    // result and left the reader to work out what it was a result of; reported
    // as simply not understandable.
    description: 'Expand tool calls instead of folding them',
  },
  workWindow: {
    label: 'Compact work',
    description: "A turn's steps in a small window, then one line",
    title: 'Shows the latest steps while Claude works, then folds them into one line.',
  },
  microphone: {
    label: 'Microphone',
    description: 'Speak into the message box instead of typing',
    // Where the audio goes is the one thing to know before turning it on,
    // and it is not a panel reason - so it goes in the tooltip rather than
    // the row.
    title: paragraphs(
      'Uses your own Deepgram key, so what you say goes to Deepgram. New accounts get free credit.',
      `Stops when you send, after ${DICTATION_IDLE_MS / 1000} seconds of silence, or after ${DICTATION_MAX_MS / 60000} minutes.`
    ),
  },
  fastMode: {
    label: 'Fast mode',
    // The row's own figure carries the money (`session/fastMode.ts`); this is
    // what the footer says when there is no figure to give.
    description: 'Faster replies, paid from usage credits',
    title: paragraphs(
      'Faster output from the same model. It is paid from your usage credits, not your plan, at a higher price per token.',
      'The figure is what is left of your usage credits. When Claude Code does not report the balance, it is what you have spent this month against your spend limit instead; claude.ai shows the balance.',
      'Applies to this tab at once. Every new tab starts with it off.'
    ),
  },
  terminals: {
    // "Terminal awareness" stopped being true when the switch also let Claude
    // run something. One switch for both was the owner's call on 2026-08-31,
    // on the condition that the text says both halves - which is what the two
    // lines below are for, and why the label is now the plain noun.
    label: 'Terminals',
    // Say VS CODE, not "the editor". "Your terminals" would read as every
    // terminal on the machine, and "the editor's" fixes that while leaving
    // the question a Mac user asks first - does it see iTerm, or Terminal? -
    // unanswered. Naming VS Code answers both at once, and the tooltip's
    // first line says the "no" part outright.
    description: 'Your VS Code terminals, and one Claude runs in',
    // What the row cannot hold: where the boundary is (VS Code terminals
    // only) and that Claude can run its own. Rewritten short and plain on
    // 2026-11-28 at the owner's request; the longer version listed every
    // caveat and was not read.
    title: paragraphs(
      'Claude sees what you run in VS Code terminals and what they print. Turn this off if they show anything private. Terminals outside VS Code stay private.',
      'Claude can also run commands in a terminal of its own. It asks first unless Allow everything is on. That part starts with the next session.'
    ),
  },
  filePreviews: {
    label: 'File previews',
    description: 'Claude can show you a file right in the chat',
    title: 'Pictures, videos and Markdown show in the chat; other files show as a card that opens them. Starts with the next session.',
  },
  showRemote: {
    label: 'Remote and Device',
    // Named after the two buttons rather than after what they do, because
    // that is what the reader is looking for when they come here to get rid
    // of them.
    description: 'The two controls that reach other devices',
    // The one thing the row cannot say and somebody will hit: off does not
    // mean gone. A control that is CONNECTED stays on screen, because a
    // setting able to hide the fact that this window is answerable from
    // somewhere else would be a setting for hiding it from its owner.
    title: 'Hides the two buttons while they are off. A connected one always stays visible.',
  },
  showPlace: {
    // All three pills, not the two that are always there. Somebody coming
    // here to get rid of the row is looking for the words they can see on
    // screen, and the third one is the only word among them that is unusual
    // enough to be searched for.
    label: 'Folder, branch, worktree',
    description: 'The strip above the composer',
    title: 'The folder and git branch above the message box, plus a tag when you are in a git worktree.',
  },
  promptSuggestions: {
    label: 'Prompt suggestions',
    description: 'A likely next message, taken with Tab or →',
    // The same two speeds as the plan pin, the other way round: what is on
    // screen goes at once, and asking for suggestions is decided when a
    // session starts.
    title: 'After a reply, a likely next message shows in grey. Press Tab or → to use it. Turning it on starts with the next session.',
  },
  subagentProgress: {
    label: 'Subagent progress line',
    description: 'A few words on what a running subagent is doing',
    // Says what it costs, because that is the only reason to come here: the
    // line itself is harmless, and nothing on screen shows the requests
    // behind it.
    title: paragraphs(
      'A few live words on what each running subagent is doing.',
      'Each one costs an extra request about every 30 seconds per subagent. Starts with the next session.'
    ),
  },
  // The two below are Claude Code's experiments, named the way the CLI names
  // them so a person who read about one finds it here. Both are start
  // options, so both tooltips end on when they apply.
  codeMode: {
    label: 'Code Mode',
    description: 'Claude writes one script that runs the tools',
    title: paragraphs(
      'Experimental. Claude writes a short script that runs several tools at once, instead of calling them one by one.',
      'Needs a 5.5 model or newer, turns off Remote, and starts with the next session.'
    ),
  },
  agentTeams: {
    label: 'Agent teams',
    description: 'Named agents that message each other',
    title: 'Experimental. Claude can give its helper agents names, and they message each other directly. Starts with the next session.',
  },
};

/**
 * The switches filed behind the Appearance row, in the groups the list draws
 * them in, by where on screen each one acts. Fourteen in a flat column was
 * the tallest list in the panel; under four headings the eye goes to the part
 * of the screen it means. The counters are one decision - which numbers to
 * keep in view - so they share a line as chips.
 *
 * `planning` is here now, and it did not use to be: the argument against was
 * that it changes what Claude is GIVEN - the plan tools are start options -
 * rather than what the panel draws, so filing it under Appearance would be the
 * menu saying something untrue. That is still true of the mechanism and turned
 * out not to be true of the decision. What someone actually chooses with this
 * switch is whether the plan pin is on screen; the tools behind it are how
 * that is delivered, and its own `title` already carries the caveat. Leaving
 * it on the top level bought a two-line "Switches" group for one row - an
 * argument that has since expired, since `terminals` keeps that group on
 * screen either way.
 */
export const APPEARANCE_GROUPS: readonly { title: string; toggles: readonly Toggle[] }[] = [
  { title: 'Around the message box', toggles: ['showActivity', 'planning', 'showPlace', 'showRemote'] },
  { title: 'Counters', toggles: ['showCost', 'showTokens', 'showContext', 'showPlanLimits'] },
  { title: 'Conversation', toggles: ['workWindow', 'expandTools', 'filePreviews', 'subagentProgress'] },
  { title: 'Input', toggles: ['microphone', 'promptSuggestions'] },
];

/** The same switches as one list, for what reads them all at once. */
export const APPEARANCE: readonly Toggle[] = APPEARANCE_GROUPS.flatMap((group) => group.toggles);

/**
 * Switches the menu deliberately does NOT draw, because another control
 * already answers them.
 *
 * Only `planFirst`, which is a rung of the permission picker beside the menu -
 * it always was that question, and having it here too meant the picker could
 * read "Allow everything" while plan mode overrode it.
 */
export const PICKER_TOGGLES: readonly Toggle[] = ['planFirst'];

/**
 * Claude Code's own experiments, in a group of their own under the switches.
 *
 * Their own heading because "experimental" is the one thing a person most
 * needs to know before ticking either: what they turn on is the CLI's, it
 * changes between its releases, and the panel only draws what comes of it.
 */
export const EXPERIMENTAL: readonly Toggle[] = EXPERIMENT_TOGGLES;

/**
 * Everything else, still a switch, still on the top level of the menu.
 *
 * `terminals` and `fastMode` today - neither is about what the panel DRAWS:
 * one decides whether Claude can see the terminals in this VS Code window at
 * all, the other what a reply costs. Filing either under Appearance would put
 * a capability in a menu named after looks, which is the same objection that
 * kept `planning` out of it for a while.
 *
 * The Switches heading also carries the radio's row, `RADIO_OPTION` below,
 * which is not one of these: it is the window's switch, not the session's.
 * This comment used to call the group "a group of one" and then "empty
 * today"; each went stale the day something landed here, which is why it
 * names what is in it.
 */
export const LOOSE_TOGGLES = TOGGLES.filter(
  (toggle) =>
    !APPEARANCE.includes(toggle) && !PICKER_TOGGLES.includes(toggle) && !EXPERIMENTAL.includes(toggle)
);

/**
 * The radio's switch: a row under Switches like the others, but not one of
 * `TOGGLES` - those belong to a session, and the radio belongs to the window
 * (every tab shows the same one), so it is answered by the host's radio
 * rather than by `onChange`.
 */
export const RADIO_OPTION = {
  value: 'radio',
  label: 'Radio',
  description: 'Music in a strip above the message box',
  title: 'Internet radio you pick with + on the strip. It goes quiet while the microphone is on.',
  group: 'Switches',
} as const;

/**
 * One switch as a row of the Settings menu, under a heading when it has one.
 * The one way to draw a session's switch, so the Appearance submenu and the
 * two groups on the top level cannot drift apart - `RADIO_OPTION` is the
 * window's, and written out above.
 */
export function toggleOption(toggle: Toggle, group?: string) {
  const { label, description, title, chip } = TOGGLE_LABELS[toggle];
  return {
    value: toggle,
    label,
    description,
    title,
    ...(group ? { group } : {}),
    ...(chip ? { chip } : {}),
  };
}

/**
 * What the menu's footer says for each row that opens something, in one line
 * like a switch's description - held to the same width by
 * `test/pickEntries.test.ts`.
 */
export const MENU_ROW_DESCRIPTIONS = {
  model: 'Which Claude model answers',
  effort: 'How hard Claude thinks before it answers',
  outputStyle: 'How Claude writes its answers',
  sendMode: 'What a message sent while Claude works does',
  compactWindow: 'When a long conversation is summarized',
  appearance: 'Strips, counters and how the transcript looks',
} as const;

/**
 * Reasoning levels, written the way every other row in the menu is written.
 *
 * The values are the CLI's and stay lowercase; only what is READ changes. They
 * were the one set of labels in Settings starting lower-case, sitting under
 * "Model" and "Sending mid-turn" - and `xhigh` is a flag name
 * rather than a phrase, which is why it is spelled out here.
 *
 * Anything the catalogue reports that is not in this list still gets a capital
 * rather than being dropped: the levels come from the model, so the list is
 * theirs to extend.
 */
export const EFFORT_LABELS: Record<string, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra high',
  max: 'Max',
  ultracode: 'Ultracode',
};

export function effortLabel(level: string): string {
  return EFFORT_LABELS[level] ?? level.charAt(0).toUpperCase() + level.slice(1);
}

/**
 * The levels a model offers, Ultracode included where it can run.
 *
 * Measured 2026-08-24: Opus, Fable and Sonnet report all five, and **Haiku
 * reports `supportsEffort` unset with no levels at all**. Ultracode is not a
 * level and never appears in that list, so it rides with xhigh - the models
 * that have one have the other. Before the catalogue, every choice.
 */
export function effortsFor(levels: readonly string[] | undefined): readonly string[] {
  return levels ? [...levels, ...(levels.includes('xhigh') ? ['ultracode'] : [])] : EFFORT_CHOICES;
}

/** What Ultracode is, said where it is chosen. */
const ULTRACODE_DESCRIPTION = 'Extra high, split across subagents';

/**
 * The levels as the effort track draws them. Ultracode is the one chip: it is
 * not a rung past Max, it is xhigh with the work spread over agents, so it
 * lights the track up to xhigh in its own colour.
 */
export function effortLevels(efforts: readonly string[]): PickLevel[] {
  return efforts.map((level) => ({
    value: level,
    label: effortLabel(level),
    ...(level === 'ultracode'
      ? { tone: 'ultracode', description: ULTRACODE_DESCRIPTION, fills: 'xhigh' }
      : {}),
  }));
}

export type SettingsTrigger = {
  label: string;
  tooltip: string;
  tone?: 'ultracode';
  /** The effort as a small meter after the name: rungs lit, of how many. */
  meter?: { lit: number; rungs: number };
};

/**
 * What the Settings trigger reads with the menu shut: the model that will
 * answer and how hard it will think. The model is a state, not only a
 * setting - the reason the row keeps permission mode and Remote in view - and
 * until 2026-10-18 it was only readable by opening the menu.
 *
 * Three states before the catalogue, because it is not there at first: a tab
 * learns its models from its own CLI once that has started, about two seconds
 * on a new tab and longer on a reopened one. Until then `Loading…`; and
 * `Settings` once the host says no catalogue is coming (the CLI could not
 * start), so a failed start does not read as one still loading forever. No
 * name is guessed before the catalogue lands: drawn from a guess, the menu
 * once showed a raw id that turned into a name on every reload.
 */
export function settingsTrigger(input: {
  models: ModelChoice[];
  model: string;
  effort: string;
  slot: EffortSlot;
  /** The host has answered for good: a live CLI's catalogue, or none at all. */
  settled: boolean;
}): SettingsTrigger {
  if (input.slot === 'unknown') {
    return { label: input.settled ? 'Settings' : 'Loading…', tooltip: 'Settings' };
  }
  const name = triggerModelName(input.models, input.model);
  if (input.slot !== 'shown') {
    return { label: name, tooltip: name };
  }
  // The same track the menu draws, in miniature: a letter code ("XH") had
  // to be learned, and a meter reads at a glance. The tooltip has the word.
  const levels = input.models.find((model) => model.value === input.model)?.supportedEffortLevels;
  const fill = levelFill({ options: effortLevels(effortsFor(levels)), value: input.effort });
  return {
    label: name,
    tooltip: `${name} · ${effortLabel(input.effort)}`,
    meter: { lit: fill.lit, rungs: fill.rungs },
    ...(input.effort === 'ultracode' ? { tone: 'ultracode' as const } : {}),
  };
}

/**
 * The model's own name. For `default` that is the model it resolves to: the
 * row's name is "Default (recommended)", which names no model at all.
 */
function triggerModelName(models: ModelChoice[], model: string): string {
  if (model === 'default') {
    return defaultRunsAs(models) || 'Default';
  }
  return modelNameFor(models, model) ?? model;
}

export const SEND_LABELS: Record<SendMode, { label: string; description: string }> = {
  steer: { label: 'Steer', description: 'Claude reads it at its next step' },
  interrupt: { label: 'Interrupt', description: 'Stops Claude and answers this instead' },
  queue: { label: 'Queue', description: 'Waits until Claude is done' },
};

/**
 * When the conversation is summarized to make room, in the words of someone
 * choosing it.
 *
 * Auto is the only one with a description: the numbers say what they do, and
 * what they share - a smaller one re-reads less on every step - is said once,
 * by the heading they sit under, rather than five times. Auto says WHO picks
 * rather than when: the CLI's own Auto moves with the account and the release
 * (see `COMPACT_WINDOWS`), so no fixed description of the point stays true. The note
 * about the next session goes on hover, as the rows' one caveat: the CLI reads
 * the window when a session starts.
 */
export const COMPACT_LABELS: Record<CompactWindow, { label: string; description?: string }> = {
  auto: { label: 'Auto', description: 'Chosen by Claude Code for each model' },
  '1m': { label: '1M tokens' },
  '600k': { label: '600K tokens' },
  '400k': { label: '400K tokens' },
  '300k': { label: '300K tokens' },
  '200k': { label: '200K tokens' },
};

/** The heading the fixed windows sit under. */
export const FIXED_COMPACT = 'A set size: smaller costs less per step';

/** What a row says on hover when it only takes effect in a new session. */
export const NEXT_SESSION = 'Starts with the next session.';

/** What the Auto-compact row says with the menu shut. */
export function compactDetail(window: CompactWindow): string {
  return window === 'auto' ? 'Auto' : window.toUpperCase();
}

/**
 * What each permission mode means, in the user's terms rather than the SDK's.
 * Named for what HAPPENS: 'dontAsk' in particular refuses rather than asks,
 * which "Read only" alone does not say.
 */
export const PERMISSION_LABELS: Record<
  PermissionChoice,
  { label: string; description: string; title?: string }
> = {
  // The rung above "Read only": it touches nothing either, and goes further by
  // saying what it intends first. It lives here rather than as a switch in
  // Settings because it always was this control's question - the mode the
  // picker used to show while plan mode was on was the one plan mode was
  // overriding, which is why that read as a control that did nothing.
  plan: {
    label: 'Plan mode',
    description: 'Plans first, then switches back to your usual mode',
  },
  acceptEdits: {
    label: 'Ask for commands',
    // The caveat is not pedantry: a saved `allow` rule pre-approves the call
    // before the dialog is ever consulted, so the panel can promise to ask and
    // then not ask, with nothing on screen to explain it.
    description: 'Edits go ahead; commands and web access ask',
    title: 'Anything a saved rule already allows goes ahead without asking.',
  },
  dontAsk: {
    label: 'Read only',
    description: 'Claude can only read; everything else is refused',
    title: 'Anything a saved rule already allows still runs.',
  },
  auto: {
    label: 'Auto',
    // Stops rather than asks: a refused action goes back to Claude with the
    // reason, and the card comes only when that keeps happening.
    description: 'A second model stops risky actions',
    title: 'Not every model and account has it. Without it, the session asks for commands instead.',
  },
  bypassPermissions: {
    label: 'Allow everything',
    description: 'Everything runs without asking',
  },
};

/**
 * The answer styles, in the words of someone choosing one.
 *
 * Each description says what CHANGES rather than what the style is called,
 * because the names alone do not separate them - "Explanatory" and "Learning"
 * read as near-synonyms and are not. Sizes are the measured cost each one adds
 * to the system prompt, which is also the only proof any of them applied: a
 * name the CLI does not know is accepted, reported back and ignored.
 *
 * Each row says in a few words what CHANGES. That a style starts with the
 * next session is on each row's hover (`NEXT_SESSION`): the style is a
 * section of the system prompt, fixed for the life of a session.
 */
export const OUTPUT_STYLE_LABELS: Record<string, { label: string; description: string }> = {
  default: {
    label: 'Default',
    description: 'Claude Code as it ships',
  },
  Concise: {
    label: 'Concise',
    description: 'Shorter answers, same quality of work',
  },
  Explanatory: {
    label: 'Explanatory',
    description: 'Explains its choices as it codes',
  },
  Learning: {
    label: 'Learning',
    description: 'Teaches, and asks you to write some code',
  },
  // A built-in too, not a custom style
  // (https://code.claude.com/docs/en/output-styles): it reached the menu from
  // the CLI's own list with no entry here, because a test had taken it for the
  // example of a custom one.
  Proactive: {
    label: 'Proactive',
    description: 'Asks less and gets on with routine work',
  },
};

/** The name for a style, whether or not it is one of the built-ins with a label. */
export function outputStyleName(style: string): string {
  return OUTPUT_STYLE_LABELS[style]?.label ?? style;
}

/**
 * What the Answer style row says with the menu shut.
 *
 * The row used to name the panel's own choice and nothing else, which is how
 * it came to read "Default" over a session that was running Concise - reported
 * with a screenshot on 2026-08-27. `default` here means "send no start
 * option", so the CLI falls back to `~/.claude/settings.json`, and where that
 * sets a style the session really is in it.
 *
 * The choice is NOT rewritten, for the reason `reconcileModel` does not
 * rewrite `default` either: it is a standing instruction to follow the
 * settings file, not a claim about which style that file names, and pinning it
 * would silently stop tracking a file the user later edits. So the row names
 * what the instruction resolves to instead, the way the model row already
 * names the model behind "Default model".
 *
 * Says nothing extra in the three cases where there is nothing to say: no
 * frame has arrived yet, the choice was explicit, or the CLI agrees.
 */
export function outputStyleDetail(chosen: string, inForce: string | undefined): string {
  const name = outputStyleName(chosen);
  if (chosen !== 'default' || !inForce || inForce === chosen) {
    return name;
  }
  return `${name} - ${outputStyleName(inForce)}`;
}
