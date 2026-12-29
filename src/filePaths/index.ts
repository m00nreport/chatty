/**
 * Turning dropped files into something worth typing. Shared by the host and
 * the webview, so nothing in here may import `vscode`.
 *
 * A file that exists on disk is passed to the model as a PATH, not as bytes:
 * Claude reads it when it needs it, re-reads it if it changed, and costs
 * nothing until then. Base64 is reserved for what has no path of its own - a
 * screenshot on the clipboard.
 *
 * The three halves sit in siblings and this file is only the front door, so
 * that `from './filePaths'` still names the whole of it: `normalise` for the
 * separator questions, `dropFormats` for what a drag carries, `pathGuess` for
 * whether a word in prose is a filename. What is exported here is what the
 * rest of the repo may use; anything else the siblings export is theirs.
 */

export {
  baseName,
  displayName,
  displayPath,
  forNotification,
  isDriveLetter,
  localTarget,
  pathsAsText,
  remoteAuthority,
  sameAuthority,
  shortPath,
  toPosix,
  withoutBidiControls,
} from './normalise';

export {
  DROP_TYPES,
  carriesFiles,
  parseUriList,
  fileUriToPath,
  droppedPaths,
  droppedUrls,
  resourcePaths,
} from './dropFormats';

export { looksLikePath, splitPathToken } from './pathGuess';
