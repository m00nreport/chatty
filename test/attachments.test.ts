import { describe, it, expect } from 'vitest';
import { baseName, displayName } from '../src/filePaths';
import {
  addFileChips,
  canSend,
  composeMessage,
  dataUrl,
  draftWithAppended,
  fileChip,
  filesFrom,
  formatDimensions,
  isAlreadyAttached,
  isSupportedImage,
  MAX_IMAGE_BYTES,
  pasteTakesFiles,
  rejectionReason,
  routeFor,
  stripDataUrl,
  remoteSentImages,
} from '../webview-ui/src/attachments';
import { MAX_ATTACHMENT_BYTES } from '../src/types';
import type { Chip } from '../webview-ui/src/attachments';

const image = (id: string, data = 'AAAB'): Chip => ({
  kind: 'image',
  id,
  name: 'shot.png',
  size: 4,
  mediaType: 'image/png',
  data,
  width: 240,
  height: 120,
});

describe('attachment guards', () => {
  it('accepts exactly the formats the Messages API takes', () => {
    for (const type of ['image/png', 'image/jpeg', 'image/gif', 'image/webp']) {
      expect(isSupportedImage(type)).toBe(true);
    }
    // Common near misses. A .bmp or an .svg looks like an image in a file
    // picker and is rejected by the server, so it has to be caught here.
    for (const type of ['image/bmp', 'image/svg+xml', 'application/pdf', 'text/plain', '']) {
      expect(isSupportedImage(type)).toBe(false);
    }
  });

  it('sends an image inline and everything else to disk', () => {
    expect(routeFor({ type: 'image/png', size: 10 })).toBe('inline');
    // Not refused any more: Read opens a PDF, an HTML page and a log by path,
    // so the only question is which transport, never whether at all.
    for (const type of ['application/pdf', 'text/html', 'image/svg+xml', 'image/bmp', '']) {
      expect(routeFor({ type, size: 10 })).toBe('disk');
    }
  });

  it('inlines an image exactly at the API ceiling and disks the one past it', () => {
    expect(routeFor({ type: 'image/png', size: MAX_IMAGE_BYTES })).toBe('inline');
    // The old behaviour refused this outright. The file was always readable -
    // it just could not go inline - so it takes the path route instead.
    expect(routeFor({ type: 'image/png', size: MAX_IMAGE_BYTES + 1 })).toBe('disk');
  });

  it('refuses only what the drop itself cannot carry, and says how to get past it', () => {
    expect(rejectionReason({ size: MAX_ATTACHMENT_BYTES, name: 'big.pdf' })).toBeUndefined();
    const reason = rejectionReason({ size: MAX_ATTACHMENT_BYTES + 1, name: 'big.pdf' });
    expect(reason).toContain('big.pdf');
    expect(reason).toContain('file explorer');
  });

  it('survives a nameless clipboard file', () => {
    expect(rejectionReason({ size: MAX_ATTACHMENT_BYTES + 1, name: '' })).toContain('That file');
  });

  it('takes a zero-byte file rather than treating it as nothing', () => {
    expect(rejectionReason({ size: 0, name: 'empty.log' })).toBeUndefined();
    expect(routeFor({ type: 'text/plain', size: 0 })).toBe('disk');
  });
});

describe('base64 handling', () => {
  it('drops the data URL prefix a FileReader produces', () => {
    expect(stripDataUrl('data:image/png;base64,AAAB')).toBe('AAAB');
  });

  it('leaves a bare base64 string alone', () => {
    expect(stripDataUrl('AAAB')).toBe('AAAB');
  });

  it('round-trips through the URL the thumbnail is rendered from', () => {
    expect(stripDataUrl(dataUrl({ mediaType: 'image/png', data: 'AAAB' }))).toBe('AAAB');
  });
});

/** The multiplication sign the chip uses, not the letter x. */
const TIMES = String.fromCharCode(0x00d7);

describe('formatDimensions', () => {
  it('reads as a size, with a multiplication sign', () => {
    expect(formatDimensions(274, 83)).toBe(`274${TIMES}83`);
  });

  it('says nothing when the image would not decode', () => {
    // A chip that says "0x0" is worse than a chip that says only its name.
    expect(formatDimensions(0, 0)).toBe('');
    expect(formatDimensions(274, 0)).toBe('');
    expect(formatDimensions(0, 83)).toBe('');
  });
});

