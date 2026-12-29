import { describe, it, expect } from 'vitest';
import {
  describePreview,
  describeResult,
  labelFor,
  rewindTargets,
  storedTargets,
  targetForTurn,
} from '../src/rewind';
import { TERMINAL_LATE_END_TAG } from '../src/terminalNames';

const typed = (uuid: string, content: unknown, extra: Record<string, unknown> = {}) => ({
  type: 'user',
  uuid,
  parent_tool_use_id: null,
  message: { content },
  ...extra,
});

describe('the turns a session can be rewound to', () => {
  it('offers the newest first', () => {
    // The turn most likely to be undone is the one just taken.
    expect(rewindTargets([typed('a', 'first'), typed('b', 'second')])).toEqual([
      { uuid: 'b', label: 'second' },
      { uuid: 'a', label: 'first' },
    ]);
  });

  it('leaves out a message folded into a running turn, which has no checkpoint', () => {
    // SDK 0.3.274+ returns these as ordinary user rows. Measured 2026-09-22:
    // the CLI checkpointed none of 54 on this machine.
    expect(
      rewindTargets([
        typed('a', 'first'),
        typed('q', 'actually revert it', { isQueuedCommand: true }),
      ])
    ).toEqual([{ uuid: 'a', label: 'first' }]);
  });

  it('leaves out tool results', () => {
    // A stored session is mostly these, and they are user-role messages too -
    // unfiltered, the picker fills with output nobody typed.
    const result = typed('t', [{ type: 'tool_result', tool_use_id: 'x', content: 'ok' }]);
    expect(rewindTargets([typed('a', 'mine'), result])).toEqual([{ uuid: 'a', label: 'mine' }]);
  });

  it('leaves out the CLI talking to itself', () => {
    expect(rewindTargets([typed('s', 'synthetic', { isSynthetic: true })])).toEqual([]);
    expect(rewindTargets([typed('c', '<local-command-stdout>Set model</local-command-stdout>')])).toEqual(
      []
    );
  });

  /**
   * The same judgement for the wrapper that is ours, missed when the message
   * was added on 2026-09-04 because the panel's fold already drew it as a note
   * - and a fold does nothing for this list, which is built from what the CLI
   * wrote down rather than from what the panel drew.
   *
   * Two failures, and the second is the expensive one. The picker offered the
   * plumbing message as a turn, labelled "the last thing you asked" whenever
   * it was newest. And `targetForTurn` matches on text AND position, so an
   * extra row here shifts every real turn behind it: with the same prompt sent
   * twice, rewinding to the second one landed on this message instead.
   */
  it('leaves out the message saying a terminal command finished', () => {
    const note =
      `<${TERMINAL_LATE_END_TAG}>\n\`npm test\` finished in VS Code terminal [3] - exit 0.\n` +
      `12 passed\n</${TERMINAL_LATE_END_TAG}>`;
    expect(rewindTargets([typed('t', note)])).toEqual([]);

    const targets = rewindTargets([
      typed('u1', 'run the tests'),
      typed('t', note),
      typed('u2', 'run the tests'),
    ]);
    expect(targets.map((target) => target.uuid)).toEqual(['u2', 'u1']);
  });

  it('leaves out a subagent turn', () => {
    // Rewinding is about the conversation, and a subagent's own turns are not
    // points the user ever chose.
    expect(rewindTargets([typed('a', 'mine', { parent_tool_use_id: 'agent-1' })])).toEqual([]);
  });

  it('keeps the words from a turn that also carried an image', () => {
    const withImage = typed('a', [
      { type: 'image', source: {} },
      { type: 'text', text: 'why is this white on white?' },
    ]);
    expect(rewindTargets([withImage])).toEqual([
      { uuid: 'a', label: 'why is this white on white?' },
    ]);
  });

  it('skips a message with no uuid to rewind to', () => {
    // The uuid IS the handle. Without one there is nothing to offer.
    expect(rewindTargets([{ type: 'user', message: { content: 'no id' } }])).toEqual([]);
  });

  it('shortens a long turn rather than filling the picker with it', () => {
    const [target] = rewindTargets([typed('a', 'x'.repeat(200))]);
    expect(target.label.length).toBeLessThanOrEqual(83);
    expect(target.label.endsWith('...')).toBe(true);
  });

  it('flattens a turn written over several lines', () => {
    expect(rewindTargets([typed('a', 'one\n\ntwo')])[0].label).toBe('one two');
  });
});

