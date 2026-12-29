import { describe, it, expect } from 'vitest';
import {
  commandAt,
  replaceMention,
  shortlistCommands,
  mentionAt,
  moveHighlight,
  rankCommands,
  rankMatches,
  removeMention,
} from '../webview-ui/src/mentions';

describe('mentionAt', () => {
  it('finds one being typed at the end of the draft', () => {
    const text = 'look at @Comp';
    expect(mentionAt(text, text.length)).toEqual({ start: 8, query: 'Comp' });
  });

  it('finds an empty one, so the list opens the moment @ is typed', () => {
    expect(mentionAt('look at @', 9)).toEqual({ start: 8, query: '' });
  });

  it('finds one at the very start of the draft', () => {
    expect(mentionAt('@a.ts', 5)).toEqual({ start: 0, query: 'a.ts' });
  });

  it('finds one the caret sits inside, not only at the end', () => {
    // Clicking back into a half-typed mention should reopen the list.
    expect(mentionAt('@Composer.tsx and more', 5)).toEqual({ start: 0, query: 'Comp' });
  });

  it('is not an email address or a decorator', () => {
    // Popping a file list open in the middle of one is worse than never
    // offering it: an @ mid-word is almost never a file search.
    expect(mentionAt('user@example.com', 16)).toBeUndefined();
    expect(mentionAt('read@Injectable', 15)).toBeUndefined();
  });

  it('ends at whitespace, because a mention is one token', () => {
    expect(mentionAt('@src/a.ts and then', 18)).toBeUndefined();
  });

  it('ends at a quote, which only a dropped path carries', () => {
    expect(mentionAt('"my docs/a.ts', 13)).toBeUndefined();
  });

  it('is nothing when there is no @ at all', () => {
    expect(mentionAt('just some words', 15)).toBeUndefined();
    expect(mentionAt('', 0)).toBeUndefined();
  });

  it('takes the nearest @ when there are several', () => {
    const text = '@one @two';
    expect(mentionAt(text, text.length)).toEqual({ start: 5, query: 'two' });
  });
});

describe('removeMention', () => {
  it('takes the mention out rather than replacing it with the path', () => {
    // The path becomes a chip; leaving it in the text too would send it twice.
    // The trailing space stays: the question usually follows the file, and
    // taking it away means typing it again.
    expect(removeMention('look at @Comp', { start: 8, query: 'Comp' })).toBe('look at ');
  });

  it('does not leave a double space behind', () => {
    expect(removeMention('look at @Comp now', { start: 8, query: 'Comp' })).toBe('look at now');
  });

  it('leaves a draft that was only a mention empty', () => {
    expect(removeMention('@Comp', { start: 0, query: 'Comp' })).toBe('');
  });

  it('keeps everything on both sides otherwise', () => {
    expect(removeMention('a @b c', { start: 2, query: 'b' })).toBe('a c');
  });
});

