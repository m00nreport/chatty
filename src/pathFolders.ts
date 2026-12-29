import * as path from 'node:path';

/**
 * The folders of PATH a program may be taken from: the absolute ones.
 *
 * A relative entry, `.` or an empty one, means the folder that is open, and a
 * program in there is the repository's and not the user's own. Quotes come off:
 * Windows accepts an entry written with them.
 */
export function pathFolders(pathValue = process.env.PATH): string[] {
  return (pathValue ?? '')
    .split(path.delimiter)
    .map((entry) => entry.trim().replace(/^"(.*)"$/, '$1'))
    .filter((entry) => path.isAbsolute(entry));
}
