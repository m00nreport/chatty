/**
 * What a file previewed in the chat IS, decided from its name alone.
 *
 * Shared by both halves, so nothing here may import `vscode` or a node
 * builtin: the host decides how much to read and what to tell the model, and
 * the panel decides which card to draw before a single byte has arrived.
 *
 * By extension, not by sniffing the bytes. The model names the file, the file
 * was usually written a moment ago by a tool that chose the extension, and the
 * one thing a wrong guess costs is a preview that does not decode - which the
 * card survives by showing its buttons anyway.
 */
import { formatBytes } from './byteSize';
import { baseName } from './filePaths';

export type PreviewKind = 'image' | 'video' | 'markdown' | 'other';

/**
 * What an extension is to the chat. A picture is sent as bytes and carries the
 * type its `Blob` needs, so a kind and its MIME type cannot be looked up apart
 * and disagree. A video goes by URL and needs none.
 */
export type FileType =
  | { kind: 'image'; mime: string }
  | { kind: 'video' }
  | { kind: 'markdown' }
  | { kind: 'other' };

const image = (mime: string): FileType => ({ kind: 'image', mime });
const video: FileType = { kind: 'video' };
const markdown: FileType = { kind: 'markdown' };
const other: FileType = { kind: 'other' };

/**
 * A Map rather than an object literal: the extension is the model's text, and
 * `'constructor' in {}` is true - so `build.constructor` was an "image" whose
 * MIME type was the Object constructor.
 *
 * webm because Playwright records in it, mp4 because VS Code's own media
 * preview registers `*.{mp4,webm}` and draws them in a webview like this one.
 */
const TYPES: ReadonlyMap<string, FileType> = new Map([
  ['png', image('image/png')],
  ['jpg', image('image/jpeg')],
  ['jpeg', image('image/jpeg')],
  ['gif', image('image/gif')],
  ['webp', image('image/webp')],
  ['svg', image('image/svg+xml')],
  ['bmp', image('image/bmp')],
  ['ico', image('image/x-icon')],
  ['avif', image('image/avif')],
  ['webm', video],
  ['mp4', video],
  ['md', markdown],
  ['markdown', markdown],
]);

/**
 * How much of each kind the host will put in front of the panel.
 *
 * A picture and a document travel whole - see `filePreviewRead.ts` for why -
 * so for them these are memory. A video is streamed from a staged file, and
 * its cap is what that costs where the stage is a copy rather than a link:
 * across drives, every clip shown is written out again into the extension's
 * storage. A file over its cap still gets a card, with the buttons that open
 * it in VS Code.
 */
export const PREVIEW_LIMITS: Readonly<Record<Exclude<PreviewKind, 'other'>, number>> = {
  image: 20 * 1024 * 1024,
  video: 50 * 1024 * 1024,
  markdown: 1024 * 1024,
};

/**
 * What the file is, read off its extension: lower case, after the last dot of
 * the name. A leading dot is a hidden file's name rather than an extension, so
 * `.png` is not an image.
 */
export function fileTypeOf(path: string): FileType {
  const name = baseName(path);
  const dot = name.lastIndexOf('.');
  return (dot > 0 && TYPES.get(name.slice(dot + 1).toLowerCase())) || other;
}

export function previewKindOf(path: string): PreviewKind {
  return fileTypeOf(path).kind;
}

/**
 * What the host found for the panel. A picture comes as bytes, a video as a
 * URL the panel may load, Markdown as text; everything else needs only to be
 * known to exist.
 *
 * `missing` covers a folder and another machine's path as well as a file that
 * is gone: to the reader of the card all three are "there is nothing here to
 * show", and saying which would be describing our plumbing.
 */
export type FilePreviewResult =
  | { state: 'image'; mime: string; bytes: ArrayBuffer; size: number }
  /** A `vscode-resource` URL into the extension's previews folder - see `filePreviewRead.ts`. */
  | { state: 'video'; url: string; size: number }
  | { state: 'markdown'; text: string; size: number }
  | { state: 'other'; size: number }
  | { state: 'tooLarge'; size: number }
  | { state: 'missing' };

/** What the tool saw at the path, for its answer to the model. */
export type Looked =
  | { state: 'file'; size: number }
  | { state: 'folder' }
  | { state: 'missing' }
  | { state: 'elsewhere' };

/**
 * The tool's answer. Read by the model every time, so it says what actually
 * happened: a path that showed nothing has to read as a failure, or the model
 * tells the user to look at a card that is not there.
 */
export function shownAnswer(path: string, looked: Looked): string {
  if (looked.state === 'missing') {
    return `No file at ${path} - nothing was shown. Check the path and call again.`;
  }
  if (looked.state === 'folder') {
    return `${path} is a folder, not a file - nothing was shown.`;
  }
  if (looked.state === 'elsewhere') {
    return `${path} is on another machine - nothing was shown.`;
  }
  const name = baseName(path);
  const kind = previewKindOf(path);
  if (kind === 'other') {
    return (
      `Shown to the user as a card without a preview: ${name} is not a type the chat previews. ` +
      'They can open it in VS Code or reveal it in its folder from the card.'
    );
  }
  const limit = PREVIEW_LIMITS[kind];
  if (looked.size > limit) {
    return (
      `Shown to the user as a card without a preview: ${name} is ${formatBytes(looked.size)}, ` +
      `over the ${formatBytes(limit)} a ${kind} preview loads. They can open it in VS Code from the card.`
    );
  }
  return `Shown to the user: ${name} (${kind}, ${formatBytes(looked.size)}).`;
}
