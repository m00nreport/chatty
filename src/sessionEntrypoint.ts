import { open } from 'node:fs/promises';
import { homedir } from 'node:os';
import * as path from 'node:path';

/**
 * Who wrote a session, so the history list can leave out the ones nobody sat
 * in front of.
 *
 * `listSessions()` returns every transcript in the project directory, and a
 * transcript is not the same thing as a conversation someone had. An agent
 * that spawns its own headless CLI process - which is what `/security-review`
 * and `/code-review` do - leaves a session file beside the owner's, sorted by
 * mtime into the same list. Measured 2026-08-28: **half the
 * transcripts of one project were written by one of those**, five of them
 * sitting in the ten rows the panel drew, which is how it was reported.
 *
 * **The field that answers it is `entrypoint`, and `SDKSessionInfo` does not
 * carry it** - that type is `sessionId`, `summary`, `lastModified`,
 * `fileSize`, `customTitle`, `firstPrompt`, `gitBranch`, `cwd`, `tag`,
 * `createdAt` and nothing else. It is in the transcript, on nearly every
 * entry, so this module reads it there.
 *
 * **The one-flag fix does not work, and it is worth saying why here** because
 * it reads like the answer: `ListSessionsOptions.includeProgrammatic: false`
 * is documented as what "IDE session pickers pass ... for parity with terminal
 * `/resume`", and it takes most of a project's sessions out - because the
 * panel's OWN sessions are programmatic too. What survives is terminal
 * sessions only: everything except what the owner is looking for. Run, not
 * inferred.
 */

/** How much of a file to look at. The field is on nearly every entry, so its start is enough. */
const CHUNK = 64 * 1024;

/**
 * What the SDK stamps on a session started through its TypeScript entry
 * point - which is every session THIS panel starts.
 *
 * Every transcript this panel writes carries it, and the panel does not set it:
 * the SDK does. So this value cannot
 * separate our sessions from another TypeScript SDK consumer's, and that is a
 * known limit rather than an oversight: the sessions being complained about
 * are a different entry point entirely, and dropping `sdk-ts` would drop the
 * owner's whole panel history with them.
 */
export const PANEL_ENTRYPOINT = 'sdk-ts';

/**
 * The headless entry points: `claude -p` in a script, the TypeScript SDK and
 * the Python one, as `sdk.d.ts` names them at `includeProgrammatic`.
 */
const SDK_ENTRYPOINTS = new Set(['sdk-cli', PANEL_ENTRYPOINT, 'sdk-py']);

/**
 * Was this session written by a headless process that is not this panel?
 *
 * Fails OPEN in every uncertain case - no entrypoint, an unknown one, a file
 * that could not be read - because the cost of the two mistakes is not equal.
 * Showing an agent's session is the bug being fixed and it is a row of clutter;
 * hiding the owner's session makes his own work unreachable from the list he
 * opens a tab with.
 */
export function writtenByAnAgent(entrypoint: string | undefined, human = false): boolean {
  // Somebody typed into it, so it is not an agent's however it was launched.
  // See `SessionMarks` for what this costs and why it is worth it.
  return !human && headlessElsewhere(entrypoint);
}

/**
 * A headless process that is not this panel. Everything such a session can
 * be is one of the two above and below: an agent's, hidden, or one a person
 * typed into, marked `Remote`. One test for both, so the two cannot drift.
 */
function headlessElsewhere(entrypoint: string | undefined): entrypoint is string {
  return entrypoint !== undefined && entrypoint !== PANEL_ENTRYPOINT && SDK_ENTRYPOINTS.has(entrypoint);
}

/**
 * What a session was started FROM, when that is not this window.
 *
 * True for a headless session a person typed into that this panel did not
 * launch - which today means one started on a phone or on claude.ai and
 * spawned here by the device. It is what the history list marks a row `Remote` on.
 *
 * Says less than it looks like it says, deliberately. Nothing in the
 * transcript names the phone, or claude.ai, or the device: what is measured is
 * a HEADLESS process that a HUMAN typed into, and in this extension the only
 * thing that produces one is a session arriving from outside. A script piping
 * a person's words into `claude -p` would look the same and be marked the
 * same, which is a row labelled slightly wrong rather than a row missing.
 *
 * HEADLESS is now part of the test, not only of the explanation. A human
 * origin used to mean the phone; since SDK 0.3.346 this panel stamps it on
 * every send a person makes, and Claude Desktop and the official extension
 * stamp theirs. Swept 2026-12-13: four `claude-desktop` transcripts already
 * carried it, so the list drew them `Remote` wherever it listed them, and a
 * terminal (`cli`) session reopened here would have become one with its
 * first message.
 */
export function startedElsewhere(marks: SessionMarks): boolean {
  return marks.human && headlessElsewhere(marks.entrypoint);
}

/**
 * Where the CLI keeps a project's transcripts.
 *
 * `CLAUDE_CONFIG_DIR` or `~/.claude`, then `projects`, then
 * `CLAUDE_CODE_PROJECT_DIR_NAME` or the directory with every non-alphanumeric
 * character replaced by a hyphen (measured, see `projectSlug` in
 * `memoryStore.ts`). Both variables are on Claude Code's env-vars page.
 *
 * Two cases are deliberately not mirrored, and both end at a file that is not
 * there, which `readSessionMarks` treats as "keep the session": a path whose
 * encoded form runs past 200 characters, where the CLI truncates and appends a
 * hash of its own, and a session belonging to a sibling git worktree, which
 * `listSessions` returns by default and which lives under that worktree's own
 * directory. Failing open is the whole reason this is allowed to be an
 * approximation.
 */
