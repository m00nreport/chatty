/**
 * Where bytes go when they have no path of their own.
 *
 * A file that exists on disk is always passed to the model as a PATH - Claude
 * reads it when it needs to, re-reads it when it changed, and it costs nothing
 * until then. This module is the fallback for the drags that carry no path at
 * all: a browser's downloads bar, a mail client's attachment, a clipboard
 * paste. Those arrive as bytes, so a copy is written here and the copy's path
 * is what travels.
 *
 * Nothing in here imports `vscode`, so all of it is testable directly.
 */
import { constants } from 'node:fs';
import { mkdir, open, readdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { MAX_ATTACHMENT_BYTES } from './types';

/** How long a written copy survives. Pruned at activation, not per session. */
export const ATTACHMENT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** Windows refuses these as filenames whatever the extension. */
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/**
 * The name a copy is written under, rebuilt rather than trusted.
 *
 * It arrives from the webview, where it came from a `File` the user dropped,
 * so it is attacker-shaped by construction: a separator or a `..` in it would
 * put the write outside the directory, and a control character or a trailing
 * dot makes a name Windows will not open afterwards.
 *
 * The extension is deliberately preserved. Read decides how to open a file by
 * its extension, so a PDF that lands as `document` rather than `document.pdf`
 * is read as bytes and the attachment is useless.
 */
export function safeAttachmentName(name: string): string {
  // Only the last segment, whichever separator was used - a Windows path
  // dropped on a Linux host still has to lose its directories, and stripping
  // the separators is what makes `../../etc/passwd` a plain file name.
  const base = name.split(/[/\\]/).pop() ?? '';
  const cleaned = base
    // Control characters, and the characters Windows refuses outright.
    // Escapes rather than the literal bytes: those are invisible in an editor
    // and do not reliably survive being copied from one file to another.
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '-')
    // Windows drops a trailing dot or space silently, so a name ending in
    // one is not the name that gets written. Leading dots are kept: a
    // dropped `.gitignore` should stay `.gitignore`, and `..` cannot escape
    // anything now that every separator is gone.
    .replace(/[.\s]+$/g, '')
    .trim();
  if (cleaned === '') {
    return 'attachment';
  }

  const extension = path.extname(cleaned);
  const stem = cleaned.slice(0, cleaned.length - extension.length) || 'attachment';
  // A reserved name is reserved with any extension: `nul.txt` is still NUL.
  const guarded = RESERVED.test(stem) ? `_${stem}` : stem;
  // Long enough to stay recognisable in the transcript, short enough that the
  // directory plus the name clears the path limits on every platform.
  return `${guarded.slice(0, 120)}${extension.slice(0, 20)}`;
}

/** Where this extension's copies live, under storage it owns. */
export function attachmentsDir(globalStoragePath: string): string {
  return path.join(globalStoragePath, 'attachments');
}

/**
 * Write one attachment and answer where it landed.
 *
 * Opened with `wx` so an existing file is never overwritten: two drops of the
 * same screenshot in the same second are two attachments, not one, and a
 * silent overwrite would change a file the model may already have read.
 */
export async function saveAttachment(dir: string, name: string, base64: string): Promise<string> {
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.byteLength > MAX_ATTACHMENT_BYTES) {
    throw new Error(`That file is larger than ${Math.round(MAX_ATTACHMENT_BYTES / 1024 / 1024)} MB.`);
  }
  await mkdir(dir, { recursive: true });

  const safe = safeAttachmentName(name);
  const extension = path.extname(safe);
  const stem = safe.slice(0, safe.length - extension.length);

  // Bounded rather than infinite: a loop that cannot end is worse than a drop
  // that reports it could not find a free name.
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const candidate = attempt === 0 ? safe : `${stem}-${attempt}${extension}`;
    const target = path.join(dir, candidate);
    // Defence in depth. `safeAttachmentName` already removed every separator,
    // so this can only fire if that function is ever weakened - which is
    // exactly when a check like this earns its place.
    if (path.dirname(path.resolve(target)) !== path.resolve(dir)) {
      throw new Error('That file name cannot be used.');
    }
    try {
      const handle = await open(target, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL);
      try {
        await handle.writeFile(bytes);
      } finally {
        await handle.close();
      }
      return target;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        throw error;
      }
    }
  }
  throw new Error('Could not find a free name for that attachment.');
}

/**
 * Drop copies older than `maxAgeMs`.
 *
 * A copy has to outlive the turn that attached it, because a resumed session
 * can re-read the path days later - but not forever, or a directory the user
 * never sees grows without bound. Failure here is deliberately silent: this
 * runs at activation and a housekeeping error is not worth a dialog.
 *
 * `clock` is the time that says when a file arrived in `dir`: its time of
 * change, for a copy we wrote. `prunePreviews` is the folder where it is not.
 */
export async function pruneAttachments(
  dir: string,
  maxAgeMs: number,
  now: number,
  clock: 'mtimeMs' | 'ctimeMs' = 'mtimeMs'
): Promise<void> {
  let entries: string[];
  try {
    entries = await readdir(dir);
  } catch {
    // No directory yet is the normal case, not a failure.
    return;
  }
  for (const entry of entries) {
    const target = path.join(dir, entry);
    try {
      const info = await stat(target);
      if (now - info[clock] > maxAgeMs) {
        await rm(target, { force: true, recursive: true });
      }
    } catch {
      // A file that vanished under us, or one that is locked. Either way the
      // next activation tries again.
    }
  }
}
