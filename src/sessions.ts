import { getSessionInfo, listSessions } from '@anthropic-ai/claude-agent-sdk';
import { logError } from './log';
import {
  sessionMarks,
  startedElsewhere,
  writtenByAnAgent,
  type SessionMarks,
} from './sessionEntrypoint';
import type { SessionSummary } from './types';

export { describeAge } from './duration';

/**
 * How many past sessions are worth offering.
 *
 * Ten, down from fifteen on 2026-08-28, and the reason is the screen rather
 * than the number: this list IS the opening screen of a new tab, and on a
 * laptop or a narrow side panel the last few rows sat below the fold, so the
 * composer was pushed off and the list had to be scrolled to be used at all.
 * A list nobody can see the end of is not offering fifteen sessions.
 *
 * Nothing is lost by the cut: the sessions themselves are untouched, this only
 * decides how many are drawn. `REMEMBERED_SESSIONS` in `sessionState.ts` is the
 * separate, far larger cap on how many sessions keep their SETTINGS, and it
 * does not follow this one.
 */
export const SESSION_HISTORY_LIMIT = 10;

/**
 * What a session is called, in the one order that does not drift.
 *
 * **`SDKSessionInfo.summary` is not a raw field**, which is the whole trap.
 * The SDK resolves it from several, and on a CLI that wrote no title of its
 * own (the August CLI) it fell through to the LAST prompt, so a reopened tab
 * came back named after the last thing typed into it. `firstPrompt` is
 * documented set-once and stays put.
 *
 * `customTitle` is a user's rename, or - when nobody has renamed the session
 * - the title Claude Code writes for it: the SDK hands back the transcript's
 * `ai-title` entry under that name (measured 2026-11-21, see `cliTitle.ts`).
 * That one is written once and does not move: 0 of 137 transcripts changed it.
 *
 * So the stable order is `customTitle`, then `firstPrompt`, and `summary`
 * only when there is no first prompt to anchor to at all.
 *
 * Shared by the history list and the tab title because they were both wrong
 * in the same way, and separately: the list was fixed on 2026-08-25 (`4f63405`)
 * and the tab title went on reading the raw field for another day, so a
 * reopened tab came back named after the last thing typed into it. A rule
 * written twice is a rule that drifts.
 */
export function sessionTitle(session: {
  customTitle?: string;
  firstPrompt?: string;
  summary?: string;
}): string {
  return session.customTitle || session.firstPrompt || session.summary || 'Untitled';
}

/**
 * How far down the list to look for ten the owner might actually want.
 *
 * There has to be a bound, because the walk reads a piece of each transcript
 * it considers and this runs while a tab is opening. A directory that manages
 * to exhaust it shows fewer than ten rows rather than stalling the panel.
 *
 * **Twenty times the limit, up from six on 2026-08-29, because six stopped
 * being enough and the panel drew six rows instead of ten** - reported from
 * the opening screen. The old figure came with prose reading "well past the
 * worst fan-out seen here: 320 of 608 transcripts were written by an agent,
 * and the largest unbroken run of them at the top of the list was five". Both
 * halves had rotted. Re-derived the same day over 757 transcripts: 54 of the
 * newest 60 were headless (44 `sdk-cli`, 10 `sdk-py`), the runs are 15 and 23
 * long rather than five, and the tenth real session sat at depth 65 - five
 * past the bound, which is exactly why four rows went missing.
 *
 * Two measurements say twenty is the right multiplier rather than a guess.
 * The walk reads a transcript only for a row it will keep - ten recent, and
 * the archived ones, whose mark comes with `listSessions` itself - so its
 * cost is the rows kept and not the bound: 70 transcripts in 28ms (measured
 * when the walk still stopped at the tenth row; passing the rest costs only
 * the loop). The bound's real price is that it is also
 * `listSessions`'s limit, and that curve is nearly flat over this range - 171ms
 * at 60, 189ms at 200, 250ms at 300, against 593ms uncapped. So 200 buys three
 * times the depth needed for about 18ms.
 *
 * It bounds `listSessions` itself as well as the walk, which it did not until
 * 2026-08-29 - the project had reached 745 transcripts by then and every one
 * of them was being read on the way to showing ten.
 */
const SESSIONS_EXAMINED = SESSION_HISTORY_LIMIT * 20;

/**
 * How many archived sessions the list's own section offers. It sits folded
 * under the recent ones, so it costs no room until opened; the bound is the
 * walk's above, which an archive older than the newest 200 does not reach.
 */
export const ARCHIVED_LIMIT = 30;

/** The two lists the opening screen draws: the recent ones, and the archive. */
export type SessionLists = { recent: SessionSummary[]; archived: SessionSummary[] };

/**
 * Past sessions in a project directory, newest first. The recent ones only -
 * an archived session is left out, see `sessionLists`.
 */
export async function recentSessions(
  dir: string,
  marksOf: (dir: string, sessionId: string) => Promise<SessionMarks> = sessionMarks
): Promise<SessionSummary[]> {
  return (await sessionLists(dir, marksOf)).recent;
}

