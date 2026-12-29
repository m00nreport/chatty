import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lookAt, readPreview } from '../src/filePreviewRead';
import type { VideoStage } from '../src/filePreviewRead';

/**
 * Real files in a temp directory: what this module decides is what the disk
 * said, so a stubbed `stat` would be testing the stub.
 */
let root = '';
/** Where videos are staged, and a URL that says plainly which file it names. */
let stage: VideoStage;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'chatty-preview-'));
  writeFileSync(join(root, 'shot.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]));
  writeFileSync(join(root, 'notes.md'), '# Title\n\nBody with ü.\n');
  writeFileSync(join(root, 'report.pdf'), 'pdf');
  mkdirSync(join(root, 'folder.png'));
  writeFileSync(join(root, 'clip.webm'), Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 9, 9]));
  stage = { dir: join(root, 'staged'), toUrl: (staged) => `url:${staged}` };
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('readPreview', () => {
  it('hands an image back as exactly its own bytes, with its type', async () => {
    const result = await readPreview(root, join(root, 'shot.png'), stage);
    expect(result.state).toBe('image');
    if (result.state !== 'image') {
      return;
    }
    expect(result.mime).toBe('image/png');
    expect(result.size).toBe(7);
    // An ArrayBuffer of its own, not a view into Node's shared pool: the
    // pool's buffer is 8 KB of other files' bytes.
    expect(result.bytes).toBeInstanceOf(ArrayBuffer);
    expect([...new Uint8Array(result.bytes)]).toEqual([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  });

  it('resolves a relative path against the working folder', async () => {
    const result = await readPreview(root, 'notes.md', stage);
    // 23 bytes for 22 characters: the size is the file's, not the string's.
    expect(result).toEqual({ state: 'markdown', text: '# Title\n\nBody with ü.\n', size: 23 });
  });

  it('answers a type it does not preview with its size alone', async () => {
    expect(await readPreview(root, 'report.pdf', stage)).toEqual({ state: 'other', size: 3 });
  });

  it('says missing for a path that is not there, and for a folder', async () => {
    expect(await readPreview(root, 'gone.png', stage)).toEqual({ state: 'missing' });
    expect(await readPreview(root, 'folder.png', stage)).toEqual({ state: 'missing' });
  });

  it('does not read a file over its kind’s cap', async () => {
    const result = await readPreview(root, 'shot.png', stage, { image: 4, video: 4, markdown: 4 });
    expect(result).toEqual({ state: 'tooLarge', size: 7 });
  });

  it('refuses another machine’s path without touching it', async () => {
    expect(await readPreview(root, '//files.example.tld/s/x.png', stage)).toEqual({ state: 'missing' });
  });
});

describe('a video', () => {
  /**
   * The one file that goes by URL rather than by bytes: a clip with AAC sound
   * played silent from a blob in a card and with sound in a VS Code tab, which
   * loads by URL. So it is put where the panel may load it from - the staging
   * folder, nothing else - and the card is handed that file's URL.
   */
  it('is staged in the previews folder and handed over as a URL to the staged file', async () => {
    const result = await readPreview(root, 'clip.webm', stage);
    expect(result.state).toBe('video');
    if (result.state !== 'video') {
      return;
    }
    expect(result.size).toBe(6);
    const staged = result.url.replace(/^url:/, '');
    expect(staged.startsWith(stage.dir)).toBe(true);
    expect(staged.endsWith('.webm')).toBe(true);
    expect(statSync(staged).size).toBe(6);
  });

  it('is staged once while it is unchanged, and again under a new name once it changes', async () => {
    const first = await readPreview(root, 'clip.webm', stage);
    const again = await readPreview(root, 'clip.webm', stage);
    expect(again).toEqual(first);
    writeFileSync(join(root, 'clip.webm'), Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 7, 7, 7]));
    const changed = await readPreview(root, 'clip.webm', stage);
    expect(changed.state === 'video' && changed.url).not.toBe(first.state === 'video' && first.url);
    // The earlier staging is left as it was: an older card still has its file.
    expect(first.state === 'video' && existsSync(first.url.replace(/^url:/, ''))).toBe(true);
  });

  it('is staged whole when two cards draw it at once', async () => {
    writeFileSync(join(root, 'twice.mp4'), Buffer.alloc(4096, 7));
    const both = await Promise.all([
      readPreview(root, 'twice.mp4', stage),
      readPreview(root, 'twice.mp4', stage),
    ]);
    expect(both[0]).toEqual(both[1]);
    expect(both[0].state).toBe('video');
    const staged = both[0].state === 'video' ? both[0].url.replace(/^url:/, '') : '';
    expect(statSync(staged).size).toBe(4096);
    expect(readdirSync(stage.dir).filter((name) => name.endsWith('.part'))).toEqual([]);
  });

  it('keeps its buttons when the staging folder cannot be written, rather than saying it is gone', async () => {
    // A file where the folder should be: `mkdir` fails, as it would on a full
    // or read-only disk. The user's file is fine and the card must say so.
    const blocked = join(root, 'blocked');
    writeFileSync(blocked, 'not a folder');
    const result = await readPreview(root, 'twice.mp4', { dir: join(blocked, 'previews'), toUrl: stage.toUrl });
    expect(result).toEqual({ state: 'other', size: 4096 });
  });
});

describe('lookAt', () => {
  it('reports what the tool tells the model', async () => {
    expect(await lookAt(root, 'shot.png')).toEqual({ state: 'file', size: 7 });
    expect(await lookAt(root, 'gone.png')).toEqual({ state: 'missing' });
    expect(await lookAt(root, 'folder.png')).toEqual({ state: 'folder' });
    expect(await lookAt(root, '//files.example.tld/s/x.png')).toEqual({ state: 'elsewhere' });
  });
});
