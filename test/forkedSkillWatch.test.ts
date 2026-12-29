import { describe, it, expect } from 'vitest';
import { ForkedSkillWatch } from '../src/forkedSkillWatch';
import { buildSessionView } from '../webview-ui/src/session/reducer';
import type { RawMessage } from '../webview-ui/src/session/types';

const SEP = /[\\/]/;

/**
 * A filesystem that can be appended to between ticks, as the real one is,
 * keyed by full path.
 *
 * A tree rather than one flat folder because the watch resolves the session
 * folder itself: with no session id it looks for a folder that APPEARED during
 * the turn, and a test cannot exercise that without being able to add one.
 */
function fakeIo(files: Record<string, string>) {
  // Both sides normalised: the watch builds its paths with `path.join`, which
  // on Windows hands back backslashes, while the keys here are written with
  // forward slashes.
  const norm = (target: string) => target.split(SEP).filter(Boolean).join('/');
  return {
    readdir: (dir: string): string[] => {
      const prefix = `${norm(dir)}/`;
      const names = new Set<string>();
      for (const key of Object.keys(files)) {
        const normalised = norm(key);
        if (normalised.startsWith(prefix)) {
          names.add(normalised.slice(prefix.length).split('/')[0]);
        }
      }
      if (names.size === 0) {
        // The real readdir throws for a folder that is not there, and the
        // watch has to survive it - a session has no subagents folder until
        // it has a subagent.
        throw new Error(`ENOENT: ${dir}`);
      }
      return [...names];
    },
    readFile: (file: string): string => {
      const wanted = norm(file);
      for (const [key, body] of Object.entries(files)) {
        if (norm(key) === wanted) {
          return body;
        }
      }
      throw new Error(`no such file: ${wanted}`);
    },
  };
}

const PROJECT = '/projects/repo';
const SESSION = 'sess-1';
/** Where an agent transcript for a session lands. */
const at = (agent: string, session = SESSION) =>
  `${PROJECT}/${session}/subagents/${agent}`;
/** A session's own transcript, which is what makes its folder exist. */
const transcript = (session = SESSION) => `${PROJECT}/${session}.jsonl`;

const line = (entry: unknown) => `${JSON.stringify(entry)}\n`;

const assistantEntry = (skill: string, content: unknown[]) =>
  line({ type: 'assistant', attributionSkill: skill, message: { role: 'assistant', content } });

/** A fork's opening entry: the skill's own document, handed to it as a prompt. */
const promptEntry = (skill: string) =>
  line({
    type: 'user',
    isMeta: true,
    message: { role: 'user', content: `Base directory for this skill: /x/${skill}` },
  });