describe('what the confirmation says', () => {
  it('names the files and the counts', () => {
    expect(
      describePreview({
        canRewind: true,
        filesChanged: ['a.ts', 'b.ts'],
        insertions: 4,
        deletions: 1,
      })
    ).toBe('Restore 2 files: +4 -1');
  });

  it('SAYS SO when a rewind would change nothing', () => {
    // Measured: only the file-editing tools are checkpointed, so a turn that
    // wrote through a shell redirect leaves no backup - and the SDK still
    // answers canRewind: true with an empty list. A button that claims to have
    // worked and did not is worse than one that refuses.
    const said = describePreview({ canRewind: true, filesChanged: [], insertions: 0 });
    expect(said).toContain('Nothing to restore');
    expect(said).toContain('shell command');
  });

  it('does not say nothing changed when a failed backup is why there is nothing', () => {
    // SDK 0.3.354: a dry run leaves such files out of `filesChanged`.
    expect(describePreview({ canRewind: true, filesChanged: [], skippedForFailedBackup: 1 })).toBe(
      'Nothing can be restored. 1 file stays as it is because a backup failed.'
    );
  });

  it('names a failed backup beside the files it can restore', () => {
    expect(
      describePreview({ canRewind: true, filesChanged: ['a.ts'], insertions: 4, deletions: 1, skippedForFailedBackup: 2 })
    ).toBe('Restore 1 file: +4 -1. 2 files stay as they are because a backup failed.');
  });

  it('passes on the reason it cannot', () => {
    expect(describePreview({ canRewind: false, error: 'checkpointing is off' })).toBe(
      'checkpointing is off'
    );
  });

  it('still says something when it cannot and gave no reason', () => {
    expect(describePreview({ canRewind: false })).toBe('This session cannot be rewound.');
  });
});

describe('what the result says', () => {
  it('is plain when everything was restored', () => {
    expect(describeResult({ canRewind: true })).toBe('Files restored.');
  });

  it('reports the files it refused to touch', () => {
    // A symlink or a moved parent directory. Silently skipping them would
    // leave the tree half restored with nothing saying so.
    expect(describeResult({ canRewind: true, skippedLinks: 2 })).toContain('2 left alone');
  });

  it('tells a failed backup apart from an unsafe path, and counts neither twice', () => {
    // SDK 0.3.354: `skippedLinks` counts the failed backups too.
    const said = describeResult({ canRewind: true, skippedLinks: 3, skippedForFailedBackup: 1 });
    expect(said).toContain('2 left alone');
    expect(said).toContain('1 file stays as it is because a backup failed.');
    expect(describeResult({ canRewind: true, skippedLinks: 2, skippedForFailedBackup: 2 })).toBe(
      'Files restored. 2 files stay as they are because a backup failed.'
    );
  });
});

describe('matching a message in the transcript to one on disk', () => {
  const targets = rewindTargets([typed('a', 'first'), typed('b', 'second'), typed('c', 'third')]);

  it('finds it by what it says', () => {
    // The usual case, and the reliable one: the position of a turn in the panel
    // and its position on disk are counted from different lists.
    expect(targetForTurn(targets, 99, 'second')?.uuid).toBe('b');
  });

  it('falls back to the position when the same thing was asked twice', () => {
    const twice = rewindTargets([typed('a', 'again'), typed('b', 'again')]);
    expect(targetForTurn(twice, 0, 'again')?.uuid).toBe('a');
    expect(targetForTurn(twice, 1, 'again')?.uuid).toBe('b');
  });

  it('matches a message the label had to shorten', () => {
    const long = 'x'.repeat(200);
    const stored = rewindTargets([typed('a', long)]);
    expect(targetForTurn(stored, 0, long)?.uuid).toBe('a');
  });

  it('matches across a line break the two sides flatten differently', () => {
    const stored = rewindTargets([typed('a', 'one\ntwo')]);
    expect(targetForTurn(stored, 0, 'one\ntwo')?.uuid).toBe('a');
  });

  it('finds nothing when the turn is not stored at all', () => {
    // A turn the CLI never wrote down - a message that failed to send. Nothing
    // to rewind to, and inventing a neighbour would undo the wrong work.
    expect(targetForTurn(targets, 7, 'never happened')).toBeUndefined();
  });

  it('writes a label the same way on both sides', () => {
    expect(labelFor('  one   two  ')).toBe('one two');
  });
});

describe('the turns a stored session offers, counted as the tab counts them', () => {
  // Found in the 0.8.12 review: the picker kept the `/compact` the panel sent
  // itself while the session sat idle, which the reopened tab drops, so a
  // turn's position named an earlier one once per idle compaction.
  const boundary = {
    type: 'system',
    subtype: 'compact_boundary',
    uuid: 'b1',
    compactMetadata: { trigger: 'manual', preTokens: 233000 },
    logicalParentUuid: 'u1',
  };
  const summary = {
    type: 'user',
    uuid: 's1',
    parentUuid: 'b1',
    isCompactSummary: true,
    message: { role: 'user', content: 'This session is being continued...' },
  };
  const command = {
    type: 'user',
    uuid: 'c1',
    parentUuid: 's1',
    message: { role: 'user', content: '<command-name>/compact</command-name>' },
  };
  const first = { type: 'user', uuid: 'u1', parentUuid: null, message: { role: 'user', content: 'continue' } };
  const later = { type: 'user', uuid: 'u2', parentUuid: 'c1', message: { role: 'user', content: 'continue' } };
  const entries = [first, boundary, summary, command, later];
  const messages = () => [first, { ...summary }, command, later];

  it('leaves out the /compact the panel sent while idle, and the summary', () => {
    expect(storedTargets(messages(), entries, ['b1']).map((target) => target.uuid)).toEqual(['u2', 'u1']);
  });

  it('keeps a /compact the reader typed, which the tab draws too', () => {
    expect(storedTargets(messages(), entries, []).map((target) => target.uuid)).toEqual(['u2', 'c1', 'u1']);
  });
});

