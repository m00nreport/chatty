import { describe, it, expect } from 'vitest';
import { contextPill } from '../webview-ui/src/session/context';

/** A newline, written this way because a literal one in a test string reads as formatting. */
const NL = String.fromCharCode(10);

/** A window early in a conversation, in the shape the CLI answers with. */
const window = {
  max: 1_000_000,
  categories: [
    { name: 'Memory files', tokens: 27_525 },
    { name: 'System tools', tokens: 17_489 },
    { name: 'Messages', tokens: 13_174 },
    { name: 'Skills', tokens: 3_265 },
  ],
};

const at = (percentage: number) => ({
  ...window,
  used: Math.round((percentage / 100) * window.max),
  percentage,
});

describe('how full the context is', () => {
  it('is on screen from the first turn, at any fullness', () => {
    // It used to hide below `compactAt - 25`, which was about 72% here, and
    // the argument was that a number sitting at 6% all morning stops being
    // read by the time it matters. That argument assumed the alternative was
    // reading nothing. It was not: the bar also carries a session token total,
    // which is CUMULATIVE and counts subagents, so it passes a million while
    // the window sits at a third - and with no percentage beside it, that is
    // the number people reach for to decide whether to start a new session. It
    // cannot answer that, and after a compaction it never will, because it
    // only ever goes up.
    //
    // So the percentage is always there, and the ramp is what carries urgency.
    expect(contextPill(at(6))?.label).toBe('6%');
    expect(contextPill(at(50))?.label).toBe('50%');
    expect(contextPill(at(71))?.label).toBe('71%');
  });

  it('goes back to self-gating when the switch is off', () => {
    // "Context" in Settings pins it visible and is on by default. Off does not
    // hide it outright, the same arrangement the plan-limits pill has: someone
    // who turned it off months ago should not be the person who silently fills
    // a window, which is the exact failure the always-on default exists to
    // prevent.
    expect(contextPill(at(6), false)).toBeUndefined();
    expect(contextPill(at(79), false)).toBeUndefined();
    expect(contextPill(at(80), false)?.label).toBe('80%');
    expect(contextPill(at(95), false)?.tone).toBe('danger');
  });

  it('defaults to always, so a caller that forgets the flag shows it', () => {
    // The safer default of the two: the argument is the switch, and a missing
    // argument should not quietly restore the behaviour this replaced.
    expect(contextPill(at(6))?.label).toBe('6%');
  });

  it('stays quiet until it is worth acting on', () => {
    expect(contextPill(at(6))?.tone).toBe('quiet');
    expect(contextPill(at(72))?.tone).toBe('quiet');
    expect(contextPill(at(79))?.tone).toBe('quiet');
  });

  it('warns at 80 and alarms at 90, on the window rather than on the policy', () => {
    // Absolute points, not a distance from the compaction point. The same 85%
    // means the same thing whether the CLI folds the conversation at 96% or
    // never, and a threshold that slid with the policy would colour two
    // sessions differently for no reason a reader could see.
    expect(contextPill(at(79))?.tone).toBe('quiet');
    expect(contextPill(at(80))?.tone).toBe('warn');
    expect(contextPill(at(89))?.tone).toBe('warn');
    expect(contextPill(at(90))?.tone).toBe('danger');
    expect(contextPill(at(97))?.tone).toBe('danger');
  });

  it('keeps reporting past the end of the window', () => {
    // `used` is unclamped by the SDK's own account, and a session that is over
    // is exactly when the number is wanted.
    const over = { ...window, used: 1_040_000, percentage: 104 };
    expect(contextPill(over)?.label).toBe('104%');
    expect(contextPill(over)?.tone).toBe('danger');
  });

  it('promises nothing about where the conversation gets compacted', () => {
    // It used to say "Auto-compaction at 97%", from the SDK's own
    // `autoCompactThreshold` - 967000 of a 1000000 window. The owner watched a
    // session go past it on 2026-08-30 and fold at 100 instead, so the panel
    // stopped naming a point it cannot stand behind. What is left is how full
    // the window is, which is measured.
    const title = contextPill(at(80))?.title ?? '';
    expect(title).not.toContain('compaction');
    expect(title).not.toContain('97%');
    expect(contextPill({ ...window, used: 800_000, percentage: 80 })?.tone).toBe('warn');
  });

  it('says what is taking the room up, biggest first', () => {
    const title = contextPill(at(80))?.title ?? '';
    expect(title).toContain('The conversation is 80% full: 800k of 1.0M tokens');
    expect(title).toContain('What takes up the room:');
    expect(title).toContain('Memory files 28k');
    expect(title).toContain('System tools 17k');
    expect(title).toContain('Messages 13k');
  });

  it('names EVERY row, because three of them do not add up to the total', () => {
    // It named the biggest three until 2026-08-28, on the argument that a pill
    // is not a dashboard. The owner then asked why a brand-new session, one
    // word in, was already 23% full - and the three rows on screen came to 38k
    // of a 45k total, so the tooltip answered with a number and then failed to
    // account for 7k of it. The rows it was hiding were the small ones, which
    // is exactly why their absence was invisible.
    const title = contextPill(at(80))?.title ?? '';
    expect(title).toContain('Skills 3.3k');
    for (const category of window.categories) {
      expect(title).toContain(category.name);
    }
  });

  it('lays the breakdown out as paragraphs and one row a line', () => {
    // `.tooltip` is `white-space: pre-wrap`, so this is what reaches the eye.
    // One run of prose was readable at three rows and is not at six.
    const title = contextPill(at(80))?.title ?? '';
    const paragraphs = title.split(NL + NL);
    expect(paragraphs.length).toBeGreaterThanOrEqual(2);
    expect(paragraphs[0]).toContain('800k of 1.0M');
    const rows = paragraphs[1].split(NL);
    expect(rows[0]).toBe('What takes up the room:');
    expect(rows).toHaveLength(window.categories.length + 1);
    expect(rows[1]).toBe('  Memory files 28k');
  });

  it('leaves free space out of the breakdown, being the remainder not a user of it', () => {
    // The host already drops it and the deferred tool rows beside it. This is
    // the second line of defence, and it earns its place: a `Free space` row
    // listed among the things filling the window reads as another of them.
    const withFree = {
      ...at(80),
      categories: [{ name: 'Free space', tokens: 200_000 }, ...window.categories],
    };
    expect(contextPill(withFree)?.title).not.toContain('Free space');
  });
});

