/**
 * Reading a file the model asked to show, for the panel and for the tool.
 *
 * A picture or a document is read here and handed to the panel as bytes or
 * text. The panel is never given a `vscode-resource` URL into the file's own
 * folder, the way VS Code's media preview does it: that would mean adding
 * every such folder to the webview's `localResourceRoots`, and a screenshot's
 * folder is usually the temp directory - readable by the panel for as long as
 * it stays open.
 *
 * **A video is the exception, and it goes the way VS Code's own preview goes**
 * - as a `vscode-resource` URL - but from a folder of the extension's own,
 * `previewsDir`, which holds nothing but videos already shown. Reported
 * 2026-10-21: a clip with AAC sound played silent in a card, its volume
 * button greyed, and with sound in a VS Code tab. The bytes were the same;
 * how they reached the player was the one difference, so the card now
 * reaches them the way the tab does. The file is linked into the folder
 * where the disk allows it, and copied where it does not.
 *
 * Node only - no `vscode` - so it runs under the unit suite against real files.
 */
import { createHash, randomUUID } from 'node:crypto';
import { copyFile, link, mkdir, readFile, realpath, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { ATTACHMENT_MAX_AGE_MS, pruneAttachments } from './attachmentStore';
import { localTarget } from './filePaths';
import { PREVIEW_LIMITS, fileTypeOf } from './filePreview';
import type { FilePreviewResult, Looked } from './filePreview';

/** Where videos are staged for the panel, under the extension's global storage. */
export function previewsDir(globalStoragePath: string): string {
  return path.join(globalStoragePath, 'previews');
}

/**
 * Age the staged videos out, a week after each was staged.
 *
 * By ctime, not mtime: most of them are hard links, which share the
 * recording's own mtime, so a clip recorded ten days ago and staged a minute
 * ago was "ten days old" and went at the next activation of any window, under
 * a card still playing it. Measured on Windows 2026-10-22: the link kept the
 * 10-day mtime and its ctime moved to the moment of linking; POSIX `link()`
 * marks ctime too. Showing a clip again does not renew it - touching a hard
 * link would touch the user's own file - so one shown every day is staged
 * again after a week, which for a link costs nothing. Leftover `.part` files
 * go the same way.
 */
export function prunePreviews(globalStoragePath: string, now: number): Promise<void> {
  return pruneAttachments(previewsDir(globalStoragePath), ATTACHMENT_MAX_AGE_MS, now, 'ctimeMs');
}

/**
 * The path on this machine, or nothing when it names another one - the same
 * `localTarget` decision `resolvePath` makes for the card's buttons, so the
 * read and the buttons can never disagree about a path the model wrote.
 */
function onThisMachine(root: string, candidate: string): string | undefined {
  const target = localTarget(root, candidate);
  if (!target) {
    return undefined;
  }
  return target.relative ? path.resolve(root, target.path) : target.path;
}

/** What `look` sees: a file also carries its time of change, which a staged video is named by. */
type Seen = Exclude<Looked, { state: 'file' } | { state: 'elsewhere' }> | { state: 'file'; size: number; mtimeMs: number };

async function look(file: string): Promise<Seen> {
  try {
    const found = await stat(file);
    return found.isFile() ? { state: 'file', size: found.size, mtimeMs: found.mtimeMs } : { state: 'folder' };
  } catch {
    return { state: 'missing' };
  }
}

/** What is at the path, for the tool's answer to the model. */
export async function lookAt(root: string, candidate: string): Promise<Looked> {
  const file = onThisMachine(root, candidate);
  if (!file) {
    return { state: 'elsewhere' };
  }
  // Without the time of change: this is the model's answer, and the staged
  // name is nothing to it.
  const seen = await look(file);
  return seen.state === 'file' ? { state: 'file', size: seen.size } : seen;
}

/**
 * The bytes as an ArrayBuffer of their own. A small Buffer is a view into
 * Node's shared 8 KB pool, so its `buffer` would carry other allocations
 * along, and VS Code transfers an ArrayBuffer whole. A file read whole is
 * usually not pooled, and then it goes as it is rather than copied.
 */
function ownBuffer(bytes: Buffer): ArrayBuffer {
  const whole = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength;
  return (whole ? bytes.buffer : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)) as ArrayBuffer;
}

