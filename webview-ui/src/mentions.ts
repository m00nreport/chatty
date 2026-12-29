/**
 * Typing `@` to reach a file.
 *
 * The keyboard route to the chip a drop already makes: what gets attached is
 * the same `FileChip`, so the message that goes out is identical either way.
 * Only the finding differs.
 *
 * Everything here is pure. The popup is easy to look at and hard to reason
 * about; where the caret is and what counts as a mention is the reverse.
 */

/** How much of a name is needed before the workspace is searched. */
export const MIN_QUERY = 0;

/** An `@` the caret is currently inside, and what has been typed after it. */
export type Mention = {
  /** Index of the `@` itself. */
  start: number;
  /** What follows it, up to the caret. */
  query: string;
};

/**
 * The mention being typed, if any.
 *
 * An `@` only starts one at a word boundary: an email address and a decorator
 * are not file searches, and popping a file list open in the middle of
 * `user@example.com` is worse than never offering one.
 */
export function mentionAt(text: string, caret: number): Mention | undefined {
  for (let index = caret - 1; index >= 0; index--) {
    const character = text[index];
    if (character === '@') {
      const before = index > 0 ? text[index - 1] : ' ';
      if (!/\s/.test(before)) {
        return undefined;
      }
      return { start: index, query: text.slice(index + 1, caret) };
    }
    // A mention is one token. Whitespace ends it, and so does a quote - a
    // quoted path came from a drop, not from typing.
    if (/[\s"]/.test(character)) {
      return undefined;
    }
  }
  return undefined;
}

/**
 * The draft with the mention taken out. The path does not replace it inline:
 * it becomes a chip, and leaving `@src/a.ts` behind in the text would send the
 * same path twice.
 */
export function removeMention(text: string, mention: Mention): string {
  const after = mention.start + 1 + mention.query.length;
  const head = text.slice(0, mention.start);
  const tail = text.slice(after);
  // Two spaces where a word was removed from between them reads as a typo.
  return /\s$/.test(head) && /^\s/.test(tail) ? head + tail.slice(1) : head + tail;
}

/**
 * Order matches so the most likely one is first.
 *
 * Two axes, and they are different questions. How WELL a path matches what was
 * typed is the first: a hit on the file's own name beats one buried in its
 * directory. How RECENTLY it was looked at is the second, and it decides ties
 * - the file open in the next tab is a better guess than an identically-named
 * one three folders away. With nothing typed yet every path scores the same,
 * so recency is all that is left, which is exactly what a bare `@` should
 * answer with.
 */
export function rankMatches(paths: string[], query: string, recent: string[] = []): string[] {
  const needle = query.toLowerCase();
  const recency = new Map(recent.map((path, index) => [path, index]));
  const score = (path: string) => {
    const lower = path.toLowerCase();
    const name = lower.slice(lower.lastIndexOf('/') + 1);
    if (!needle) {
      return 2;
    }
    if (name.startsWith(needle)) {
      return 0;
    }
    if (name.includes(needle)) {
      return 1;
    }
    return 2;
  };
  // Length of the whole path is too crude a tie-break on its own:
  // `docs/composer-notes.md` is shorter than `src/components/Composer.tsx` and
  // a far looser match for "composer".
  const nameLength = (path: string) => path.slice(path.lastIndexOf('/') + 1).length;
  const seen = (path: string) => recency.get(path) ?? Number.MAX_SAFE_INTEGER;
  return [...paths].sort(
    (a, b) =>
      score(a) - score(b) ||
      seen(a) - seen(b) ||
      nameLength(a) - nameLength(b) ||
      a.length - b.length ||
      a.localeCompare(b)
  );
}

/** Where the highlight goes after a key, wrapping at both ends. */
export function moveHighlight(current: number, delta: number, count: number): number {
  if (count === 0) {
    return 0;
  }
  return (current + delta + count) % count;
}

/**
 * A slash command being typed, if the caret is inside one.
 *
 * At a word boundary, the same rule `mentionAt` uses for `@` and for the same
 * reason. It used to be the very start of the draft only, on the grounds that
 * a `/` elsewhere is a path separator - true of `src/components/x`, where the
 * slash has a word in front of it, and not true of a slash after a space,
 * which is what someone typing a command halfway through a thought produces.
 * Reported 2026-08-25: nothing opened at all unless the draft began with it.
 *
 * Still one token: once there is a space the command has been chosen and what
 * follows is its arguments.
 */
export function commandAt(text: string, caret: number): Mention | undefined {
  for (let index = caret - 1; index >= 0; index--) {
    const character = text[index];
    if (character === '/') {
      const before = index > 0 ? text[index - 1] : ' ';
      return /\s/.test(before) ? { start: index, query: text.slice(index + 1, caret) } : undefined;
    }
    if (/\s/.test(character)) {
      return undefined;
    }
  }
  return undefined;
}

/**
 * The draft with what was being typed swapped for what was chosen.
 *
 * Replacing the WHOLE draft is what this is not, and that mattered the moment
 * a command could start anywhere but position 0: picking one would have taken
 * the sentence in front of it with it. Splicing also means the panel only ever
 * writes what the user could have typed by hand, which is the difference
 * between completing a command and executing one.
 */
export function replaceMention(text: string, mention: Mention, insert: string): string {
  const after = mention.start + 1 + mention.query.length;
  return text.slice(0, mention.start) + insert + text.slice(after);
}

/**
 * The entries to show, with every group given a look.
 *
 * Ranking then sorting by group then slicing is what this replaces, and the
 * slice was blind to the sort: with eleven agents and forty-odd skills ahead
 * of them in the group order, the CLI's own commands filled no slot of the
 * twenty and were unreachable - reported 2026-08-25 as "the built-in commands
 * are not there at all". The ORDER was deliberate, the disappearance was not.
 *
 * Round-robin rather than a quota, so a group with two matches wastes nothing
 * and a group with forty does not crowd the rest out. `ranked` is expected in
 * rank order; each group keeps that order, and the caller sorts the result
 * back into group order to draw it.
 */
export function shortlistCommands<T extends { group: string }>(
  ranked: readonly T[],
  limit: number
): T[] {
  const queues = new Map<string, T[]>();
  for (const entry of ranked) {
    const queue = queues.get(entry.group);
    if (queue) {
      queue.push(entry);
    } else {
      queues.set(entry.group, [entry]);
    }
  }
  const lists = [...queues.values()];
  const taken: T[] = [];
  for (let round = 0; taken.length < limit && lists.some((l) => l.length > round); round++) {
    for (const list of lists) {
      if (taken.length >= limit) {
        break;
      }
      if (list.length > round) {
        taken.push(list[round]);
      }
    }
  }
  return taken;
}

/**
 * Rank commands by how well the name matches, then by how short it is - a
 * shorter name containing the query is a tighter match than a longer one.
 */
export function rankCommands<T extends { name: string }>(commands: T[], query: string): T[] {
  const needle = query.toLowerCase();
  const score = (name: string) => {
    const lower = name.toLowerCase();
    if (!needle) {
      return 0;
    }
    if (lower.startsWith(needle)) {
      return 0;
    }
    // A plugin command is `plugin:command`, and people type the command half.
    if (lower.slice(lower.indexOf(':') + 1).startsWith(needle)) {
      return 1;
    }
    return lower.includes(needle) ? 2 : 3;
  };
  return commands
    .filter((command) => score(command.name) < 3)
    .sort(
      (a, b) =>
        score(a.name) - score(b.name) || a.name.length - b.name.length || a.name.localeCompare(b.name)
    );
}
