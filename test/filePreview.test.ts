import { describe, it, expect } from 'vitest';
import { PREVIEW_LIMITS, fileTypeOf, previewKindOf, shownAnswer } from '../src/filePreview';

describe('previewKindOf', () => {
  it('reads the kind off the extension, whatever its case', () => {
    expect(previewKindOf('/tmp/shot.png')).toBe('image');
    expect(previewKindOf('C:\\Users\\me\\Shot.JPG')).toBe('image');
    expect(previewKindOf('page.svg')).toBe('image');
    expect(previewKindOf('run.webm')).toBe('video');
    expect(previewKindOf('clip.MP4')).toBe('video');
    expect(previewKindOf('docs/REPORT.md')).toBe('markdown');
    expect(previewKindOf('notes.markdown')).toBe('markdown');
  });

  it('calls everything else other, including a dot in a folder name', () => {
    expect(previewKindOf('report.pdf')).toBe('other');
    expect(previewKindOf('index.html')).toBe('other');
    expect(previewKindOf('/tmp/v1.png/README')).toBe('other');
    expect(previewKindOf('Makefile')).toBe('other');
    expect(previewKindOf('.png')).toBe('other');
    // Names that live on every object's prototype are not extensions we know.
    expect(previewKindOf('build.constructor')).toBe('other');
    expect(previewKindOf('x.__proto__')).toBe('other');
    expect(fileTypeOf('build.constructor')).toEqual({ kind: 'other' });
  });
});

describe('fileTypeOf', () => {
  it('names the type a blob needs to play or draw, with the kind it belongs to', () => {
    expect(fileTypeOf('a.jpeg')).toEqual({ kind: 'image', mime: 'image/jpeg' });
    expect(fileTypeOf('a.svg')).toEqual({ kind: 'image', mime: 'image/svg+xml' });
    expect(fileTypeOf('a.webm')).toEqual({ kind: 'video' });
    expect(fileTypeOf('a.mp4')).toEqual({ kind: 'video' });
    expect(fileTypeOf('a.md')).toEqual({ kind: 'markdown' });
    expect(fileTypeOf('a.pdf')).toEqual({ kind: 'other' });
  });
});

describe('shownAnswer', () => {
  it('tells the model a wrong path showed nothing, so it can correct it', () => {
    expect(shownAnswer('/tmp/nope.png', { state: 'missing' })).toMatch(/^No file at \/tmp\/nope\.png - nothing was shown/);
    expect(shownAnswer('/tmp', { state: 'folder' })).toMatch(/is a folder.*nothing was shown/);
    expect(shownAnswer('//host/share/a.png', { state: 'elsewhere' })).toMatch(/nothing was shown/);
  });

  it('confirms what was shown, with its kind and size', () => {
    expect(shownAnswer('/tmp/shot.png', { state: 'file', size: 2048 })).toBe(
      'Shown to the user: shot.png (image, 2.0 KB).'
    );
  });

  it('says when the card carries no preview, and why', () => {
    expect(shownAnswer('/tmp/report.pdf', { state: 'file', size: 10 })).toMatch(
      /^Shown to the user as a card without a preview/
    );
    const huge = PREVIEW_LIMITS.video + 1;
    expect(shownAnswer('/tmp/run.webm', { state: 'file', size: huge })).toMatch(
      /without a preview: run\.webm is 50\.0 MB, over the 50\.0 MB/
    );
  });
});