/**
 * The recent sessions and the archived ones, from one walk.
 *
 * Archived is the SDK's `archived`, its reading of the mark `archiveSession`
 * leaves beside the transcript (0.3.325). It reads false again once a prompt
 * is sent in the session, so one reopened and used comes back by itself.
 *
 * Best effort by design: a workspace with no history yet, or a CLI storing
 * sessions somewhere this cannot read, is an empty list rather than an error.
 * Nothing here is load-bearing - the panel works perfectly well without it.
 *
 * **Not every transcript in that directory is a conversation somebody had.**
 * An agent that spawns its own headless CLI - `/security-review` and
 * `/code-review` both do - leaves a session file beside the owner's, and
 * `listSessions()` returns it sorted by mtime into the same list, which is how
 * five subagent rows came to sit on his opening screen. `writtenByAnAgent`
 * carries the rest of that, including why the SDK's own `includeProgrammatic`
 * flag cannot be the answer.
 *
 * The reader is a parameter so the unit lane can exercise the walk without a
 * transcript on disk; the default is the real one.
 */
export async function sessionLists(
  dir: string,
  marksOf: (dir: string, sessionId: string) => Promise<SessionMarks> = sessionMarks,
  /**
   * Sessions brought back from the archive, kept on the recent list however
   * far down they sit. One goes back to its place by date, which for one
   * archived weeks ago is below the tenth row - so without this it left both
   * lists at the press. A set, and passed on every refresh: one id, passed
   * only on the refresh that unarchived it, lost the first session the
   * moment a second was brought back or anything else redrew the list.
   */
  keep: ReadonlySet<string> = new Set(),
  /**
   * Sessions the reader sorted into groups. Listed however far down they sit,
   * and beside the ten rather than among them: a group is drawn apart, so its
   * sessions would otherwise leave the recent list short by as many.
   */
  grouped: ReadonlySet<string> = new Set()
): Promise<SessionLists> {
  try {
    // The cap goes to the SDK, not just to the walk below. Without it this
    // read every transcript in the project to throw all but the bound away:
    // measured 2026-08-29 at 705ms over 721 sessions, against 105ms for a
    // capped call - and it runs on `ready`, one line before the panel reopens
    // a stored session, competing with it for the threadpool.
    //
    // Safe because it was checked rather than assumed: `listSessions` does not
    // document an order, but measured on this machine a capped call returns
    // exactly the newest N, already newest-first and in the same order the sort
    // below produces. The sort is kept anyway - it is a couple of hundred items,
    // and an undocumented order is not one to build on.
    const found = await listSessions({ dir, limit: SESSIONS_EXAMINED });
    const newestFirst = (a: { lastModified: number }, b: { lastModified: number }) => b.lastModified - a.lastModified;
    const examined = found.slice().sort(newestFirst).slice(0, SESSIONS_EXAMINED);
    // One put in a group long ago can be below everything examined here.
    const listed = new Set(examined.map(({ sessionId }) => sessionId));
    const older = await Promise.all(
      [...grouped].filter((id) => !listed.has(id)).map((id) => getSessionInfo(id, { dir }).catch(() => undefined))
    );
    const ordered = [...examined, ...older.filter((session) => session !== undefined)].sort(newestFirst);
    const recent: SessionSummary[] = [];
    const archived: SessionSummary[] = [];
    // Filtering has to happen INSIDE the walk rather than over the first ten:
    // a fan-out at the top of the list would otherwise leave that many blanks
    // instead of pulling his older sessions up.
    //
    // No early stop at ten any more: an archived session older than ten
    // others would be missed. The cost stays where it was, because the
    // transcript is read only for a row that will be kept - `archived` comes
    // from `listSessions` itself.
    let plain = 0;
    for (const session of ordered) {
      const into = session.archived ? archived : recent;
      const inGroup = !session.archived && grouped.has(session.sessionId);
      const full = session.archived ? archived.length >= ARCHIVED_LIMIT : plain >= SESSION_HISTORY_LIMIT;
      if (full && !inGroup && !keep.has(session.sessionId)) {
        continue;
      }
      const marks = await marksOf(dir, session.sessionId);
      // The entrypoint alone said no to the wrong sessions. A session started
      // from a phone is headless by construction and is stamped `sdk-cli`, the
      // same as a `/code-review` fan-out, so it was dropped here - reported
      // 2026-08-30, minutes after the device shipped, by starting one and not
      // finding it. What separates them is that a person typed into it.
      if (writtenByAnAgent(marks.entrypoint, marks.human)) {
        continue;
      }
      plain += session.archived || inGroup ? 0 : 1;
      into.push({
        sessionId: session.sessionId,
        // Reaches past the CLI's own drifting summary - see `sessionTitle`,
        // which is also what names the tab, so the two cannot disagree.
        summary: sessionTitle(session),
        lastModified: session.lastModified,
        gitBranch: session.gitBranch,
        // Omitted rather than false, so an ordinary row carries no field at
        // all - see the note on `SessionSummary`.
        ...(startedElsewhere(marks) ? { startedRemotely: true } : {}),
      });
    }
    return { recent, archived };
  } catch (error) {
    logError('could not list sessions', error);
    return { recent: [], archived: [] };
  }
}
