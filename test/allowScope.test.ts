import { describe, it, expect } from 'vitest';
import { IN_PROCESS_SERVERS, READ_ONLY_TOOLS, preapprovedAllowRules } from '../src/sessionManager/sessionOptions';

/** Every server of ours, as a session with every switch on registers them. */
const ALL = IN_PROCESS_SERVERS.map((entry) => entry.name);

/**
 * The pre-approved allow list, and the one input that used to widen it to
 * everything.
 *
 * `sessionOptions.ts` records what was measured on 2026-08-26: an allow rule
 * short-circuits `canUseTool` entirely, so a matching call draws NO card, in
 * every permission mode including the one the composer labels "Read only". A
 * bare `Read` therefore means "read anything on this machine, silently", and
 * the rules are scoped to the open folder for exactly that reason.
 *
 * The scoping assumed `cwd` was a project folder. It is not always: with no
 * folder open, `workspaceFolder()` falls back to `process.cwd()`, which for a
 * GUI-launched editor is routinely a filesystem root. Stripping the trailing
 * slash off `/` leaves an empty scope and `Read(/**)` - the bare rule again,
 * wearing a scope.
 *
 * So the rule here is fail-closed: a scope that cannot name a folder gets no
 * read-only grant at all, and every read draws its ordinary card. Losing the
 * convenience is the right trade when the alternative is granting the disk.
 */
/**
 * Every rule that is a read grant, ignoring the in-process tools.
 *
 * The list is imported rather than re-typed. It used to be a second copy of
 * the four names living in this file, which is a hand-maintained enumeration
 * of the kind the case at the bottom already learned not to write.
 */
function readGrants(rules: string[]): string[] {
  return rules.filter((rule) => READ_ONLY_TOOLS.some((tool) => rule.startsWith(`${tool}(`)));
}

describe('the pre-approved allow rules', () => {
  it('scopes each read tool to a real project folder', () => {
    const rules = preapprovedAllowRules('/home/me/proj', ALL);
    expect(readGrants(rules)).toEqual([
      'Read(/home/me/proj/**)',
      'Grep(/home/me/proj/**)',
      'Glob(/home/me/proj/**)',
      'NotebookRead(/home/me/proj/**)',
    ]);
  });

  it('grants no read at all from a posix root', () => {
    // '/' strips to '', and `Read(/**)` is the whole disk.
    expect(readGrants(preapprovedAllowRules('/', ALL))).toEqual([]);
  });

  // A backslash separates folders on Windows only.
  it.runIf(process.platform === 'win32')('grants no read at all from a bare drive', () => {
    expect(readGrants(preapprovedAllowRules('C:\\', ALL))).toEqual([]);
    expect(readGrants(preapprovedAllowRules('C:', ALL))).toEqual([]);
  });

  it('grants no read from a file server with no share named', () => {
    // `Read(//nas/**)` is every share on the box, which is not a folder.
    expect(readGrants(preapprovedAllowRules('//nas', ALL))).toEqual([]);
  });

  it('still grants one for a real folder on a share', () => {
    expect(readGrants(preapprovedAllowRules('//nas/team/proj', ALL))).toEqual([
      'Read(//nas/team/proj/**)',
      'Grep(//nas/team/proj/**)',
      'Glob(//nas/team/proj/**)',
      'NotebookRead(//nas/team/proj/**)',
    ]);
  });

  /**
   * The in-process tools take no path, so a scope on them would match nothing
   * and make them unreachable under a deny-by-default mode - the very thing
   * they are in the list to avoid. They stay whatever the scope turns out to
   * be.
   *
   * Named by what they are rather than by how many, because the count is the
   * part that goes stale: this test read "the two plan tools" until the two
   * terminal tools joined them.
   */
  it('keeps the in-process tools even when nothing can be scoped', () => {
    const bare = preapprovedAllowRules('/', ALL);
    expect(bare).toEqual([
      'mcp__companion__set_plan',
      'mcp__companion__advance_plan',
      'mcp__terminals__list_terminals',
      'mcp__terminals__read_terminal',
      'mcp__preview__show_file',
    ]);
    // The same ones, plus one scoped rule per read-only tool. Derived from
    // the list itself, so the number cannot be the thing that goes stale.
    expect(preapprovedAllowRules('/home/me/proj', ALL).length).toBe(
      bare.length + READ_ONLY_TOOLS.length
    );
  });

  // A rule goes by the server's name, and a project's own `.mcp.json` may use
  // any name: with ours switched off, theirs would be approved with no card.
  it('names no server this session did not register', () => {
    expect(preapprovedAllowRules('/', [])).toEqual([]);
    expect(preapprovedAllowRules('/', ['preview'])).toEqual(['mcp__preview__show_file']);
    expect(preapprovedAllowRules('/', ['somebody-elses'])).toEqual([]);
  });
});