describe('file chips', () => {
  it('is labelled with the file name, not the path', () => {
    expect(fileChip('src/components/Composer.tsx').name).toBe('Composer.tsx');
    expect(fileChip('src/components/Composer.tsx').path).toBe('src/components/Composer.tsx');
  });

  it('reads a name off either separator, and off a bare name', () => {
    expect(baseName('c:\\m00nsolutions\\a.ts')).toBe('a.ts');
    expect(baseName('/home/user/a.ts')).toBe('a.ts');
    expect(baseName('a.ts')).toBe('a.ts');
  });

  it('names a dropped folder after the folder, not an empty string', () => {
    expect(baseName('src/components/')).toBe('components');
    // baseName is also USED (an extension, a save name, show_file's answer),
    // so it keeps the real name; only the drawn one loses what would disguise it.
    expect(baseName('src/evil\u202Egpj.ts')).toBe('evil\u202Egpj.ts');
    expect(displayName('src/evil\u202Egpj.ts')).toBe('evilgpj.ts');
  });

  it('ignores a file that is already attached', () => {
    // Dropping the same file twice is a slip, not a request for two copies.
    const once = addFileChips([], ['src/a.ts']);
    expect(addFileChips(once, ['src/a.ts'])).toBe(once);
  });

  it('ignores a path that repeats inside one drop', () => {
    // A multi-select in the explorer can carry the same file twice.
    const chips = addFileChips([], ['src/a.ts', 'src/b.ts', 'src/a.ts']);
    expect(chips.map((chip) => chip.kind === 'file' && chip.path)).toEqual([
      'src/a.ts',
      'src/b.ts',
    ]);
  });

  it('keeps the new ones when a drop mixes old and new', () => {
    const chips = addFileChips(addFileChips([], ['src/a.ts']), ['src/a.ts', 'src/b.ts']);
    expect(chips.map((chip) => chip.kind === 'file' && chip.path)).toEqual(['src/a.ts', 'src/b.ts']);
  });

  it('does not confuse two files that share a name', () => {
    const chips = addFileChips([], ['src/a/index.ts', 'src/b/index.ts']);
    expect(chips).toHaveLength(2);
    expect(chips.every((chip) => chip.name === 'index.ts')).toBe(true);
  });

  it('gives every chip its own id, so removing one removes one', () => {
    const chips = addFileChips([], ['a.ts', 'b.ts']);
    expect(new Set(chips.map((chip) => chip.id)).size).toBe(2);
  });
});

describe('a link dropped into the draft', () => {
  it('goes in on its own when the composer is empty', () => {
    expect(draftWithAppended('', 'https://example.com/a')).toBe('https://example.com/a');
  });

  it('follows what is already there, one space and never two', () => {
    expect(draftWithAppended('read this', 'https://example.com/a')).toBe(
      'read this https://example.com/a'
    );
    expect(draftWithAppended('read this   ', 'https://example.com/a')).toBe(
      'read this https://example.com/a'
    );
    expect(draftWithAppended('read this\n', 'https://example.com/a')).toBe(
      'read this https://example.com/a'
    );
  });

  it('takes several at once', () => {
    expect(draftWithAppended('compare', 'https://a.test https://b.test')).toBe(
      'compare https://a.test https://b.test'
    );
  });

  it('adds no space in front of a draft that was only whitespace', () => {
    expect(draftWithAppended('   ', 'https://example.com/a')).toBe('https://example.com/a');
  });
});

describe('composeMessage', () => {
  it('puts the paths on their own line, ahead of the question', () => {
    const { text } = composeMessage('what is wrong here?', addFileChips([], ['src/a.ts']));
    expect(text).toBe('src/a.ts\nwhat is wrong here?');
  });

  it('quotes a path with a space so it stays one path', () => {
    const { text } = composeMessage('', addFileChips([], ['my docs/a.ts']));
    expect(text).toBe('"my docs/a.ts"');
  });

  it('sends a bare question when nothing is attached', () => {
    expect(composeMessage('  hello  ', [])).toEqual({
      text: 'hello',
      images: [],
      previews: [],
      quoted: false,
    });
  });

  it('opens with the quote being replied to', () => {
    const composed = composeMessage('why?', [], undefined, 'the line');
    expect(composed.text).toBe('> the line\n\nwhy?');
    expect(composed.quoted).toBe(true);
  });

  it('puts the quote ahead of the attached paths too', () => {
    const chips = addFileChips([], ['src/a.ts']);
    expect(composeMessage('why?', chips, undefined, 'q').text).toBe(
      `> q\n\n${composeMessage('why?', chips).text}`
    );
  });

  it('sends a slash command bare and keeps the quote for the next message', () => {
    const composed = composeMessage('/compact', [], undefined, 'q');
    expect(composed.text).toBe('/compact');
    expect(composed.quoted).toBe(false);
  });

  it('sends a quote with no words as the whole message', () => {
    const composed = composeMessage('', [], undefined, 'q');
    expect(composed.text).toBe('> q');
    expect(composed.quoted).toBe(true);
  });

  it('sends a quote with only a picture beside it', () => {
    const composed = composeMessage('', [image('a1')], undefined, 'q');
    expect(composed.text).toBe('> q');
    expect(composed.quoted).toBe(true);
  });
});

