/**
 * The auto-memory on disk, and which of it a session can afford to carry.
 *
 * Claude Code writes one file per remembered fact under
 * `~/.claude/projects/<slug>/memory/`, plus a `MEMORY.md` index holding one
 * line per file. Measured 2026-08-27 with `scripts/probe-memory-answer.mjs`:
 * **only the index reaches the model.** Asked, with every tool taken away, for
 * a detail that lives in a memory BODY, a session answers "not in context" and
 * names the index line instead. So the model knows a memory exists and has to
 * go and open it, which is exactly what the owner reported.
 *
 * The CLI does have a recall supervisor that would surface bodies on its own -
 * `SDKMemoryRecallMessage` exists for it - and it has never run here.
 * No stored transcript here holds a `relevant_memories` attachment, terminal
 * sessions included. So this is not something the panel broke and not
 * something it can switch on.
 *
 * What the panel CAN do is put the bodies in front of the model itself. The
 * machinery is already here and already measured: `planDriftHooks` injects
 * text on `UserPromptSubmit` through `additionalContext`, and
 * `scripts/probe-hooks.mjs gate` showed the model reading it back.
 *
 * This file is the deciding half of that, and is pure on purpose - no reads,
 * no clock, no paths of its own - because what it decides is a budget, and a
 * budget is the one thing here worth having tests for.
 */

/** The file the CLI writes its one-line-per-memory index into. */
export const MEMORY_INDEX = 'MEMORY.md';

/**
 * A memory file's front matter, and the Markdown after it.
 *
 * One pattern for the host, which reads `pinned:` and `modified:` out of the
 * front, and the panel, which draws the body - the two had their own until
 * 2026-10-13 and disagreed about a closing line like `---- not a fence`. The
 * fence is a line of exactly `---`, trailing spaces allowed, and a file
 * without one is all body.
 */
export function splitFrontMatter(text: string): { front: string; body: string } {
  const match = /^---\r?\n(?:([\s\S]*?)\r?\n)?---[^\S\r\n]*(?:\r?\n|$)/.exec(text);
  return match ? { front: match[1] ?? '', body: text.slice(match[0].length) } : { front: '', body: text };
}

/**
 * Roughly four characters to a token.
 *
 * Deliberately rough, and deliberately not a tokenizer. The number decides how
 * many memories to carry, so being 15% out costs one memory either way, while
 * shipping a tokenizer to find that out costs a dependency and a startup. It
 * is a budget, not an invoice.
 */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/**
 * The name to draw when a file change lands inside the memory directory, or
 * nothing when it is an ordinary file.
 *
 * The model writes its own memories, and until now that arrived in the
 * transcript as a `Write` to an absolute path under `~/.claude/projects/...`,
 * outside the workspace, so `displayPath` had nothing to shorten it against
 * and the row read as an unexplained write to somewhere far away. It is the
 * one write in a session that is not a change to the project at all.
 *
 * Compared case-insensitively and with either separator, because the CLI
 * reports `file_path` with forward slashes even on Windows while the directory
 * this is measured against comes from `path.join`.
 */
export function rememberedName(file: string, memoryDir: string | undefined): string | undefined {
  if (!memoryDir) {
    return undefined;
  }
  const flat = (value: string) => value.split(String.fromCharCode(92)).join('/').toLowerCase();
  const dir = flat(memoryDir).replace(/\/+$/, '');
  const target = flat(file);
  if (!target.startsWith(`${dir}/`)) {
    return undefined;
  }
  const stem = file.split(/[\\/]/).pop() ?? '';
  // The index is not a memory. It is rewritten every time one is saved, and a
  // row saying "Remembered: MEMORY" beside the real one would be the same
  // event counted twice.
  const name = stem.replace(/\.md$/i, '');
  return name === MEMORY_INDEX.replace(/\.md$/i, '') ? undefined : name;
}

/** One memory file, as read off disk. */
export type MemoryFile = {
  /** Absolute path, which is also what the panel shows and can open. */
  path: string;
  /** The file stem, which is the `name:` the index links by. */
  name: string;
  /** Whole file, front matter and all. */
  body: string;
  /**
   * When it last changed. Epoch milliseconds, from the front matter if it
   * carries a `modified:` and from the filesystem otherwise - one of the
   * thirteen memories in this project has no such field, so a reader that
   * needed one would sort that file arbitrarily.
   */
  modified: number;
  /**
   * `pinned: true` in the front matter - carry this one before the rest.
   *
   * The one lever that generalises. A small folder fits whole; a large one can
   * hold twenty budgets of files that are nearly all of one type. So nothing
   * DERIVED from a memory - not its type, not its date, not its size - orders
   * it: a static rule picks a few and is a lottery among the rest.
   *
   * A pin works the same in both, which is the whole argument
   * for it over the type-ranking it replaced.
   */
  pinned?: boolean;
};