/**
 * The auto-memory the panel appends, named inside the row that carries it.
 *
 * `System prompt` is the CLI's name for a row that, in this panel, holds the
 * preset AND everything appended to it. Measured 2026-08-28 with
 * `scripts/probe-context-fresh.mjs`: 6907 tokens with no append against about
 * 16k as the panel runs it. Without this the row reads as Anthropic's.
 */
describe('the auto-memory inside the system prompt row', () => {
  const usage = {
    used: 45_000,
    max: 200_000,
    percentage: 23,
    categories: [
      { name: 'System prompt', tokens: 16_000 },
      { name: 'System tools', tokens: 15_000 },
    ],
  };

  it('says how much of the row is ours, and says it is an estimate', () => {
    const title = contextPill({ ...usage, memoryTokens: 9_000 })?.title ?? '';
    expect(title).toContain("System prompt 16k, about 9.0k of it this panel's auto-memory");
  });

  it('puts it on the system prompt row and nowhere else', () => {
    const title = contextPill({ ...usage, memoryTokens: 9_000 })?.title ?? '';
    expect(title).toContain('  System tools 15k');
    expect(title.match(/auto-memory/g)).toHaveLength(1);
  });

  it('says nothing when memory is off, absent, or from an older session', () => {
    // Three ways to arrive at the same place: the setting off, no memory files
    // in the project, or a `contextUsage` frame built before this field
    // existed. None of them should print "about 0 of it".
    for (const memoryTokens of [undefined, 0, -1]) {
      expect(contextPill({ ...usage, memoryTokens })?.title).not.toContain('auto-memory');
    }
  });

  it('shows nothing rather than something wrong', () => {
    expect(contextPill(undefined)).toBeUndefined();
    // No window means no fullness - only a token count, which the figure
    // beside it already is.
    expect(contextPill({ ...window, max: 0, used: 5, percentage: 0 })).toBeUndefined();
    expect(contextPill({ ...window, max: Number.NaN, used: 5, percentage: 99 })).toBeUndefined();
    expect(contextPill({ ...window, max: -1, used: 5, percentage: 99 })).toBeUndefined();
  });

  it('works out the percentage itself when the CLI did not report one', () => {
    // An older CLI, or a frame this panel has not seen. Better than hiding a
    // window that is genuinely nearly full.
    const guessed = {
      ...window,
      used: 800_000,
      percentage: undefined as unknown as number,
    };
    expect(contextPill(guessed)?.label).toBe('80%');
  });
});

/**
 * Instruction files the session was told to skip.
 *
 * In the context tooltip because that is where it explains something: the
 * window is smaller than the project would lead anyone to expect, and the
 * setting responsible is easy to forget - it is window-scoped, so it can have
 * been saved from a different folder months ago and still be in force.
 */
describe('excluded instructions in the tooltip', () => {
  const usage = { used: 100_000, max: 1_000_000, percentage: 10, categories: [] };

  it('says nothing when nothing was excluded', () => {
    // The default for every user forever. A line reporting an empty list would
    // be noise on every hover to serve the few who set one.
    expect(contextPill(usage)?.title).not.toContain('Not loaded');
  });

  it('names the files that were skipped', () => {
    const title = contextPill(usage, true, ['C:/m00nsolutions/CLAUDE.md'])?.title ?? '';
    expect(title).toContain('Skipped by your settings');
    expect(title).toContain('C:/m00nsolutions/CLAUDE.md');
  });

  it('keeps everything the tooltip already said', () => {
    const title = contextPill(usage, true, ['/a/CLAUDE.md'])?.title ?? '';
    expect(title).toContain('The conversation is 10% full');
  });
});

/**
 * Who set the window: "of 400K" alone read as the model's context having
 * shrunk. See COMPACT_WINDOWS for why Auto is that size.
 */
describe('who set the window, in the tooltip', () => {
  const usage = { used: 100_000, max: 400_000, percentage: 25, categories: [] };
  const title = (source?: string) =>
    contextPill({ ...usage, ...(source ? { source } : {}) } as Parameters<typeof contextPill>[0])?.title ?? '';

  it('names Auto as Claude Code\'s choice, under the figure', () => {
    expect(title('experiment')).toContain(
      `100k of 400k tokens.${NL}Auto-compact window: Auto, chosen by Claude Code for this model.`
    );
    expect(title('model-default')).toContain('Auto, chosen by Claude Code');
  });

  it('names a setting or the variable when one decided it', () => {
    // Any settings layer, a project's committed file included, so not "your".
    expect(title('settings')).toContain('Auto-compact window: set in Settings or a Claude Code settings file.');
    expect(title('env')).toContain('CLAUDE_CODE_AUTO_COMPACT_WINDOW');
  });

  it('says nothing when the CLI did not say, or when auto-compaction is off', () => {
    expect(title()).not.toContain('Auto-compact window');
    // `auto` is the CLI's answer with autoCompactEnabled false, measured.
    expect(title('auto')).not.toContain('Auto-compact window');
  });
});