describe('canSend', () => {
  it('needs something: words, an attachment, the open file or a quote', () => {
    expect(canSend('', 0, false)).toBe(false);
    expect(canSend('  ', 0, false, undefined)).toBe(false);
    expect(canSend('hi', 0, false)).toBe(true);
    expect(canSend('', 1, false)).toBe(true);
    expect(canSend('', 0, true)).toBe(true);
  });

  it('takes a quote on its own, the way it takes an attachment on its own', () => {
    expect(canSend('', 0, false, 'the line')).toBe(true);
  });

  /**
   * The panel answers a bare `/mcp` itself, by matching the sent text - so
   * the open file, offered with every other send, would make it miss and
   * send the command to the CLI instead. Found by a review of 588e6f9.
   */
  it('leaves the open file off a bare /mcp, which the panel answers itself', () => {
    expect(composeMessage(' /mcp ', [], { path: 'src/a.ts' }).text).toBe('/mcp');
  });

  it('still offers the open file with an ordinary question', () => {
    expect(composeMessage('why?', [], { path: 'src/a.ts' }).text).toContain('src/a.ts');
  });

  it('describes each image for the transcript without re-sending it', () => {
    // The bubble draws a pill, not the picture: a full-width screenshot in
    // every message buries the conversation around it.
    const { previews } = composeMessage('look', [image('a1')]);
    expect(previews).toEqual([
      { url: 'data:image/png;base64,AAAB', name: 'shot.png', size: `240${TIMES}120` },
    ]);
  });

  it('has no preview for an image that would not decode', () => {
    const undecodable = { ...(image('a1') as Record<string, unknown>), width: 0, height: 0 };
    const { previews } = composeMessage('look', [undecodable as never]);
    expect(previews[0].size).toBe('');
  });

  it('sends attached files with no question as just the paths', () => {
    const { text } = composeMessage('   ', addFileChips([], ['a.ts', 'b.ts']));
    expect(text).toBe('a.ts b.ts');
  });

  it('hands images over as blocks and keeps them out of the text', () => {
    const { text, images } = composeMessage('look', [image('a1')]);
    expect(text).toBe('look');
    expect(images).toEqual([{ mediaType: 'image/png', data: 'AAAB' }]);
  });

  it('separates the two kinds when both are attached', () => {
    const chips = addFileChips([image('a1')], ['src/a.ts']);
    const { text, images } = composeMessage('compare these', chips);
    expect(text).toBe('src/a.ts\ncompare these');
    expect(images).toHaveLength(1);
  });

  it('keeps several images in the order they were attached', () => {
    const { images } = composeMessage('', [image('a1', 'ONE'), image('a2', 'TWO')]);
    expect(images.map((i) => i.data)).toEqual(['ONE', 'TWO']);
  });

  it('sends the model only the two fields the API takes', () => {
    const { images } = composeMessage('', [image('a1')]);
    expect(Object.keys(images[0]).sort()).toEqual(['data', 'mediaType']);
  });
});

describe('reading a paste or a drop', () => {
  const transfer = (items: unknown[]) => ({ items }) as unknown as DataTransfer;
  const fileItem = (file: unknown) => ({ kind: 'file', getAsFile: () => file });

  const stringItem = (type: string) => ({ kind: 'string', type, getAsFile: () => null });

  it('takes the file entries and ignores the text ones', () => {
    // A screenshot paste carries the image plus text/html describing it; taking
    // everything would attach the same picture and then fail on the string.
    const png = { type: 'image/png', name: 'shot.png', size: 1 };
    const files = filesFrom(
      transfer([stringItem('text/html'), fileItem(png), stringItem('text/plain')])
    );
    expect(files).toEqual([png]);
  });

  it('takes a dropped file whatever its type', () => {
    const pdf = { type: 'application/pdf', name: 'spec.pdf', size: 1 };
    const unknown = { type: '', name: 'LICENSE', size: 1 };
    expect(filesFrom(transfer([fileItem(pdf), fileItem(unknown)]))).toEqual([pdf, unknown]);
  });

  it('survives an item that reports a file and returns none', () => {
    expect(filesFrom(transfer([fileItem(null)]))).toEqual([]);
  });

  it('handles no transfer and no items at all', () => {
    expect(filesFrom(null)).toEqual([]);
    expect(filesFrom({} as DataTransfer)).toEqual([]);
  });
});