/**
 * Put a video where the panel may load it from, and say where that is.
 *
 * Named after the file's path, size and time of change, so a file written
 * over gets a new name - the card shows what is there now, the promise the
 * tool makes - and showing the same file again reuses what is there. A hard
 * link costs nothing; across drives, or where links are refused, it is a copy.
 *
 * **Whatever is at the staged name is whole**, which is what lets the first
 * `stat` reuse it. A link is all-or-nothing, so one that already exists
 * (another card got there first) is a finished one. A copy is not, so it is
 * written under a name of its own and renamed into place: two cards drawing
 * the same clip, or a window reloaded mid-copy, used to leave a half-written
 * file under the real name that every later draw then served.
 */
async function stageVideo(file: string, size: number, mtimeMs: number, dir: string): Promise<string> {
  const name =
    createHash('sha1').update(`${file}|${size}|${mtimeMs}`).digest('hex').slice(0, 20) +
    path.extname(file).toLowerCase();
  const staged = path.join(dir, name);
  try {
    await stat(staged);
    return staged;
  } catch {
    // Not staged yet.
  }
  await mkdir(dir, { recursive: true });
  // The file itself rather than a symlink to it: Linux's `link()` does not
  // follow one, and a relative target would dangle inside this folder.
  const source = await realpath(file);
  try {
    await link(source, staged);
    return staged;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      return staged;
    }
  }
  const part = `${staged}.${randomUUID()}.part`;
  try {
    await copyFile(source, part);
    await rename(part, staged);
  } catch (error) {
    await rm(part, { force: true });
    // Windows refuses to rename over a staged file another card finished and
    // is playing. That one is whole, so it is the answer.
    await stat(staged).catch(() => {
      throw error;
    });
  }
  return staged;
}

/** Where a video is staged, and how the panel addresses a file there. */
export type VideoStage = { dir: string; toUrl: (stagedPath: string) => string };

/**
 * The file as the card needs it. Never throws: a card that asked gets an
 * answer, or it would say "Loading" for good.
 *
 * `limits` is a parameter so a test can hit the cap with a seven-byte file.
 */
export async function readPreview(
  root: string,
  candidate: string,
  stage: VideoStage,
  limits: typeof PREVIEW_LIMITS = PREVIEW_LIMITS
): Promise<FilePreviewResult> {
  const file = onThisMachine(root, candidate);
  const looked = file ? await look(file) : undefined;
  if (!file || looked?.state !== 'file') {
    return { state: 'missing' };
  }
  const type = fileTypeOf(file);
  if (type.kind === 'other') {
    return { state: 'other', size: looked.size };
  }
  // Checked on the stat, before reading: a file over the cap is never read
  // into memory at all.
  if (looked.size > limits[type.kind]) {
    return { state: 'tooLarge', size: looked.size };
  }
  if (type.kind === 'video') {
    try {
      const staged = await stageVideo(file, looked.size, looked.mtimeMs, stage.dir);
      return { state: 'video', url: stage.toUrl(staged), size: looked.size };
    } catch {
      // Gone since the stat is still "no longer there". Anything else went
      // wrong in the extension's own storage - full, read-only, locked - and
      // the user's file is fine: the card keeps its Open and Save buttons
      // rather than saying the file has gone.
      const again = await look(file);
      return again.state === 'file' ? { state: 'other', size: again.size } : { state: 'missing' };
    }
  }
  try {
    const bytes = await readFile(file);
    if (type.kind === 'markdown') {
      return { state: 'markdown', text: bytes.toString('utf8'), size: bytes.byteLength };
    }
    return { state: 'image', mime: type.mime, bytes: ownBuffer(bytes), size: bytes.byteLength };
  } catch {
    // Deleted between the stat and the read, or not readable by this user.
    return { state: 'missing' };
  }
}
