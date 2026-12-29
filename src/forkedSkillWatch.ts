/**
 * Following a forked skill's transcript while it is being written.
 *
 * The reading half of `forkedSkill.ts` - what to draw is decided there, what to
 * look at is decided here. Together they answer the report that a
 * `/code-review` shows nothing at all in the panel and reads as a hung
 * session.
 *
 * **Three rules, and each one is a thing that would otherwise be drawn twice
 * or wrongly:**
 *
 * - **Only files that appear AFTER the turn began.** The directory already
 *   holds a transcript for every subagent of every earlier turn, and replaying
 *   those would fill the tab with old work on the next send.
 * - **Only transcripts that name a skill.** An ordinary `Task` subagent writes
 *   its file in the same directory, and its frames already cross the stream -
 *   `skillOf` returns nothing for one, which is how they are told apart. A
 *   file that has been checked once and is not a skill's is never read again.
 * - **Nothing at all once the stream is carrying it.** When the MODEL invokes
 *   a skill, the fork's whole conversation arrives on the wire under the
 *   `Skill` call's own id, and the panel draws it from there. Only a
 *   user-typed slash command leaves the wire empty, and it produces no
 *   main-thread `Skill` tool_use at all - measured, zero across every probe
 *   run - so seeing one is the signal to stand down for the rest of the turn.
 *
 * `vscode`-free and its filesystem injected, like `memoryStore.ts`: the whole
 * of the decision-making is then a unit test rather than a thing only the
 * owner's second window can see.
 */
import * as path from 'node:path';
import { forkAnchorFrame, forkFrames, forkResultFrame, skillOf } from './forkedSkill';
import { parseTranscriptLines, type TranscriptLines } from './transcriptLines';

export type ForkIo = {
  readdir(dir: string): string[];
  readFile(file: string): string;
};

/** `agent-a0123456789abcdef.jsonl` -> `a0123456789abcdef`. */
function agentIdOf(name: string): string | undefined {
  const match = /^agent-(.+)\.jsonl$/.exec(name);
  return match?.[1];
}

type Followed = {
  agentId: string;
  skill: string;
  /** How many of the file's entries the panel has already been given. */
  sent: number;
};

export class ForkedSkillWatch {
  /** Where every session of this working directory keeps its files. */
  private project: string | undefined;
  /**
   * The session to watch, when it is known.
   *
   * It often is not. The panel learns its session id from an `init` frame, and
   * a user-typed forked command emits none until it has finished - so on the
   * first message of a brand-new tab, the run this exists for happens entirely
   * before there is an id to name it with. `dirs()` reads its way around that.
   */
  private sessionId: string | undefined;
  /**
   * The session folders that existed when the turn began.
   *
   * The way around an unknown session id, and a reading rather than a guess: a
   * brand-new session's folder cannot have been there a moment ago, so a
   * folder that appears during the turn is this turn's. When the id IS known
   * this is unused - that path names the one folder directly.
   */
  private baselineDirs = new Set<string>();
  /** Transcripts that existed when the turn began, so they are not replayed. */
  private baseline = new Set<string>();
  /** Files checked and found not to be a skill's - an ordinary subagent. */
  private notSkills = new Set<string>();
  private following = new Map<string, Followed>();
  private standDown = false;

  constructor(private readonly io: ForkIo) {}

  /**
   * A turn has been sent. Take the baseline and forget the last turn.
   *
   * Called from the SEND rather than from the init frame that normally marks a
   * turn's start, because a user-typed forked command does not produce one
   * until it is OVER: the probe measured `system/init` arriving 32.9s in,
   * in the same instant as the result. Hanging this off `startsTurn` would
   * start watching at the exact moment there was nothing left to watch.
   */
  begin(project: string | undefined, sessionId: string | undefined): void {
    this.project = project;
    this.sessionId = sessionId;
    this.standDown = false;
    this.following.clear();
    this.notSkills.clear();
    this.baselineDirs = new Set(this.sessionFolders());
    this.baseline = new Set(this.list());
  }

  /**
   * The stream is carrying a skill of its own. Stop for the rest of this turn.
   *
   * Deliberately main-thread only: a fork that itself invokes a nested skill
   * produces a `Skill` tool_use with `parent_tool_use_id` set, and that must
   * not be read as "the wire has this covered".
   */
  noteStreamFrame(message: unknown): void {
    const frame = message as {
      type?: unknown;
      parent_tool_use_id?: unknown;
      message?: { content?: unknown };
    };
    if (frame?.type !== 'assistant' || (frame.parent_tool_use_id ?? null) !== null) {
      return;
    }
    const content = frame.message?.content;
    if (!Array.isArray(content)) {
      return;
    }
    for (const block of content as { type?: unknown; name?: unknown }[]) {
      if (block?.type === 'tool_use' && block.name === 'Skill') {
        this.standDown = true;
        return;
      }
    }
  }