describe('what a paste is allowed to take', () => {
  const transfer = (items: unknown[]) => ({ items }) as unknown as DataTransfer;
  const fileItem = (file: unknown) => ({ kind: 'file', getAsFile: () => file });
  const stringItem = (type: string) => ({ kind: 'string', type, getAsFile: () => null });
  const png = { type: 'image/png', name: 'shot.png', size: 1 } as unknown as File;
  const html = { type: 'text/html', name: 'clip.html', size: 1 } as unknown as File;

  it('takes a pasted screenshot, which is what this started as', () => {
    const data = transfer([fileItem(png)]);
    expect(pasteTakesFiles(data, [png])).toEqual([png]);
  });

  it('leaves a rich-text paste alone', () => {
    // Word and every browser put the text on the clipboard AND an .html file
    // beside it. Taking the file would swallow the paste and attach something
    // the user never chose.
    const data = transfer([stringItem('text/plain'), fileItem(html)]);
    expect(pasteTakesFiles(data, [html])).toEqual([]);
  });

  it('takes a pasted file when there is no text to lose', () => {
    const data = transfer([fileItem(html)]);
    expect(pasteTakesFiles(data, [html])).toEqual([html]);
  });

  it('prefers the image when a paste carries both', () => {
    const data = transfer([stringItem('text/plain'), fileItem(png), fileItem(html)]);
    expect(pasteTakesFiles(data, [png, html])).toEqual([png]);
  });

  it('takes nothing from an empty paste', () => {
    expect(pasteTakesFiles(transfer([]), [])).toEqual([]);
    expect(pasteTakesFiles(null, [])).toEqual([]);
  });
});

describe('the file open in the editor', () => {
  const open = { path: 'src/open.ts', startLine: 42, endLine: 51 };

  it('follows the attachments, labelled, on its own line', () => {
    // Ambient context deserves less weight than something chosen, and the
    // label is what lets the model tell the two apart.
    const { text } = composeMessage('why?', addFileChips([], ['src/a.ts']), open);
    expect(text).toBe('src/a.ts\nsrc/open.ts:42-51 (selected in the editor)\nwhy?');
  });

  it('goes on its own when nothing else is attached', () => {
    const { text } = composeMessage('what does this do?', [], open);
    expect(text).toBe('src/open.ts:42-51 (selected in the editor)\nwhat does this do?');
  });

  it('is left out when the same file is attached by hand', () => {
    // Mentioning it twice is noise, and the explicit one is the stronger signal.
    const chips = addFileChips([], ['src/open.ts']);
    expect(isAlreadyAttached(chips, open)).toBe(true);
    expect(composeMessage('why?', chips, open).text).toBe('src/open.ts\nwhy?');
  });

  it('is kept when a different file is attached', () => {
    expect(isAlreadyAttached(addFileChips([], ['src/other.ts']), open)).toBe(false);
  });

  it('is not confused by an attached image', () => {
    expect(isAlreadyAttached([image('a1')], open)).toBe(false);
  });

  it('changes nothing when there is no editor', () => {
    expect(composeMessage('hello', [], undefined).text).toBe('hello');
    expect(composeMessage('hello', []).text).toBe('hello');
  });
});

describe('an image that arrived from the phone', () => {
  // The bridge hands over ImageAttachment - a media type and base64 - while
  // the transcript draws SentImage, which wants something an <img> can load.
  // Without this the picture reached the model and appeared nowhere: the panel
  // showed a reply to a message whose attachment was invisible.
  const png = { mediaType: 'image/png' as const, data: 'aGVsbG8=' };

  it('becomes something the transcript can draw', () => {
    expect(remoteSentImages([png])).toEqual([
      { url: 'data:image/png;base64,aGVsbG8=', name: 'Image 1', size: '' },
    ]);
  });

  it('numbers them so two of the same picture are still two chips', () => {
    // The chip key used to be cut from the url, so the same screenshot sent
    // twice collapsed into one. Nothing here can dedupe: they really are two.
    const [first, second] = remoteSentImages([png, png]);
    expect(first.name).toBe('Image 1');
    expect(second.name).toBe('Image 2');
  });

  it('says nothing about dimensions rather than guessing', () => {
    // `size` on a local chip is the pixel dimensions, read off a decoded
    // image. Nothing here has decoded anything, and the renderer already omits
    // the line when it is empty.
    expect(remoteSentImages([png])[0].size).toBe('');
  });

  it('has nothing to draw when nothing was attached', () => {
    expect(remoteSentImages([])).toEqual([]);
  });
});