export type BudgetedMemories = {
  /** In context, in the order they will be written out. */
  loaded: MemoryFile[];
  /** Left out because the budget ran out. Still named in the index. */
  overBudget: MemoryFile[];
  /** Left out for being too large to be a memory at all. */
  oversized: MemoryFile[];
  /** What `loaded` costs. */
  tokens: number;
  /**
   * The budget it was selected under, carried so the notice below can size
   * itself against the user's setting rather than against a constant.
   */
  budget: number;
};

export type BudgetLimits = {
  /** Total to spend on bodies. Zero means carry none. */
  budget: number;
  /**
   * The most one memory may take, as a fraction of the budget.
   *
   * A single huge file would otherwise swallow the whole allowance and push
   * out a dozen useful ones. Something that big is a document rather than a
   * memory, and the index still names it.
   */
  largestShare: number;
};

export const DEFAULT_LIMITS: BudgetLimits = { budget: 8000, largestShare: 0.4 };

/**
 * Which memories fit: pinned first, then newest.
 *
 * A pin is the only ordering signal here that is DECLARED rather than
 * derived, and it exists because nothing derived survives a large corpus -
 * see `MemoryFile.pinned` for why. It is also deliberately
 * one-directional: there is no way to say "never load this". Many memories
 * are corrections to how the model works, and a model able to push "do not do X"
 * out of its own next context is a model that can quietly unlearn a
 * correction - invisibly, because the next session simply repeats the defect
 * and never learns it was warned. Promotion at worst spends budget. Exclusion
 * stays with the budget, which is a number the user sets.
 *
 * Newest first is a TIEBREAKER doing a tiebreaker's job, not a claim that
 * recent means relevant. Measured on this project the same day: all thirteen
 * memories were written inside three days, so recency orders nothing here at
 * all. It earns its place only on a corpus large enough to overflow the
 * budget, and even there it has a known bias - a memory stops being edited
 * precisely when it has turned out to be true, so the oldest files are often
 * the most durable rules and the newest are the churn. That bias is why the
 * budget is the mechanism and recency is only the order: on any corpus small
 * enough to fit, every memory is carried and the ordering never decides
 * anything.
 *
 * Ties break toward the smaller file, so a budget that is nearly spent takes
 * two more memories rather than one.
 */
export function selectMemories(
  files: readonly MemoryFile[],
  limits: BudgetLimits = DEFAULT_LIMITS
): BudgetedMemories {
  const cap = Math.floor(limits.budget * limits.largestShare);
  const oversized: MemoryFile[] = [];
  const candidates: MemoryFile[] = [];
  for (const file of files) {
    // A pin overrides `largestShare` and NOT the budget, and the line between
    // the two is the whole of what a pin means. `largestShare` is a guess
    // this file makes about what counts as a memory rather than a document -
    // and one important memory just over that size is what the guess costs
    // when it is wrong: it could not load at any date, however few there were.
    // Overriding a guess is
    // what the pin is for. The budget is not a guess - it is a setting, and a
    // number the user chose to spend, so no field in a file may exceed it.
    (!file.pinned && estimateTokens(file.body) > cap ? oversized : candidates).push(file);
  }

  const byRecency = (a: MemoryFile, b: MemoryFile) =>
    b.modified - a.modified || estimateTokens(a.body) - estimateTokens(b.body);
  const ordered = [...candidates].sort(
    (a, b) => Number(b.pinned ?? false) - Number(a.pinned ?? false) || byRecency(a, b)
  );

  const loaded: MemoryFile[] = [];
  const overBudget: MemoryFile[] = [];
  let tokens = 0;
  for (const file of ordered) {
    const cost = estimateTokens(file.body);
    // Keeps going rather than stopping at the first miss: a large memory near
    // the front should not shut out the small ones behind it.
    if (tokens + cost <= limits.budget) {
      loaded.push(file);
      tokens += cost;
    } else {
      overBudget.push(file);
    }
  }
  return { loaded, overBudget, oversized, tokens, budget: limits.budget };
}

/**
 * The share of the budget the leftover notice may spend naming what was cut.
 *
 * The list is all-or-nothing against it, and that is the point rather than a
 * simplification. A PARTIAL list of what is missing is the exact failure this
 * whole file is written against: twelve names under "the rest" reads as the
 * rest, the same way a truncated set of bodies reads as the whole set. So
 * either every cut file is named, or none is and the index is the pointer.
 *
 * A SHARE rather than a constant, because a constant is a second budget
 * sitting beside the one the user set, and it decides whether a shipped
 * feature exists at all: at 155 memories the names come to 4466 tokens, so
 * they are suppressed either way - but a fixed number would also have to be
 * re-chosen every time `memoryTokenBudget` moves, and nothing would say so.
 */
