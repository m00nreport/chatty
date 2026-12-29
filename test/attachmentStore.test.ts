import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { link, mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { MAX_ATTACHMENT_BYTES } from '../src/types';
import {
  ATTACHMENT_MAX_AGE_MS,
  attachmentsDir,
  pruneAttachments,
  safeAttachmentName,
  saveAttachment,
} from '../src/attachmentStore';

describe('rebuilding an attachment name', () => {
  it('keeps an ordinary name and its extension untouched', () => {
    expect(safeAttachmentName('report.pdf')).toBe('report.pdf');
    expect(safeAttachmentName('archive.tar.gz')).toBe('archive.tar.gz');
  });

  it('strips every directory, so a traversal is a plain name', () => {
    // The name comes from the webview, where it came from a File the user
    // dropped. It is attacker-shaped by construction.
    expect(safeAttachmentName('../../etc/passwd')).toBe('passwd');
    expect(safeAttachmentName('..\\..\\Windows\\System32\\evil.dll')).toBe('evil.dll');
    expect(safeAttachmentName('/etc/shadow')).toBe('shadow');
    expect(safeAttachmentName('C:\\Windows\\win.ini')).toBe('win.ini');
  });

  it('leaves nothing that could still name a directory', () => {
    for (const hostile of ['..', '.', '...', '../', '..\\']) {
      const safe = safeAttachmentName(hostile);
      expect(safe).not.toContain('/');
      expect(safe).not.toContain('\\');
      expect(safe === '.' || safe === '..').toBe(false);
    }
  });

  it('falls back to a name when there is nothing left of the original', () => {
    expect(safeAttachmentName('')).toBe('attachment');
    expect(safeAttachmentName('   ')).toBe('attachment');
    expect(safeAttachmentName('...')).toBe('attachment');
    expect(safeAttachmentName('/')).toBe('attachment');
  });

  it('replaces control characters and what Windows refuses', () => {
    expect(safeAttachmentName('a\u0000b.txt')).toBe('a-b.txt');
    expect(safeAttachmentName('re:port<1>.pdf')).toBe('re-port-1-.pdf');
    expect(safeAttachmentName('what?.txt')).toBe('what-.txt');
  });

  it('drops the trailing dot and space Windows would drop silently', () => {
    expect(safeAttachmentName('report.pdf. ')).toBe('report.pdf');
    expect(safeAttachmentName('notes  ')).toBe('notes');
  });

  it('keeps a leading dot, because a dotfile is a real name', () => {
    expect(safeAttachmentName('.gitignore')).toBe('.gitignore');
    expect(safeAttachmentName('.env')).toBe('.env');
  });

  it('guards the reserved device names, extension or not', () => {
    expect(safeAttachmentName('nul')).toBe('_nul');
    expect(safeAttachmentName('NUL.txt')).toBe('_NUL.txt');
    expect(safeAttachmentName('com1.log')).toBe('_com1.log');
    // Not reserved: only the exact names are.
    expect(safeAttachmentName('console.log')).toBe('console.log');
  });

  it('keeps a non-ASCII name rather than mangling it', () => {
    expect(safeAttachmentName('отчёт.pdf')).toBe('отчёт.pdf');
    expect(safeAttachmentName('日本語.txt')).toBe('日本語.txt');
  });

  it('shortens a very long name and still keeps the extension', () => {
    const safe = safeAttachmentName(`${'a'.repeat(400)}.pdf`);
    expect(safe.endsWith('.pdf')).toBe(true);
    expect(safe.length).toBeLessThanOrEqual(140);
  });
});

describe('writing an attachment', () => {
  let dir = '';

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'ccc-attach-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('writes the bytes and answers where they landed', async () => {
    const target = await saveAttachment(dir, 'spec.pdf', Buffer.from('hello').toString('base64'));
    expect(path.dirname(target)).toBe(dir);
    expect(await readFile(target, 'utf8')).toBe('hello');
  });

  it('creates the directory it was given', async () => {
    const nested = path.join(dir, 'attachments');
    const target = await saveAttachment(nested, 'a.txt', '');
    expect(path.dirname(target)).toBe(nested);
  });

  it('never overwrites, so two drops of one name are two files', async () => {
    const first = await saveAttachment(dir, 'shot.png', Buffer.from('one').toString('base64'));
    const second = await saveAttachment(dir, 'shot.png', Buffer.from('two').toString('base64'));
    expect(second).not.toBe(first);
    expect(await readFile(first, 'utf8')).toBe('one');
    expect(await readFile(second, 'utf8')).toBe('two');
    expect(path.basename(second)).toBe('shot-1.png');
  });

  it('writes a traversal name inside the directory and nowhere else', async () => {
    const target = await saveAttachment(dir, '../../escaped.txt', '');
    expect(path.dirname(path.resolve(target))).toBe(path.resolve(dir));
    expect(await readdir(dir)).toEqual(['escaped.txt']);
  });

  it('writes a zero-byte file rather than refusing it', async () => {
    const target = await saveAttachment(dir, 'empty.log', '');
    expect(await readFile(target, 'utf8')).toBe('');
  });

  it('refuses bytes past the transport ceiling', async () => {
    const tooBig = Buffer.alloc(MAX_ATTACHMENT_BYTES + 1).toString('base64');
    await expect(saveAttachment(dir, 'big.bin', tooBig)).rejects.toThrow(/25 MB/);
    expect(await readdir(dir)).toEqual([]);
  });
});

