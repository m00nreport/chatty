/**
 * The separator questions, in one place: which spelling a path takes while it
 * is being handled, and how it should read once it comes back out.
 *
 * Its own file because both of the other halves ask them and neither asks the
 * other's: `dropFormats` tidies what a drag hands over, `pathGuess` normalises
 * before counting the segments in a word cut out of a sentence.
 */

const DRIVE_LETTER = /^[a-zA-Z]:/;

/**
 * The Windows drive letter at the head of `text` - `c:` in `c:/src/app.ts` -
 * or undefined when there is none. One definition rather than the
 * `[a-zA-Z]:` patterns that used to sit hand-written at each site that
 * wanted one: a URI path's leading `/c:` and a lone `c:` segment are the same
 * question asked from two directions.
 */
export function driveLetter(text: string): string | undefined {
  const match = DRIVE_LETTER.exec(text);
  return match ? match[0] : undefined;
}

/**
 * The same path with its drive letter upper-cased, and untouched anywhere but
 * Windows.
 *
 * Here rather than beside any one caller because the case is not stable at the
 * source: `Uri.fsPath` hands back `c:\src` where a spawned process reports
 * `C:\src`, so two spellings of one directory reach the code from different
 * doors. Three hand-written versions of this rule existed before it was one -
 * `remoteDevice/device.ts` spent half an evening on the third, and
 * `sessionOptions.ts`'s `withDriveCaseOf` fixes the same defect in the
 * opposite direction.
 *
 * Only the drive letter, never the rest: lower-casing a whole path would make
 * two genuinely different directories compare equal wherever the filesystem
 * is case-sensitive.
 */
export function withDriveLetterCased(path: string): string {
  const drive = driveLetter(path);
  return drive ? drive.toUpperCase() + path.slice(drive.length) : path;
}

/** Whether `segment` is a drive and nothing else - `c:` names a volume, not a file. */
export function isDriveLetter(segment: string): boolean {
  return driveLetter(segment) === segment;
}

/** The one spelling: forward slashes, which Windows accepts and nothing has to escape. */
export function toPosix(path: string): string {
  return path.replace(/\\/g, '/');
}

/**
 * How the path should read in the message. Relative to the workspace when it
 * is inside it - shorter, and the form every path in the conversation already
 * takes - and absolute otherwise. Always forward slashes: a backslash is an
 * escape in most of what reads these, and Windows accepts either.
 */
export function displayPath(path: string, workspaceRoot?: string): string {
  const normalised = toPosix(path);
  if (!workspaceRoot) {
    return normalised;
  }
  const root = toPosix(workspaceRoot).replace(/\/+$/, '');
  // Windows paths are case-insensitive, and the drive letter's case in
  // particular differs between where VS Code reports it and where a drop does.
  const prefix = `${root}/`;
  if (normalised.toLowerCase().startsWith(prefix.toLowerCase())) {
    return normalised.slice(prefix.length);
  }
  return normalised;
}

const BIDI_CONTROLS = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

/**
 * Text with its bidi controls taken out, for a file name or path the panel
 * DRAWS. A U+202E draws `evil\u202Egpj.ts` as `evilst.jpg`, so a row, a hover,
 * a chip or a permission card could name a file other than the real one. The
 * controls are invisible, so nothing a reader needs goes with them.
 *
 * File names only, by the owner's decision on 2026-11-22: the reply and a
 * command are the model's text and are drawn as written - except on the card
 * that approves one, which writes them out (`withUnseenShown`). And only where a
 * name is drawn, never where a path is used - a dropped or mentioned path
 * goes to the model as it is, or it would name a file that does not exist.
 */
export function withoutBidiControls(text: string): string {
  return text.replace(BIDI_CONTROLS, '');
}

/**
 * A name or a sentence with somebody else's text in it, for a VS Code
 * notification. VS Code draws `[text](command:...)` there as a link that runs
 * the command, and a file can be called that on a Mac or Linux.
 */
export function forNotification(text: string): string {
  return withoutBidiControls(text).replace(/\]\(/g, '] (');
}

/**
 * A path cut down to its file and the `folders` above it, with `…/` standing
 * in for the rest: what a path row shows (`ShortPath`), where the absolute path of a
 * file outside the workspace was cut at the panel's edge and the one part the
 * row exists to name - the file - was the part that went. The whole path is on
 * the row's hover.
 *
 * Only a real folder is ever traded for the marker. A leading `/`, a drive
 * letter, `~`, `.` or `..` costs about as much as `…/` does and says more,
 * so `/a/b/c/d.ts` and `../../a/b/c/d.ts` stay as they are. A UNC host is
 * kept in front of the marker (`//host/…/a/b/c/d.ts`): that the file is on
 * another machine is the one thing about the head worth keeping.
 *
 * Bidi controls go first (`withoutBidiControls`).
 */
