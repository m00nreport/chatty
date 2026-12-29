/**
 * What a drag actually carries, and how to read each shape of it. Its own file
 * because these are answers about other people's formats - the OS explorers',
 * VS Code's tree - rather than about paths, and they change when those change.
 */

import { displayPath, driveLetter } from './normalise';

/**
 * The names a drag can carry something attachable under.
 *
 * Which one appears depends on where the drag STARTED, not on what was
 * dragged: the OS file explorers offer `Files`, the VS Code tree offers
 * `resourceurls` and `codeeditors`, and `text/uri-list` turns up from both.
 * The last two are VS Code's own (`DataTransfers` in
 * `src/vs/base/browser/dnd.ts`, `CodeDataTransfers` in
 * `src/vs/platform/dnd/browser/dnd.ts`), lower-cased by the browser.
 *
 * Used to decide whether the composer lights up. Getting this list short is
 * how a drag ends up passing over the panel as though it were not there.
 */
export const DROP_TYPES = ['Files', 'text/uri-list', 'resourceurls', 'codeeditors'] as const;

/** Whether a drag is offering anything this panel could attach. */
export function carriesFiles(types: readonly string[]): boolean {
  return DROP_TYPES.some((type) => types.includes(type));
}

/**
 * The `text/uri-list` format, which is what both VS Code and the OS put on a
 * drag. It is one URI per line, CRLF separated, with `#` comment lines.
 */
export function parseUriList(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'));
}

/** A `file:` URI as a filesystem path, or undefined for anything else. */
export function fileUriToPath(uri: string): string | undefined {
  if (!uri.toLowerCase().startsWith('file://')) {
    return undefined;
  }
  let path: string;
  try {
    path = decodeURIComponent(uri.slice('file://'.length));
  } catch {
    // A malformed escape is not worth failing the whole drop over.
    return undefined;
  }
  // A UNC path keeps its host: file://server/share -> //server/share.
  if (!path.startsWith('/')) {
    return `//${path}`;
  }
  // A Windows drive arrives as /c:/... - the leading slash is URI syntax, not
  // part of the path.
  return driveLetter(path.slice(1)) ? path.slice(1) : path;
}

/** Every dropped `file:` URI as a path. Anything that is not a file is skipped. */
export function droppedPaths(uriList: string, workspaceRoot?: string): string[] {
  return parseUriList(uriList)
    .map(fileUriToPath)
    .filter((path): path is string => path !== undefined)
    .map((path) => displayPath(path, workspaceRoot));
}

/**
 * Every dropped `http(s)` URI. A link from a browser is not a file and has no
 * path to attach - it goes into the draft as text, where WebFetch can reach
 * it. Anything that is neither a file nor a link is skipped.
 */
export function droppedUrls(uriList: string): string[] {
  return parseUriList(uriList).filter((uri) => /^https?:\/\//i.test(uri));
}

/**
 * The paths in VS Code's own `resourceurls`, which is what its explorer tree
 * puts on a drag and which is NOT `text/uri-list`: a JSON array of URI
 * strings. VS Code names it `DataTransfers.RESOURCES` in
 * `src/vs/base/browser/dnd.ts` (microsoft/vscode).
 *
 * `application/vnd.code.uri-list` is a third format, and that one IS a plain
 * uri-list, so it goes through `droppedPaths`.
 */
export function resourcePaths(json: string, workspaceRoot?: string): string[] {
  if (json.trim() === '') {
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    // A drag source that puts something else under this name is not worth
    // failing the whole drop over - the other formats are still readable.
    return [];
  }
  if (!Array.isArray(parsed)) {
    return [];
  }
  return parsed
    .filter((entry): entry is string => typeof entry === 'string')
    .map((entry) => fileUriToPath(entry))
    .filter((path): path is string => path !== undefined)
    .map((path) => displayPath(path, workspaceRoot));
}
