import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import * as path from 'node:path';

/**
 * Nothing in this extension reads the claude.ai sign-in.
 *
 * A third party "may not collect, store, or intermediate Claude.ai credentials
 * or session tokens" (https://code.claude.com/docs/en/legal-and-compliance).
 * The features that need claude.ai go through the CLI under its own login, and
 * dictation runs on the user's own Deepgram key. This sweeps the source rather
 * than trusting anyone's memory of it, so a reader - by a module's name, or by
 * opening the file or the keychain entry directly - fails here instead of
 * shipping.
 */
const SRC = path.join(__dirname, '..', 'src');

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? sources(full) : full.endsWith('.ts') ? [full] : [];
  });
}

const relative = (file: string) => path.relative(SRC, file).split(path.sep).join('/');

describe('the claude.ai sign-in', () => {
  it('has no reader module any more, and nothing imports one', () => {
    const readers = sources(SRC)
      .filter((file) => /from\s+['"](\.\.?\/)+claudeCredentials(\.js)?['"]/.test(readFileSync(file, 'utf8')))
      .map(relative);
    expect(readers).toEqual([]);
  });

  // A mention in a comment is fine; a quoted string the code could open is not.
  it('is not opened anywhere', () => {
    const openers = sources(SRC)
      .filter((file) =>
        /['"]\.credentials\.json['"]|['"]Claude Code-credentials['"]/.test(readFileSync(file, 'utf8'))
      )
      .map(relative);
    expect(openers).toEqual([]);
  });
});