export function shortPath(path: string, folders = 3): string {
  const clean = withoutBidiControls(path);
  const host = remoteAuthority(clean);
  const head = host === undefined ? '' : `//${host}/`;
  const segments = clean.slice(head.length).split('/');
  const kept = segments.slice(-(folders + 1));
  const dropped = segments.slice(0, segments.length - kept.length);
  if (!dropped.some((segment) => !NOT_FOLDERS.has(segment) && !isDriveLetter(segment))) {
    return clean;
  }
  return `${head}…/${kept.join('/')}`;
}

/** Heads of a path that are not a folder worth trading for the marker. */
const NOT_FOLDERS = new Set(['', '.', '..', '~']);

/**
 * The host a path names, or undefined when it names this machine.
 *
 * `//host/share/x` and `\\host\share\x` are the same path in two spellings,
 * and both put `host` in a URI's AUTHORITY rather than in its path. That is
 * the whole reason this exists: a path the model wrote reaches
 * `workspace.fs` with no user gesture - `checkPaths` stats every path-shaped
 * token as the row is drawn - and on Windows reaching a UNC path opens an SMB
 * session that authenticates on the way. So a sentence in a file Claude read
 * is otherwise enough to make the editor knock on a stranger's door holding
 * the user's credentials.
 *
 * Read exactly the way `Uri.file` reads it - everything between the leading
 * `//` and the next `/` - because a rule that disagreed with the parser it
 * guards would be worse than none: it would refuse paths that were safe and
 * pass through the shape it read differently. An empty authority is therefore
 * not a host, which is why `///x` is local.
 */
export function remoteAuthority(path: string): string | undefined {
  const match = /^\/\/([^/]+)/.exec(toPosix(path));
  return match ? match[1] : undefined;
}

/**
 * Whether `candidate` may be reached from a workspace rooted at `root`.
 *
 * Not "is this a UNC path": a project genuinely can live on a share, and then
 * every path in it is UNC and none of them is an attack. The question is
 * whether it is somewhere else than the folder already open - so a local path
 * is always fine, and a remote one only when the workspace is on that same
 * host.
 *
 * Compared whole and case-insensitively. A hostname is case-insensitive, the
 * two halves arrive from different places, and `startsWith` would make a
 * workspace on `//nas` a skeleton key for `//nas.evil.tld`.
 */
export function sameAuthority(candidate: string, root: string): boolean {
  const host = remoteAuthority(candidate);
  if (host === undefined) {
    return true;
  }
  return host.toLowerCase() === remoteAuthority(root)?.toLowerCase();
}

/**
 * The last segment of a path, whichever separator it uses - what a chip, a
 * mention or a file card is labelled with.
 *
 * Here rather than in the webview's `attachments.ts`, where it started, since
 * the host labels files too (a save dialog's default name, the model's answer
 * from `show_file`) and cannot import from the webview.

 */
export function baseName(path: string): string {
  const segments = path.replace(/[/\\]+$/, '').split(/[/\\]/);
  return segments[segments.length - 1] || path;
}

/**
 * `baseName` as it is DRAWN: without bidi controls. Two names because
 * `baseName` is also used - an extension read off it, the name a save
 * dialog proposes, the name `show_file` reports to the model - and there
 * the real name is the right one.
 */
export function displayName(path: string): string {
  return withoutBidiControls(baseName(path));
}

/**
 * Where a path the MODEL wrote points on this machine - or nothing, when it
 * names another one. `relative` says whether it still has to be joined to
 * `root`; how to join it is the caller's, since one wants a `vscode.Uri` and
 * the other a filesystem path.
 *
 * The one decision both readers of such a path share: `resolvePath` in
 * `sessionPanel/fileActions.ts`, which carries the account of why it refuses,
 * and `filePreviewRead.ts`. They were two copies with two absolute-path tests
 * until a review on 2026-10-14, and a guard kept in two copies is one a fix
 * reaches only half of.
 */
export function localTarget(
  root: string,
  candidate: string
): { path: string; relative: boolean } | undefined {
  const normalised = toPosix(candidate);
  if (!sameAuthority(normalised, root)) {
    return undefined;
  }
  return { path: normalised, relative: !/^([a-zA-Z]:\/|\/)/.test(normalised) };
}

/**
 * The text a drop leaves in the composer. Paths with spaces are quoted so the
 * message still reads as one path rather than two.
 */
export function pathsAsText(paths: string[]): string {
  return paths.map((path) => (path.includes(' ') ? `"${path}"` : path)).join(' ');
}
