import type { WorkItem } from './reducer/grouping';
import { plural } from '../plural';

/** The tools the summary names, by what doing them reads as. */
const COMMANDS = new Set(['Bash', 'PowerShell', 'BashOutput', 'KillShell']);
const SEARCHES = new Set(['Grep', 'Glob']);

type Group = { count: number; first: number; phrase: (count: number) => string };

/**
 * A folded work window's one line: "Ran 9 commands, read 6 files, edited 2
 * files, and 3 more steps". The three biggest groups by count, the rest as a
 * number; files are counted once however often they were read or edited;
 * thinking and narration are not steps, and the narration is said at the end as
 * notes ("· 2 notes").
 */
export function workSummary(items: readonly WorkItem[], longRunning: ReadonlySet<string>): string {
  const groups = new Map<string, Group>();
  const files = new Map<string, Set<string>>();
  const add = (key: string, index: number, phrase: Group['phrase'], file?: string) => {
    if (file !== undefined) {
      const seen = files.get(key) ?? new Set<string>();
      files.set(key, seen);
      if (seen.has(file)) {
        return;
      }
      seen.add(file);
    }
    const group = groups.get(key);
    if (group) {
      group.count += 1;
    } else {
      groups.set(key, { count: 1, first: index, phrase });
    }
  };

  let failed = 0;
  let running = 0;
  items.forEach((item, index) => {
    // Code that failed has no row of its own to carry an error status: the
    // call that ran it answered at once, and the failure came as this note.
    if (item.kind === 'note') {
      failed += item.failed ? 1 : 0;
      return;
    }
    if (item.kind === 'edit') {
      add('edit', index, (n) => `edited ${plural(n, 'file')}`, item.path);
      failed += item.status === 'error' ? 1 : 0;
      return;
    }
    if (item.kind !== 'tool') {
      return;
    }
    failed += item.status === 'error' ? 1 : 0;
    // Only a call that has run long enough to be worth naming
    // (`session/longRunning.ts`), the same rule the run of calls uses.
    running += longRunning.has(item.id) ? 1 : 0;
    if (COMMANDS.has(item.name)) {
      add('command', index, (n) => `ran ${plural(n, 'command')}`);
    } else if (item.name === 'Read') {
      add('read', index, (n) => `read ${plural(n, 'file')}`, item.detail || item.summary);
    } else if (SEARCHES.has(item.name)) {
      add('search', index, (n) => `searched ${n === 1 ? 'once' : plural(n, 'time')}`);
    } else if (item.name === 'WebSearch') {
      // Not "searched": beside Grep's "searched once" it read twice in a row.
      add('web', index, (n) => (n === 1 ? 'checked the web' : `checked the web ${n} times`));
    } else if (item.name === 'WebFetch') {
      add('fetch', index, (n) => `read ${plural(n, 'web page')}`);
    } else {
      add('other', index, (n) => plural(n, 'other step'));
    }
  });

  const named = [...groups.entries()].filter(([key]) => key !== 'other').map(([, group]) => group);
  named.sort((a, b) => b.count - a.count || a.first - b.first);
  // The three biggest, said in the order they were first done: a live
  // window's line then grows at its end rather than reshuffling every time
  // one count overtakes another.
  const shown = named.slice(0, 3).sort((a, b) => a.first - b.first);
  const rest = named.slice(3).reduce((sum, group) => sum + group.count, 0) + (groups.get('other')?.count ?? 0);
  const parts = shown.map((group) => group.phrase(group.count));
  let line: string;
  if (parts.length === 0) {
    line = `used ${plural(rest, 'tool')}`;
  } else if (rest > 0) {
    line = `${parts.join(', ')}, and ${plural(rest, 'more step')}`;
  } else if (parts.length === 1) {
    line = parts[0]!;
  } else {
    line = `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
  }
  line = line.charAt(0).toUpperCase() + line.slice(1);
  // Said the way the tool group said it: a folded window can hold a command
  // still running in the background, with its output and Stop behind the fold.
  if (running > 0) {
    line = `${line} · ${running} running`;
  }
  if (failed > 0) {
    line = `${line} · ${failed} failed`;
  }
  // The narration folded in with the work, counted the way the Claude desktop
  // app counts it ("· 2 notes"): without it nothing on the folded line says
  // there is text to read behind it. Asked for 2026-11-30.
  const notes = items.filter((item) => item.kind === 'text').length;
  return notes > 0 ? `${line} · ${plural(notes, 'note')}` : line;
}