describe('ForkedSkillWatch, with the session known', () => {
  it('draws nothing for transcripts that were already there', () => {
    // The folder holds one file per subagent of every earlier turn. Without a
    // baseline, every send would replay all of them.
    const files: Record<string, string> = {
      [at('agent-old.jsonl')]:
        promptEntry('code-review') +
        assistantEntry('code-review', [{ type: 'text', text: 'last week' }]),
    };
    const watch = new ForkedSkillWatch(fakeIo(files));
    watch.begin(PROJECT, SESSION);
    expect(watch.tick()).toEqual([]);
  });

  it('opens a box for a fork that appears during the turn, then follows it', () => {
    const files: Record<string, string> = { [transcript()]: '{}\n' };
    const watch = new ForkedSkillWatch(fakeIo(files));
    watch.begin(PROJECT, SESSION);

    files[at('agent-a1.jsonl')] =
      promptEntry('code-review') +
      assistantEntry('code-review', [{ type: 'text', text: 'reading the diff' }]);
    const first = watch.tick();
    // The anchor, then the fork's own line.
    expect(first).toHaveLength(2);

    files[at('agent-a1.jsonl')] += assistantEntry('code-review', [
      { type: 'tool_use', id: 'r1', name: 'Read', input: { file_path: 'a.ts' } },
    ]);
    const second = watch.tick();
    // Only what is new: no second anchor, no repeat of the first line.
    expect(second).toHaveLength(1);

    const view = buildSessionView([...first, ...second] as RawMessage[]);
    expect(view.agents).toHaveLength(1);
    expect(view.agents[0]).toMatchObject({ label: '/code-review', skill: 'code-review' });
    expect(view.agents[0].items.map((item) => item.kind)).toEqual(['text', 'tool']);
  });

  it('leaves an ordinary Task subagent alone, since the stream already has it', () => {
    const files: Record<string, string> = { [transcript()]: '{}\n' };
    const watch = new ForkedSkillWatch(fakeIo(files));
    watch.begin(PROJECT, SESSION);
    files[at('agent-t1.jsonl')] = line({
      type: 'assistant',
      message: { role: 'assistant', content: [{ type: 'text', text: 'subagent work' }] },
    });
    expect(watch.tick()).toEqual([]);
    // And it is not reconsidered on every later tick.
    expect(watch.tick()).toEqual([]);
  });

  it('ignores a Task subagent dispatched while a skill was active', () => {
    // 94 of the 339 real agent transcripts on the machine this was written on
    // carry `attributionSkill` and are ordinary subagents, already on the
    // stream. Reading them from disk too would double every one - and the
    // stand-down below does not save it, because the skill may have been
    // invoked turns earlier.
    const files: Record<string, string> = { [transcript()]: '{}\n' };
    const watch = new ForkedSkillWatch(fakeIo(files));
    watch.begin(PROJECT, SESSION);
    files[at('agent-t2.jsonl')] =
      line({
        type: 'user',
        isSidechain: true,
        message: { role: 'user', content: 'You are reviewing a diff in the repo at /repo' },
      }) + assistantEntry('simplify', [{ type: 'text', text: 'reviewing' }]);
    expect(watch.tick()).toEqual([]);
    expect(watch.end()).toEqual([]);
  });

  it('keeps drawing a fork past a line it cannot read, rather than freezing there', () => {
    // The shape a crash leaves behind, and the reason both readers of these
    // files now skip a bad line instead of stopping at one: the CLI seals a
    // torn tail with a newline and appends AFTER it, so the damage is
    // permanent and the rest of the run sits behind it. Stopping would leave
    // the box on "reading the diff" for the remainder of the turn while
    // `end()` still settled it as done.
    const files: Record<string, string> = { [transcript()]: '{}\n' };
    const watch = new ForkedSkillWatch(fakeIo(files));
    watch.begin(PROJECT, SESSION);
    files[at('agent-a1.jsonl')] =
      promptEntry('code-review') +
      assistantEntry('code-review', [{ type: 'text', text: 'reading the diff' }]);
    expect(watch.tick()).toHaveLength(2);

    files[at('agent-a1.jsonl')] +=
      '{"type":"assistant","attri\n' +
      assistantEntry('code-review', [{ type: 'text', text: 'found two things' }]);
    const after = watch.tick();
    expect(after).toHaveLength(1);
    expect(JSON.stringify(after)).toContain('found two things');
  });

  it('does not write a fork off as a subagent while its first line is unreadable', () => {
    // The one place where reading past a bad line would otherwise cost more
    // than stopping at one. `skillOf` reads entry 0 by POSITION, so a lost
    // first line makes a real fork look like an ordinary Task subagent, and
    // `notSkills` is only cleared by the next turn. The damage count is what
    // says "entry 0 may not be entry 0", and it keeps the file in the running
    // for as long as the turn lasts.
    const files: Record<string, string> = { [transcript()]: '{}\n' };
    const watch = new ForkedSkillWatch(fakeIo(files));
    watch.begin(PROJECT, SESSION);
    files[at('agent-a1.jsonl')] =
      '{"type":"user","isMe\n' +
      assistantEntry('code-review', [{ type: 'text', text: 'reading the diff' }]);
    expect(watch.tick()).toEqual([]);

    files[at('agent-a1.jsonl')] =
      promptEntry('code-review') +
      assistantEntry('code-review', [{ type: 'text', text: 'reading the diff' }]);
    expect(watch.tick()).toHaveLength(2);
  });

  it('stands down when the model invoked the skill itself', () => {
    // Path B: the whole fork crosses the wire under the Skill call's own id,
    // so reading the file too would draw the same work twice.
    const files: Record<string, string> = { [transcript()]: '{}\n' };
    const watch = new ForkedSkillWatch(fakeIo(files));
    watch.begin(PROJECT, SESSION);
    watch.noteStreamFrame({
      type: 'assistant',
      parent_tool_use_id: null,
      message: { content: [{ type: 'tool_use', id: 'sk1', name: 'Skill', input: { skill: 'x' } }] },
    });
    files[at('agent-a1.jsonl')] =
      promptEntry('x') + assistantEntry('x', [{ type: 'text', text: 'work' }]);
    expect(watch.tick()).toEqual([]);
  });

  it('does not stand down for a Skill call nested inside the fork', () => {
    // A fork invoking a nested skill is not the stream covering the outer one.
    const files: Record<string, string> = { [transcript()]: '{}\n' };
    const watch = new ForkedSkillWatch(fakeIo(files));
    watch.begin(PROJECT, SESSION);
    watch.noteStreamFrame({
      type: 'assistant',
      parent_tool_use_id: 'sk_outer',
      message: { content: [{ type: 'tool_use', id: 'sk2', name: 'Skill', input: { skill: 'y' } }] },
    });
    files[at('agent-a1.jsonl')] =
      promptEntry('y') + assistantEntry('y', [{ type: 'text', text: 'work' }]);
    expect(watch.tick().length).toBeGreaterThan(0);
  });

  it('reads once more at the end, so the fork keeps its last word', () => {
    const files: Record<string, string> = { [transcript()]: '{}\n' };
    const watch = new ForkedSkillWatch(fakeIo(files));
    watch.begin(PROJECT, SESSION);
    files[at('agent-a1.jsonl')] =
      promptEntry('code-review') +
      assistantEntry('code-review', [{ type: 'text', text: 'looking' }]);
    const during = watch.tick();
    // The fork writes its conclusion in the same instant the turn ends.
    files[at('agent-a1.jsonl')] += assistantEntry('code-review', [
      { type: 'text', text: 'two findings' },
    ]);
    const after = watch.end();

    const view = buildSessionView([...during, ...after] as RawMessage[]);
    expect(view.agents[0].items.map((item) => (item as { text?: string }).text)).toEqual([
      'looking',
      'two findings',
    ]);
    expect(view.agents[0].status).toBe('done');
  });

  it('forgets the last turn when the next one starts', () => {
    const files: Record<string, string> = { [transcript()]: '{}\n' };
    const watch = new ForkedSkillWatch(fakeIo(files));
    watch.begin(PROJECT, SESSION);
    files[at('agent-a1.jsonl')] =
      promptEntry('code-review') + assistantEntry('code-review', [{ type: 'text', text: 'one' }]);
    watch.tick();
    watch.end();
    // The same file is now part of the baseline and must not come back.
    watch.begin(PROJECT, SESSION);
    expect(watch.tick()).toEqual([]);
  });

  it('survives a project folder that is not there', () => {
    const watch = new ForkedSkillWatch(fakeIo({}));
    watch.begin('/nope', SESSION);
    expect(watch.tick()).toEqual([]);
    expect(watch.end()).toEqual([]);
  });

  it('does nothing at all with no project folder', () => {
    const watch = new ForkedSkillWatch(fakeIo({}));
    watch.begin(undefined, undefined);
    expect(watch.tick()).toEqual([]);
  });
});

