import { describe, it, expect } from 'vitest';
import { slashCommandText } from '../webview-ui/src/session/reducer/fold/user';

/**
 * A slash command coming back from a reload as raw XML, reported with a
 * screenshot on 2026-08-27: after restarting the editor the transcript showed
 *
 *   <command-message>session-summary</command-message>
 *   <command-name>/session-summary</command-name>
 *
 * in a user bubble. Live it reads correctly - live the panel draws the bubble
 * from what was typed, and the expanded form only exists in the stored
 * transcript, which is what a reload replays.
 *
 * The third of the CLI's tag wrappers `fold/user.ts` has had to learn, after
 * `<local-command-stdout|stderr>` and `<task-notification>`, each added after
 * the same defect was reported.
 *
 * **The layouts below are the ones the CLI writes**, not ones made to fit the
 * code; the words in them are made up. Counted over 62 such messages:
 *
 *   60  command-name | command-message | command-args
 *    1  command-message | command-name | command-args
 *    1  command-message | command-name              <- the reported one
 *
 * That distribution is the reason the tags are matched individually. One
 * anchored regex over the whole string handles 60 of 62 and fails on exactly
 * the message that was reported - which is the shape of test worth having,
 * because it would have passed.
 */
describe('a slash command replayed from a stored transcript', () => {
  it('reads as the command, in the common layout', () => {
    // Verbatim, indentation included: the CLI writes the continuation lines
    // indented, and a matcher anchored on line starts would miss them.
    expect(
      slashCommandText(
        '<command-name>/effort</command-name>\n' +
          '            <command-message>effort</command-message>\n' +
          '            <command-args></command-args>'
      )
    ).toBe('/effort');
  });

  it('reads the same with the message tag first', () => {
    expect(
      slashCommandText(
        '<command-message>batch</command-message>\n' +
          '<command-name>/batch</command-name>\n' +
          '<command-args></command-args>'
      )
    ).toBe('/batch');
  });

  it('reads with NO args tag at all - the reported message', () => {
    expect(
      slashCommandText(
        '<command-message>session-summary</command-message>\n' +
          '<command-name>/session-summary</command-name>'
      )
    ).toBe('/session-summary');
  });

  it('keeps the arguments, which are half of what was typed', () => {
    expect(
      slashCommandText(
        '<command-name>/model</command-name>\n' +
          '<command-message>model</command-message>\n' +
          '<command-args>default</command-args>'
      )
    ).toBe('/model default');
  });

  it('keeps arguments that run over several lines and carry angle brackets', () => {
    // The reason `tagValue` is non-greedy to its own closing tag rather than to
    // the next `<`: this body has `<filename>` inside it.
    const text = slashCommandText(
      '<command-message>batch</command-message>\n' +
        '<command-name>/batch</command-name>\n' +
        '<command-args>For each .css file in web/, write notes/<filename>.md with a short\nlist</command-args>'
    );
    expect(text.startsWith('/batch For each .css file')).toBe(true);
    expect(text).toContain('<filename>.md');
  });

  it('leaves an ordinary message alone, tag-shaped or not', () => {
    expect(slashCommandText('just some prose')).toBe('');
    // The one that would be expensive to get wrong: someone asking ABOUT the
    // wrapper, which is a real thing to type in this repository.
    expect(
      slashCommandText('why does <command-name>/model</command-name> show up after a reload?')
    ).toBe('');
  });

  it('leaves a broken body alone rather than half-reading it', () => {
    // Falling through means it is drawn verbatim, which is what it does
    // today - the failure that keeps the reader's own text intact.
    expect(slashCommandText('<command-name>/model')).toBe('');
    expect(slashCommandText('<command-message>model</command-message>')).toBe('');
  });

  it('answers at once for a message made to be slow', () => {
    // One regular expression over all of it tried every way to pair the tags:
    // 25 repeats took a second, and each one more took twice as long.
    const began = performance.now();
    expect(slashCommandText(`<command-name>${'</command-args><command-name>'.repeat(5_000)}x`)).toBe('');
    expect(slashCommandText(`${'<command-name>/a</command-name>'.repeat(5_000)}x`)).toBe('');
    // And one that is well made, whose arguments are openings that never close.
    expect(slashCommandText(`<command-args>${'<command-name>'.repeat(20_000)}</command-args>`)).toBe('');
    expect(slashCommandText(`<command-message>${'<command-args>'.repeat(20_000)}</command-message><command-name>/x</command-name>`)).toBe('/x');
    expect(performance.now() - began).toBeLessThan(200);
  });
});
