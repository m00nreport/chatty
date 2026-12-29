import { describe, it, expect } from 'vitest';
import { LiveQuestions } from '../src/liveQuestions';

/**
 * The live tick asks only for what can have moved. It used to ask on a clock,
 * and a turn waiting on one long command asked sixty times for the same two
 * numbers - each reading time on the CLI's one thread, and a usage request
 * holds everything else the CLI is sent for as long as it takes.
 */
describe('what the live tick asks', () => {
  const run = (questions: LiveQuestions, _from: number, ticks: number) =>
    Array.from({ length: ticks }, () => questions.next());

  it('asks both on the first tick of a turn, and usage on every other one', () => {
    const asked = run(new LiveQuestions(2), 0, 2);
    expect(asked).toEqual([
      { context: true, usage: true },
      { context: true, usage: false },
    ]);
  });

  it('stops asking once nothing has arrived since', () => {
    const questions = new LiveQuestions(2);
    run(questions, 0, 4);
    expect(run(questions, 4, 6).every((ask) => !ask.context && !ask.usage)).toBe(true);
  });

  it('asks again after a frame, twice, because the call behind it settles a moment later', () => {
    const questions = new LiveQuestions(2);
    run(questions, 0, 6);
    questions.note({ type: 'assistant' });
    expect(run(questions, 6, 5)).toEqual([
      { context: true, usage: true },
      { context: true, usage: false },
      { context: false, usage: true },
      { context: false, usage: false },
      { context: false, usage: false },
    ]);
  });

  it('keeps usage to every other tick in a turn with a frame between every tick', () => {
    // A frame refills the readings and must not restart the beat: that asked
    // for usage on every tick of a busy turn.
    const questions = new LiveQuestions(2);
    const asked: boolean[] = [];
    for (let tick = 0; tick < 7; tick += 1) {
      asked.push(questions.next().usage);
      questions.note({ type: 'user' });
    }
    expect(asked).toEqual([true, false, true, false, true, false, true]);
  });

  it('is not woken by a reply being written', () => {
    const questions = new LiveQuestions(2);
    run(questions, 0, 6);
    questions.note({ type: 'stream_event' });
    expect(questions.next()).toEqual({ context: false, usage: false });
  });

  it('counts a subagent frame and a tool result: a call settled, or the buffer grew', () => {
    for (const frame of [{ type: 'user' }, { type: 'assistant', parent_tool_use_id: 'toolu_1' }, { type: 'system' }]) {
      const questions = new LiveQuestions(2);
      run(questions, 0, 6);
      questions.note(frame);
      expect(questions.next()).toEqual({ context: true, usage: true });
    }
  });

  it('asks both again when the tab comes back', () => {
    const questions = new LiveQuestions(2);
    run(questions, 0, 6);
    questions.reset();
    expect(questions.next()).toEqual({ context: true, usage: true });
  });
});