  /** Whatever the forks running in this turn have said since the last look. */
  tick(): unknown[] {
    if (this.standDown || !this.project) {
      return [];
    }
    const frames: unknown[] = [];
    for (const file of this.list()) {
      if (this.baseline.has(file) || this.notSkills.has(file)) {
        continue;
      }
      const agentId = agentIdOf(path.basename(file));
      if (!agentId) {
        continue;
      }
      const { entries, badLines } = this.read(file);
      if (entries.length === 0) {
        continue;
      }
      let followed = this.following.get(file);
      if (!followed) {
        const skill = skillOf(entries);
        if (!skill) {
          // Either an ordinary subagent, or a fork that has not written an
          // assistant entry yet. Only the first is permanent, so a file with
          // nothing conversational in it yet is left for the next tick rather
          // than written off.
          //
          // A damaged file is evidence of neither, and this is the one place
          // in the extension where reading past a bad line would otherwise
          // cost more than stopping at one: `skillOf` reads entry 0 by
          // POSITION, so a lost first line makes a real fork look like an
          // ordinary subagent, and `notSkills` lasts the whole turn. Measured
          // 2026-08-30 by driving this class with a damaged line 0: without
          // this condition the fork was never drawn, not even after the file
          // could be read whole.
          if (
            badLines === 0 &&
            entries.some((entry) => (entry as { type?: unknown }).type === 'assistant')
          ) {
            this.notSkills.add(file);
          }
          continue;
        }
        followed = { agentId, skill, sent: 0 };
        this.following.set(file, followed);
        frames.push(forkAnchorFrame(agentId, skill));
      }
      frames.push(...forkFrames(entries, followed.agentId, followed.sent));
      // Never backwards. A plain assignment lowers the cursor whenever the
      // parsed count falls, and the next tick then re-posts everything from
      // the lowered position into a panel that appends without dedupe and has
      // no way to take a frame back. The file shrinking is the obvious way to
      // get there and not the only one.
      followed.sent = Math.max(followed.sent, entries.length);
    }
    return frames;
  }

  /**
   * The turn is over: one last look, then settle every box this turn opened.
   *
   * The last look matters - the fork's final answer is written to its file at
   * the same moment the turn ends, so ending without re-reading would leave
   * the box missing exactly the line that says what it concluded.
   */
  end(): unknown[] {
    const frames = this.tick();
    for (const followed of this.following.values()) {
      frames.push(forkResultFrame(followed.agentId, followed.skill));
    }
    this.following.clear();
    return frames;
  }

  /**
   * Every entry of the project folder that is a session rather than a
   * transcript.
   *
   * By extension, because telling a directory from a file would cost a `stat`
   * per entry on a folder that holds hundreds: a session's own transcript is
   * `<id>.jsonl` and its folder is `<id>`, so anything not ending in `.jsonl`
   * is the folder.
   */
  private sessionFolders(): string[] {
    if (!this.project) {
      return [];
    }
    try {
      return this.io.readdir(this.project).filter((name) => !name.endsWith('.jsonl'));
    } catch {
      return [];
    }
  }

  /**
   * The `subagents/` folders worth looking in, as full paths.
   *
   * With a known session id that is one folder and the question is closed.
   * Without one it is every session folder that has APPEARED since the turn
   * began - which can only be this turn's, since a session that existed before
   * it had its folder already. That is the whole of the answer to "the panel
   * does not know its own session id yet", and it is a reading rather than a
   * guess at which session is ours.
   */
  private dirs(): string[] {
    if (!this.project) {
      return [];
    }
    if (this.sessionId) {
      return [path.join(this.project, this.sessionId, 'subagents')];
    }
    return this.sessionFolders()
      .filter((name) => !this.baselineDirs.has(name))
      .map((name) => path.join(this.project as string, name, 'subagents'));
  }

  /** Every agent transcript in every watched folder, as full paths. */
  private list(): string[] {
    const files: string[] = [];
    for (const dir of this.dirs()) {
      let names: string[];
      try {
        names = this.io.readdir(dir);
      } catch {
        // No folder until a session has a subagent, which is the common case
        // rather than a failure.
        continue;
      }
      for (const name of names) {
        if (name.endsWith('.jsonl')) {
          files.push(path.join(dir, name));
        }
      }
    }
    return files;
  }

  private read(file: string): TranscriptLines {
    try {
      return parseTranscriptLines(this.io.readFile(file));
    } catch {
      // The file went away between the readdir and the read, which is one tick
      // of nothing rather than damage.
      return { entries: [], badLines: 0 };
    }
  }
}