const NAMES_SHARE = 0.05;

/**
 * The text handed to the model, or nothing when there is none to hand.
 *
 * Says what was left out, and says it even when nothing was. That is not
 * politeness: a list with a silent cap reads as the whole list, and a model
 * that believes it has every memory has no reason to open the index. Naming
 * the count and the reason is what keeps the `Read` path deliberate.
 *
 * **And it names the cut files, not only the count.** The count alone leaves
 * the reader a diff to do: `MEMORY_INDEX` loads separately and lists all of
 * them, so working out WHICH lines have no body in context means matching the
 * index against the `--- memory:` headers above, by hand, at exactly the
 * moment the decision to open a file is being made. Naming them costs a line
 * each and settles it. Reported from the owner's Mac, 2026-08-31.
 *
 * Two things follow from that being the reason. The wording says the bodies
 * are NOT here rather than listing what exists, because the list is a prompt
 * to read and must not read as a substitute for reading. And it carries the
 * PATH, which the loaded memories print and the cut ones otherwise leave the
 * reader to construct - they are the ones that need opening.
 *
 * The path is also what makes the notice self-sufficient. Saying "all of them
 * are in the index" is a claim about a file this module deliberately does not
 * read, and it is false the moment a memory is written without its index line
 * - quietly false, in the direction of a memory that cannot be found at all.
 *
 * **And it is where the pin is documented, because there is nowhere else.**
 * The instructions a session gets for WRITING a memory are the CLI's, and the
 * CLI knows nothing about `pinned:`. So the field
 * existed in the reader and in a settings description, and in no text any
 * session could see. Tested by the owner the same evening on his Mac: he asked
 * a session to pin a memory and it answered that there was no such thing,
 * which was the correct answer to what it had been given. A feature nothing
 * announces is not shipped. This block is the only channel the panel owns that
 * reaches every session, so the sentence goes here.
 *
 * Scoped rather than open, and the scope is the same asymmetry the pin itself
 * has. A `project` or `reference` memory promoted on a model's own initiative
 * costs budget at worst. `feedback` and `user` are the corrections, and a
 * model deciding for itself which of those to keep in front of it is the thing
 * this design refuses - so those are named as the user's to ask for.
 */
export function memoryContext(selection: BudgetedMemories): string | undefined {
  if (selection.loaded.length === 0) {
    return undefined;
  }
  const cut = [...selection.overBudget, ...selection.oversized];
  const parts = [
    'Your auto-memory for this project, loaded in full rather than as the index alone.',
    'These are things you recorded in earlier sessions; use them where they apply.',
    'A memory is carried before the others, and exempt from the per-memory size cap, when',
    'its front matter carries `pinned: true` - add that line to one that must always be',
    'here. Pinning a `project` or `reference` memory is yours to decide; a `feedback` or',
    '`user` one records a correction the user gave you, so pin one of those when asked and',
    'do not unpin any of them. There is no way to suppress a memory and that is deliberate.',
    '',
  ];
  for (const file of selection.loaded) {
    parts.push(`--- memory: ${file.name} (${file.path})`, file.body.trim(), '');
  }
  if (cut.length > 0) {
    const names = cut.map((file) => `- ${file.name} (${file.path})`).join('\n');
    const head =
      `${selection.loaded.length} of ${selection.loaded.length + cut.length} memories are ` +
      `above; the remaining ${cut.length} did not fit the context budget, so their bodies ` +
      'are NOT in context.';
    parts.push(
      estimateTokens(names) <= selection.budget * NAMES_SHARE
        ? `${head} These are the files, and each is one Read away:\n${names}\n` +
            `${MEMORY_INDEX} loads separately and has a one-line description of each.`
        : `${head} Every one of them is listed in ${MEMORY_INDEX} with a one-line ` +
            'description - read a file directly if its line looks relevant.'
    );
    // A pin that did not load is a different report from a memory that did
    // not load, and merging the two would bury it. It means the pins alone
    // over-subscribe the budget, so no amount of reading fixes it and no
    // future session will do better - the answer is a setting or one fewer
    // pin, and only a person can make either.
    const pins = cut.filter((file) => file.pinned);
    if (pins.length > 0) {
      parts.push(
        `${pins.length} of those ${pins.length === 1 ? 'is' : 'are'} pinned and still did ` +
          'not fit, which means the pinned memories alone exceed the budget. Say so - ' +
          'raising claudeCodeCompanion.memoryTokenBudget or unpinning one is a decision ' +
          'for the user, not something to work around.'
      );
    }
  }
  return parts.join('\n');
}