describe('rankMatches', () => {
  const paths = [
    'src/components/deep/nested/Composer.helpers.ts',
    'src/components/Composer.tsx',
    'docs/composer-notes.md',
    'src/other/thing.ts',
  ];

  it('puts a hit on the file name before one buried in the path', () => {
    expect(rankMatches(paths, 'composer')[0]).toBe('src/components/Composer.tsx');
  });

  it('prefers a name that starts with the query', () => {
    const ranked = rankMatches(['a/xComposer.ts', 'b/Composer.ts'], 'composer');
    expect(ranked[0]).toBe('b/Composer.ts');
  });

  it('breaks a tie on the shorter path', () => {
    const ranked = rankMatches(['very/deep/nested/Composer.tsx', 'src/Composer.tsx'], 'composer');
    expect(ranked[0]).toBe('src/Composer.tsx');
  });

  it('ignores case, since nobody types the capital', () => {
    expect(rankMatches(paths, 'COMPOSER')[0]).toBe('src/components/Composer.tsx');
  });

  it('leaves the order stable when nothing has been typed yet', () => {
    expect(rankMatches(['b.ts', 'a.ts'], '')).toEqual(['a.ts', 'b.ts']);
  });

  it('answers a bare @ with what was recently looked at, in that order', () => {
    // The alphabet is the least useful ordering there is: a bare @ in a fresh
    // workspace once listed eight readmes out of node_modules.
    const recent = ['src/b.ts', 'src/a.ts'];
    expect(rankMatches(['src/a.ts', 'src/b.ts', 'src/c.ts'], '', recent)).toEqual([
      'src/b.ts',
      'src/a.ts',
      'src/c.ts',
    ]);
  });

  it('breaks a tie on recency before anything else', () => {
    // The file open in the next tab is a better guess than an identically
    // named one three folders away.
    const paths = ['deep/nested/thing/a.ts', 'src/a.ts'];
    expect(rankMatches(paths, 'a', ['deep/nested/thing/a.ts'])[0]).toBe('deep/nested/thing/a.ts');
  });

  it('does not let recency outrank a better match', () => {
    // Recency decides ties; it does not promote a file that matches worse.
    const ranked = rankMatches(['docs/notes-about-composer.md', 'src/Composer.tsx'], 'composer', [
      'docs/notes-about-composer.md',
    ]);
    expect(ranked[0]).toBe('src/Composer.tsx');
  });

  it('ignores a recent file that is not among the matches', () => {
    expect(rankMatches(['a.ts'], '', ['gone.ts', 'a.ts'])).toEqual(['a.ts']);
  });

  it('does not drop the non-matching ones, only ranks them', () => {
    // The host decides what matches; this only decides what is worth seeing
    // first, and silently losing a result the host returned would be worse.
    expect(rankMatches(paths, 'composer')).toHaveLength(paths.length);
  });
});

describe('moveHighlight', () => {
  it('wraps at both ends, so the list is a loop', () => {
    expect(moveHighlight(0, -1, 3)).toBe(2);
    expect(moveHighlight(2, 1, 3)).toBe(0);
  });

  it('moves one at a time in between', () => {
    expect(moveHighlight(0, 1, 3)).toBe(1);
    expect(moveHighlight(2, -1, 3)).toBe(1);
  });

  it('stays put with nothing to move through', () => {
    expect(moveHighlight(0, 1, 0)).toBe(0);
  });
});

describe('commandAt', () => {
  it('opens on a slash at the very start', () => {
    expect(commandAt('/rev', 4)).toEqual({ start: 0, query: 'rev' });
    expect(commandAt('/', 1)).toEqual({ start: 0, query: '' });
  });

  it('opens on a slash after a space, part-way through a draft', () => {
    // Reported 2026-08-25: nothing opened unless the draft BEGAN with the
    // slash, so a command could not be reached once anything had been typed.
    expect(commandAt('and /clear', 10)).toEqual({ start: 4, query: 'clear' });
    expect(commandAt('после текста /c', 15)).toEqual({ start: 13, query: 'c' });
    // A newline is a word boundary too.
    expect(commandAt('first line\n/rev', 15)).toEqual({ start: 11, query: 'rev' });
  });

  it('is still not a path separator', () => {
    // The reason the rule existed, and it survives: what disqualifies a slash
    // is a WORD in front of it, not its position in the draft.
    expect(commandAt('look at src/components/x', 24)).toBeUndefined();
    expect(commandAt('src/', 4)).toBeUndefined();
    expect(commandAt('a/b/c', 5)).toBeUndefined();
  });

  it('ends once the command has arguments', () => {
    expect(commandAt('/verify-ui the composer', 23)).toBeUndefined();
    expect(commandAt('and /clear now', 14)).toBeUndefined();
  });

  it('reads the caret, not the end of the draft', () => {
    // Typing into the middle of an existing sentence: everything after the
    // caret is not part of what is being typed.
    expect(commandAt('and /cl more text', 7)).toEqual({ start: 4, query: 'cl' });
  });

  it('is nothing for an ordinary draft', () => {
    expect(commandAt('just words', 10)).toBeUndefined();
    expect(commandAt('', 0)).toBeUndefined();
  });
});