describe('ageing copies out', () => {
  let dir = '';

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'ccc-prune-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('removes what is past the age and keeps what is not', async () => {
    const now = Date.now();
    const old = path.join(dir, 'old.txt');
    const fresh = path.join(dir, 'fresh.txt');
    await writeFile(old, 'x');
    await writeFile(fresh, 'x');
    const longAgo = new Date(now - ATTACHMENT_MAX_AGE_MS - 60_000);
    await utimes(old, longAgo, longAgo);

    await pruneAttachments(dir, ATTACHMENT_MAX_AGE_MS, now);
    expect(await readdir(dir)).toEqual(['fresh.txt']);
  });

  it('keeps a hard link made today to an old file, when aged by ctime', async () => {
    // A staged video: the link shares the recording's mtime, ten days back,
    // and its ctime is the moment it was linked (measured on Windows; POSIX
    // `link()` marks ctime too). By mtime it was deleted on the next
    // activation of any window while a card was still playing it.
    const now = Date.now();
    const recording = path.join(os.tmpdir(), `ccc-recording-${process.pid}.mp4`);
    await writeFile(recording, 'x');
    const tenDays = new Date(now - 10 * 86_400_000);
    await utimes(recording, tenDays, tenDays);
    try {
      await link(recording, path.join(dir, 'staged.mp4'));
      await pruneAttachments(dir, ATTACHMENT_MAX_AGE_MS, Date.now(), 'ctimeMs');
      expect(await readdir(dir)).toEqual(['staged.mp4']);
      await pruneAttachments(dir, ATTACHMENT_MAX_AGE_MS, Date.now());
      expect(await readdir(dir)).toEqual([]);
    } finally {
      await rm(recording, { force: true });
    }
  });

  it('keeps a copy sitting exactly on the boundary', async () => {
    // A whole second: a file system can round the rest of it down, and the
    // copy is then a fraction of a millisecond too old.
    const now = Math.floor(Date.now() / 1000) * 1000;
    const edge = path.join(dir, 'edge.txt');
    await writeFile(edge, 'x');
    const exactly = new Date(now - ATTACHMENT_MAX_AGE_MS);
    await utimes(edge, exactly, exactly);

    await pruneAttachments(dir, ATTACHMENT_MAX_AGE_MS, now);
    expect(await readdir(dir)).toEqual(['edge.txt']);
  });

  it('says nothing about a directory that was never created', async () => {
    await expect(
      pruneAttachments(path.join(dir, 'missing'), ATTACHMENT_MAX_AGE_MS, Date.now())
    ).resolves.toBeUndefined();
  });
});

describe('where copies live', () => {
  it('is a directory of its own under the storage the extension owns', () => {
    expect(attachmentsDir(path.join('storage', 'ccc'))).toBe(
      path.join('storage', 'ccc', 'attachments')
    );
  });
});
