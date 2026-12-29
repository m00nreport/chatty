/**
 * Finding the auto-memory on disk and reading it.
 *
 * The impure half of `memoryFiles.ts`, kept apart from it so the budget - the
 * part with decisions in it - stays a function of its arguments and can be run
 * by the suite without a filesystem.
 *
 * Everything here fails soft. A missing directory, an unreadable file, a
 * home directory that is not where it was expected: all of them mean "no
 * memory to carry", never an error. A session must start whatever this finds,
 * because the alternative is an extension that refuses to work over a feature
 * the user did not ask for.
 */

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { MEMORY_INDEX, splitFrontMatter, type MemoryFile } from './memoryFiles';

/** The filesystem, injected so the suite can describe a directory rather than build one. */
export type MemoryIo = {
  homedir: () => string;
  readdir: (dir: string) => string[];
  readFile: (file: string) => string;
  mtimeMs: (file: string) => number;
  exists: (target: string) => boolean;
};

const defaultIo: MemoryIo = {
  homedir: () => os.homedir(),
  readdir: (dir) => fs.readdirSync(dir),
  readFile: (file) => fs.readFileSync(file, 'utf8'),
  mtimeMs: (file) => fs.statSync(file).mtimeMs,
  exists: (target) => fs.existsSync(target),
};

/**
 * The common string hash with a multiplier of 31, in base 36. With it the
 * names below come out the same as the folders a run of the CLI made.
 */
function slugHash(cwd: string): string {
  let hash = 0;
  for (let index = 0; index < cwd.length; index += 1) {
    hash = ((hash << 5) - hash + cwd.charCodeAt(index)) | 0;
  }
  return Math.abs(hash).toString(36);
}

/** Past this length a folder's name is cut and ends in a hash instead. */
const SLUG_MAX = 200;

/**
 * How the CLI names a working directory's own folder under `~/.claude/projects`.
 *
 * **Every character that is not a letter or a digit becomes a hyphen, and
 * nothing is stripped afterwards.** Past 200 characters the name is cut there
 * and a hash of the ORIGINAL path appended. Measured 2026-12-23 on Windows with
 * CLI 2.1.355: run in a folder with a dot, an underscore, a space and brackets
 * in its name, and in one 200+ characters deep, it made exactly the folders
 * this returns, hash included.
 *
 * **The first version of this was derived from Windows folders alone and was
 * wrong everywhere else**, which is the reason for the emphasis. It replaced
 * only `:` and the two slashes and then dropped a leading hyphen - both of
 * which are invisible on `C:\m00nsolutions\...`, where the drive letter comes
 * first and the only punctuation is the separators. On macOS every absolute
 * path opens with `/`, so the CLI writes `-Users-user-dev-foo` while this
 * returned `Users-user-dev-foo`: no directory, no memories, and no error
 * either, since everything here fails soft. A dot in a folder name missed on
 * Windows too.
 *
 * Case is NOT forced. The folder on disk keeps the drive letter's case while
 * the CLI prints the path lowercased, and only one of those can be right on a
 * case-sensitive filesystem - so the slug is left as the path gave it and
 * `memoryDirectory` falls back to a case-insensitive scan.
 */
export function projectSlug(cwd: string): string {
  const flat = cwd.replace(/[^a-zA-Z0-9]/g, '-');
  return flat.length <= SLUG_MAX ? flat : `${flat.slice(0, SLUG_MAX)}-${slugHash(cwd)}`;
}

/** The memory folder for a working directory, or nothing when there is none. */
export function memoryDirectory(cwd: string, io: MemoryIo = defaultIo): string | undefined {
  let projects: string;
  try {
    projects = path.join(io.homedir(), '.claude', 'projects');
  } catch {
    return undefined;
  }
  const slug = projectSlug(cwd);
  const exact = path.join(projects, slug, 'memory');
  try {
    if (io.exists(exact)) {
      return exact;
    }
    // The fallback the comment above exists for. Only reached when the exact
    // name missed, so it costs a directory listing on a machine where it
    // would otherwise have found nothing at all.
    const lowered = slug.toLowerCase();
    for (const entry of io.readdir(projects)) {
      if (entry.toLowerCase() === lowered) {
        const candidate = path.join(projects, entry, 'memory');
        if (io.exists(candidate)) {
          return candidate;
        }
      }
    }
  } catch {
    return undefined;
  }
  return undefined;
}

/** `modified:` out of the front matter, as epoch milliseconds, or nothing. */
function frontMatterModified(front: string): number | undefined {
  const match = /^\s*modified:\s*(.+)$/m.exec(front);
  if (!match) {
    return undefined;
  }
  const parsed = Date.parse(match[1].trim());
  return Number.isNaN(parsed) ? undefined : parsed;
}

/**
 * `pinned: true` in the front matter.
 *
 * Read leniently, at either nesting - the CLI's own schema is `name`,
 * `description` and a `metadata:` bag, and every non-schema field these files
 * already carry (`node_type`, `originSessionId`, `modified`) sits indented
 * inside that bag. Which is also the evidence that a field we invent will
 * survive: the CLI rewrites these files and has not dropped one yet.
 *
 * Only the literal `true`. A pin is a deliberate act, and guessing at `yes`,
 * `1` or `True` would make a typo look like it worked.
 */
function frontMatterPinned(front: string): boolean {
  return /^\s*pinned:\s*true\s*$/m.test(front);
}

/**
 * Every memory in a folder, index excluded.
 *
 * `MEMORY.md` is left out because the CLI already loads it - it is the one
 * part of the memory that does reach the model today, and carrying it twice
 * would spend budget to say nothing new.
 *
 * A file that cannot be read is skipped rather than failing the batch. One
 * unreadable memory is a memory missing; a throw here is a session missing.
 */
export function readMemories(dir: string, io: MemoryIo = defaultIo): MemoryFile[] {
  let names: string[];
  try {
    names = io.readdir(dir);
  } catch {
    return [];
  }
  const files: MemoryFile[] = [];
  for (const name of names) {
    if (!name.endsWith('.md') || name === MEMORY_INDEX) {
      continue;
    }
    const file = path.join(dir, name);
    try {
      const body = io.readFile(file);
      // The fenced front matter, not the first 600 bytes it once was: swept
      // 2026-08-31, one memory in 179 closed its front matter past byte 600
      // with `modified:` outside the window, and a bare `pinned: true` in the
      // PROSE inside those bytes pinned its file.
      const front = splitFrontMatter(body).front;
      files.push({
        path: file,
        name: name.slice(0, -3),
        body,
        // Front matter first because it is what the CLI itself writes and
        // survives a copy; mtime second because one memory in this project
        // carries no such field at all.
        modified: frontMatterModified(front) ?? io.mtimeMs(file),
        pinned: frontMatterPinned(front),
      });
    } catch {
      continue;
    }
  }
  return files;
}