describe('replaceMention', () => {
  it('swaps what was typed for what was chosen, keeping the rest', () => {
    // The whole draft used to be overwritten, which was harmless only while a
    // command could not start anywhere but position 0.
    expect(replaceMention('and /cl', { start: 4, query: 'cl' }, '/clear ')).toBe('and /clear ');
    expect(replaceMention('and /cl more', { start: 4, query: 'cl' }, '/clear ')).toBe(
      'and /clear  more'
    );
  });

  it('is the same as overwriting when the command is the whole draft', () => {
    expect(replaceMention('/cl', { start: 0, query: 'cl' }, '/clear ')).toBe('/clear ');
  });

  it('takes an agent ask, which is prose rather than a command', () => {
    expect(replaceMention('now /pl', { start: 4, query: 'pl' }, 'Use the Plan agent to ')).toBe(
      'now Use the Plan agent to '
    );
  });
});

describe('shortlistCommands', () => {
  const many = (group: string, count: number) =>
    Array.from({ length: count }, (_, at) => ({ group, name: `${group}-${at}` }));

  it('gives every group a look instead of filling up on the first', () => {
    // The bug: eleven agents and forty skills came first in the group order,
    // so a blind slice of twenty never reached the CLI's own commands and they
    // were unreachable - not last, absent.
    const ranked = [...many('Agents', 11), ...many('Skills', 40), ...many('Commands', 30)];
    const shown = shortlistCommands(ranked, 20);
    expect(shown.length).toBe(20);
    for (const group of ['Agents', 'Skills', 'Commands']) {
      expect(shown.some((entry) => entry.group === group)).toBe(true);
    }
  });

  it('wastes nothing on a group with fewer matches than its share', () => {
    // One agent must not reserve five slots. The others take what it leaves.
    const ranked = [...many('Agents', 1), ...many('Skills', 40)];
    const shown = shortlistCommands(ranked, 10);
    expect(shown.length).toBe(10);
    expect(shown.filter((entry) => entry.group === 'Agents').length).toBe(1);
    expect(shown.filter((entry) => entry.group === 'Skills').length).toBe(9);
  });

  it('keeps each group in the rank order it was given', () => {
    const ranked = [...many('Skills', 3), ...many('Commands', 3)];
    const shown = shortlistCommands(ranked, 6);
    expect(shown.filter((e) => e.group === 'Skills').map((e) => e.name)).toEqual([
      'Skills-0',
      'Skills-1',
      'Skills-2',
    ]);
  });

  it('behaves like a plain slice when there is only one group', () => {
    expect(shortlistCommands(many('Skills', 40), 3).map((e) => e.name)).toEqual([
      'Skills-0',
      'Skills-1',
      'Skills-2',
    ]);
  });

  it('answers an empty list rather than throwing', () => {
    expect(shortlistCommands([], 20)).toEqual([]);
    expect(shortlistCommands(many('Skills', 5), 0)).toEqual([]);
    // Fewer entries than the limit is not a reason to loop forever.
    expect(shortlistCommands(many('Skills', 2), 20).length).toBe(2);
  });
});

describe('rankCommands', () => {
  const commands = [
    { name: 'superpowers:brainstorming' },
    { name: 'batch' },
    { name: 'claude-md-management:revise-claude-md' },
    { name: 'debug' },
  ];

  it('prefers a name that starts with the query', () => {
    expect(rankCommands(commands, 'ba')[0].name).toBe('batch');
  });

  it('matches the command half of a plugin command', () => {
    // People type "brainstorming", not "superpowers:brainstorming".
    expect(rankCommands(commands, 'brain')[0].name).toBe('superpowers:brainstorming');
  });

  it('drops what does not match at all', () => {
    expect(rankCommands(commands, 'zzz')).toEqual([]);
  });

  it('keeps everything when nothing has been typed', () => {
    expect(rankCommands(commands, '')).toHaveLength(commands.length);
  });

  it('breaks a tie on the shorter name', () => {
    const ranked = rankCommands([{ name: 'debugging-notes' }, { name: 'debug' }], 'debug');
    expect(ranked[0].name).toBe('debug');
  });
});
