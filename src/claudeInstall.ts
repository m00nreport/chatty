import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

/**
 * Finding the official Claude Code extension's install, once.
 *
 * The `claude` binary is what is borrowed from it (`claudeBinary.ts`): read the
 * extensions directory, keep the names with the right prefix, take the newest,
 * look for a file inside it.
 */

/** The official extension, as the Extensions view knows it. */
export const OFFICIAL_ID = 'anthropic.claude-code';

/** How it names its install directory. */
export const OFFICIAL_PREFIX = `${OFFICIAL_ID}-`;

/** Where VS Code keeps extensions, unless a caller knows better. */
export function extensionsRoot(): string {
  return path.join(os.homedir(), '.vscode', 'extensions');
}

/**
 * Compare two version strings the way versions actually order.
 *
 * **This walk once sorted lexicographically and called the result
 * "newest".** It is not: as strings, `1.10.0` sorts BEFORE `1.9.0`, because
 * `1` is less than `9` one character in. So with both installed - which is
 * ordinary, VS Code leaves the previous version in place until it cleans up -
 * the older one was picked, and the comment above it said the opposite. It
 * survived because the version in use here happens to sort correctly on its
 * own; adding a second install is what exposes it.
 *
 * Segment by segment and numeric. A segment that is not a number sorts as 0,
 * which is what makes a pre-release suffix lose to the plain version rather
 * than throwing.
 */
export function compareVersions(left: string, right: string): number {
  const parts = (value: string) => value.split('.').map((segment) => Number.parseInt(segment, 10));
  const a = parts(left);
  const b = parts(right);
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const first = Number.isFinite(a[index]) ? a[index] : 0;
    const second = Number.isFinite(b[index]) ? b[index] : 0;
    if (first !== second) {
      return first - second;
    }
  }
  return 0;
}

/**
 * Every official install found, newest first.
 *
 * A list rather than one answer, because "newest" is not the whole question:
 * the caller wants the newest install that actually CONTAINS the file it is
 * after, and an install can be present with the file missing - a partial
 * update. Returning the order and letting the caller walk it keeps that
 * decision where the knowledge of what to look for is.
 *
 * An unreadable extensions directory is an empty list, not an error: it means
 * no official extension, which is a supported way to run - a native `claude`
 * on PATH works just as well.
 */
export function officialInstalls(root = extensionsRoot()): string[] {
  let entries: string[];
  try {
    entries = fs.readdirSync(root);
  } catch {
    return [];
  }
  return entries
    .filter((name) => name.startsWith(OFFICIAL_PREFIX))
    .sort((a, b) => compareVersions(b.slice(OFFICIAL_PREFIX.length), a.slice(OFFICIAL_PREFIX.length)))
    .map((name) => path.join(root, name));
}

/**
 * The first of those installs that holds `parts`, or nothing. Asked for
 * `resources/native-binary/claude`.
 */
export function inOfficialInstall(parts: string[], root = extensionsRoot()): string | undefined {
  for (const install of officialInstalls(root)) {
    const candidate = path.join(install, ...parts);
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}