export function transcriptPath(dir: string, sessionId: string): string {
  const config = (process.env.CLAUDE_CONFIG_DIR || path.join(homedir(), '.claude')).normalize(
    'NFC'
  );
  const project = process.env.CLAUDE_CODE_PROJECT_DIR_NAME || dir.replace(/[^a-zA-Z0-9]/g, '-');
  return path.join(config, 'projects', project, `${sessionId}.jsonl`);
}

/**
 * Where a session's subagents keep their own transcripts.
 *
 * A sibling of the session's own file rather than a guess: the directory is
 * `<sessionId>/subagents/` beside `<sessionId>.jsonl`, which is where
 * `subagentHistory.ts` already reads them back from on reopen. Derived from
 * `transcriptPath` so the two cannot drift, and inheriting its approximations
 * along with its answer - both end at a directory that is not there, which
 * every caller treats as "no subagents", the same as an empty one.
 */
export function subagentsDir(dir: string, sessionId: string): string {
  return path.join(transcriptPath(dir, sessionId).replace(/\.jsonl$/, ''), 'subagents');
}

/**
 * The folder holding every session of a working directory.
 *
 * Needed by the forked-skill watch for the one case where the session id is
 * not known yet. The panel only learns it from an `init` frame, and a
 * user-typed forked command does not emit one until it has FINISHED - so a
 * brand-new tab whose first message is `/code-review` would have nowhere to
 * look for exactly the run the watch exists for.
 */
export function projectDir(dir: string): string {
  return path.dirname(transcriptPath(dir, 'unused'));
}

/** The first `entrypoint` value in a piece of a transcript, if there is one. */
function entrypointIn(text: string): string | undefined {
  // An escaped occurrence inside a message's own text reads as `\"entrypoint\"`
  // in the raw line, so the closing quote this needs is not there and it does
  // not match - which matters, because a transcript that discusses this field
  // is exactly the kind that exists in this repo.
  return /"entrypoint"\s*:\s*"([^"]*)"/.exec(text)?.[1];
}

/**
 * Whether a person typed into this transcript.
 *
 * `"origin":{"kind":"human"}` is stamped on a user entry the CLI received from
 * a person rather than generated. Measured over the 40 newest transcripts of
 * this project on 2026-08-30: the seven `sdk-cli` files an agent spawned carry
 * no `origin` at all, and the single one that does is the session started from
 * the phone. That is the whole basis for telling the two apart.
 *
 * Escaped occurrences do not match, for the same reason `entrypointIn`'s do
 * not - inside a message's own text the raw line reads with a backslash before
 * each quote, so the quote this needs is not there. Which matters more here
 * than there, because this repository's transcripts now include one discussing
 * this very field.
 */
function humanIn(text: string): boolean {
  return /"origin"\s*:\s*\{\s*"kind"\s*:\s*"human"/.test(text);
}

/** What a transcript says about who ran it and who typed into it. */
export type SessionMarks = {
  entrypoint?: string;
  /** A person typed into it, wherever it was launched from. */
  human: boolean;
};

/**
 * Read both marks out of a transcript, head first and then tail.
 *
 * Head and tail rather than the whole file because a transcript here runs to
 * megabytes and this happens while a new tab is opening. 64 KB of the head
 * answers it for most sessions - measured over this repo's 608 files, the
 * first occurrence is at 4.7 KB at the median - and the 41 that open with a
 * large attachment are answered by the tail, since the field is on nearly
 * every entry rather than only the first.
 *
 * Both marks in one pass rather than two reads: they are wanted together, on
 * every row of the history list, while a tab is opening.
 */
export async function readSessionMarks(file: string): Promise<SessionMarks> {
  let handle;
  try {
    handle = await open(file, 'r');
    const { size } = await handle.stat();
    const read = async (from: number): Promise<string> => {
      const buffer = Buffer.alloc(Math.min(CHUNK, Math.max(size - from, 0)));
      const { bytesRead } = await handle!.read(buffer, 0, buffer.length, from);
      return buffer.toString('utf8', 0, bytesRead);
    };
    const first = await read(0);
    const marks: SessionMarks = { entrypoint: entrypointIn(first), human: humanIn(first) };
    // Nothing left to look at, or nothing left to learn.
    //
    // The third arm is the one worth naming: `human` is read only for a
    // headless session this panel did not start (`headlessElsewhere`), so
    // once the entrypoint says it is anything else - ours, the terminal, the
    // desktop app - a tail read for it is work with no consumer. Measured over the newest 200 of this project's
    // 794 transcripts: second reads 92 -> 46, and the walk `recentSessions`
    // actually does 32 reads and 1.90 MB -> 23 and 1.31 MB, byte-identical
    // output. It runs on every webview `ready`, so a reload with four tabs
    // pays it four times at once.
    if (size <= CHUNK || (marks.entrypoint !== undefined && (!headlessElsewhere(marks.entrypoint) || marks.human))) {
      return marks;
    }
    const last = await read(size - CHUNK);
    return {
      entrypoint: marks.entrypoint ?? entrypointIn(last),
      human: marks.human || humanIn(last),
    };
  } catch {
    // A file that is not where this expects it is not an error worth logging
    // on every panel open - it is one session shown that might not have been.
    return { human: false };
  } finally {
    await handle?.close();
  }
}

/** What a session's transcript says about itself, as far as it can be read. */
export async function sessionMarks(dir: string, sessionId: string): Promise<SessionMarks> {
  return readSessionMarks(transcriptPath(dir, sessionId));
}
