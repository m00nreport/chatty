import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';

/**
 * Which settings a REPOSITORY is allowed to set.
 *
 * A contributed setting with no `scope` defaults to `window`, and a window
 * setting can be written by `.vscode/settings.json` - a file that arrives with
 * the code, from whoever wrote it. For most settings that is the point. For
 * two of these it is a way in:
 *
 * - `claudePath` is the executable this extension spawns, and it is tried
 *   FIRST, ahead of every vetted location, with only an existence check
 *   (`claudeBinary.ts`). A repo naming a file inside itself gets that file run.
 * - `remoteAtStartup` puts the session on claude.ai from its first message,
 *   with no dialog. Its own description says whoever is signed into that
 *   account can drive this machine.
 *
 * Both need the folder to be trusted, and trusting a folder already implies
 * running its code - which is what makes `claudePath` the milder of the two.
 * `remoteAtStartup` is not implied by anything: trust says "run this here", not
 * "stream it off the machine". `machine` scope is how VS Code says a setting is
 * the user's rather than the project's, and `git.path` and
 * `python.defaultInterpreterPath` both use it for exactly this reason.
 *
 * Read as text rather than exercised, like `commandContributions`: the
 * manifest is the whole of the fact, and there is nothing to run.
 */
const root = path.join(__dirname, '..');

interface Property {
  scope?: string;
  type?: string;
}

/**
 * Every contributed setting, across every configuration block.
 *
 * `contributes.configuration` became an ARRAY when the memory and instruction
 * settings were given a group of their own, and reading `.properties` off it
 * silently yields undefined - so this guard would have thrown rather than
 * checked, which is at least loud. Flattened here so adding a third group
 * cannot quietly drop a setting out of the check.
 */
const manifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const blocks: { properties?: Record<string, Property> }[] = Array.isArray(
  manifest.contributes.configuration
)
  ? manifest.contributes.configuration
  : [manifest.contributes.configuration];
const properties: Record<string, Property> = Object.assign(
  {},
  ...blocks.map((block) => block.properties ?? {})
);

/**
 * The two a repository must never be able to set. Named one by one rather
 * than inferred: a rule like "anything ending in Path" would quietly stop
 * covering the next setting that needs this.
 */
const USER_ONLY = [
  'claudeCodeCompanion.claudePath',
  'claudeCodeCompanion.remoteAtStartup',
  // The two memory settings join them for the same reason, one step removed.
  // They decide how much of the user's own auto-memory - notes about how they
  // work, what they decided, what went wrong - is loaded into a session. A
  // repository turning that up is widening what a prompt injection in its own
  // files can reach, and trusting a folder does not say "and read my notes
  // into it".
  'claudeCodeCompanion.loadMemoryBodies',
  'claudeCodeCompanion.memoryTokenBudget',
  // A key that opens the microphone. A repository naming one people press all
  // day would switch it on under them.
  'claudeCodeCompanion.dictationHold',
  'claudeCodeCompanion.dictationHoldKey',
];

describe('settings a workspace may not override', () => {
  it.each(USER_ONLY)('%s is machine-scoped', (key) => {
    expect(properties[key]).toBeDefined();
    // `machine-overridable` is NOT a fix here: it means machine-scoped but
    // settable by a workspace, which is the thing being prevented.
    expect(properties[key].scope).toBe('machine');
  });

  /**
   * The list above has to keep naming settings that exist. A rename would
   * otherwise leave the guard passing over a key nobody contributes, while the
   * real setting went back to window scope.
   */
  it('names only settings the manifest actually contributes', () => {
    for (const key of USER_ONLY) {
      expect(Object.keys(properties)).toContain(key);
    }
  });
});