/**
 * The first message of a brand-new tab, which is the case that would otherwise
 * have shipped broken.
 *
 * The panel learns its session id from an `init` frame, and a user-typed
 * forked command emits none until it has FINISHED - measured at 32.9s into a
 * 32.9s fork. So on a fresh tab there is no id for the whole of the run this
 * feature exists for, and the watch has to find the folder another way: the
 * one that was not there when the turn began.
 */
describe('ForkedSkillWatch, before the session id is known', () => {
  it('follows a fork in a session folder that appears during the turn', () => {
    const files: Record<string, string> = {
      // An older session, with a fork of its own from last week.
      [`${PROJECT}/sess-old.jsonl`]: '{}\n',
      [at('agent-old.jsonl', 'sess-old')]:
        promptEntry('code-review') +
        assistantEntry('code-review', [{ type: 'text', text: 'last week' }]),
    };
    const watch = new ForkedSkillWatch(fakeIo(files));
    watch.begin(PROJECT, undefined);
    // Nothing yet, and in particular not last week's.
    expect(watch.tick()).toEqual([]);

    files[at('agent-new.jsonl', 'sess-new')] =
      promptEntry('code-review') +
      assistantEntry('code-review', [{ type: 'text', text: 'reading the diff' }]);
    const frames = watch.tick();

    const view = buildSessionView(frames as RawMessage[]);
    expect(view.agents).toHaveLength(1);
    expect(view.agents[0]).toMatchObject({ label: '/code-review' });
    expect(view.agents[0].items.map((item) => item.kind)).toEqual(['text']);
  });

  it('ignores a fork in a session folder that already existed', () => {
    // Another tab of the same project, mid-fork. Its folder was there before
    // this turn began, so it is not this turn's work.
    const files: Record<string, string> = {
      [`${PROJECT}/sess-other.jsonl`]: '{}\n',
      [at('agent-x.jsonl', 'sess-other')]: promptEntry('code-review'),
    };
    const watch = new ForkedSkillWatch(fakeIo(files));
    watch.begin(PROJECT, undefined);
    files[at('agent-x.jsonl', 'sess-other')] += assistantEntry('code-review', [
      { type: 'text', text: 'the other tab working' },
    ]);
    expect(watch.tick()).toEqual([]);
  });
});
