import { isMcpCommand } from './session/mcpCommand';
import { replyApplies, withReply } from '../../src/replyQuote';
import { IMAGE_MEDIA_TYPES, MAX_ATTACHMENT_BYTES } from '../../src/types';
import type { ImageAttachment, ImageMediaType } from '../../src/types';
import { displayName, pathsAsText } from '../../src/filePaths';
import { activeFileLine, fileReference } from '../../src/activeSelection';
import type { ActiveFile } from '../../src/activeSelection';

/**
 * The API's own per-image ceiling. Above it an image is not refused - it takes
 * the disk route like any other file, and Read opens an image by path just as
 * it opens a PDF. Refusing was the old behaviour and it was wrong: the file
 * was perfectly readable, only not by this one transport.
 */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/**
 * How a dropped or pasted file has to travel.
 *
 * `inline` is base64 in the message itself, which is what makes an image
 * something the model SEES rather than reads - so it is worth the tokens, and
 * only images can use it. `disk` writes a copy in the host and attaches its
 * path, which works for every type and every size.
 */
export type Route = 'inline' | 'disk';

export function routeFor(file: { type: string; size: number }): Route {
  return isSupportedImage(file.type) && file.size <= MAX_IMAGE_BYTES ? 'inline' : 'disk';
}

/** A pasted image, held as bytes because it has no path of its own. */
export type ImageChip = ImageAttachment & {
  kind: 'image';
  id: string;
  name: string;
  /** Bytes of the original file, for the size guard and the tooltip. */
  size: number;
  /**
   * Pixel dimensions, shown on the chip. Two screenshots of the same window
   * carry the same name and the same thumbnail at 18px; the size is what
   * actually tells them apart. Zero when the image would not decode.
   */
  width: number;
  height: number;
};

/**
 * A file that exists on disk. Only the path travels: Claude reads it when it
 * needs to, re-reads it when it changes, and it costs nothing until then.
 */
export type FileChip = {
  kind: 'file';
  id: string;
  /** What the chip says - the file's own name, not the path leading to it. */
  name: string;
  /** What the model is given, relative to the workspace where possible. */
  path: string;
};

/** One thing attached to the draft, whichever kind it is. */
export type Chip = ImageChip | FileChip;

/**
 * An image as it appears in the transcript after sending. A sent message is
 * read far more often than it is composed, so it carries a pill rather than
 * the picture: a full-width screenshot in every bubble buries the conversation
 * around it. The picture is one click away.
 */
export type SentImage = {
  url: string;
  name: string;
  /** Already formatted, empty when the image would not decode. */
  size: string;
};

/**
 * Images that came in from claude.ai, as the transcript draws them.
 *
 * A message sent from the phone reaches the model with its pictures, but no
 * user turn reaches this panel as a transcript message - the host tells it
 * separately (`streamConsumer.ts`) - and that telling used to carry only the
 * text. So the picture was in the conversation
 * the model saw and in no conversation anyone here could see.
 *
 * Two fields cannot be filled and are not guessed at. There is no filename on
 * the far side, so they are numbered, which is also what keeps two sends of
 * the same screenshot from collapsing into one chip. And `size` is the pixel
 * dimensions of a decoded image; nothing here decodes anything, so it stays
 * empty, which the renderer already treats as "do not draw that line".
 */
export function remoteSentImages(images: ImageAttachment[]): SentImage[] {
  return images.map((image, index) => ({
    url: `data:${image.mediaType};base64,${image.data}`,
    name: `Image ${index + 1}`,
    size: '',
  }));
}

export function isSupportedImage(type: string): type is ImageMediaType {
  return (IMAGE_MEDIA_TYPES as readonly string[]).includes(type);
}

/** What to render in an `<img src>`. Derived, never stored twice. */
export function dataUrl(attachment: ImageAttachment): string {
  return `data:${attachment.mediaType};base64,${attachment.data}`;
}

/**
 * Why a file was not attached, in the user's terms. `undefined` means it is
 * fine. Kept separate from the reading so it can be tested without a File.
 */
export function rejectionReason(file: { size: number; name: string }): string | undefined {
  if (file.size > MAX_ATTACHMENT_BYTES) {
    const limit = Math.round(MAX_ATTACHMENT_BYTES / 1024 / 1024);
    return (
      `${file.name || 'That file'} is ${Math.round(file.size / 1024 / 1024)} MB, over the ` +
      `${limit} MB a drop can carry. Drag it from the file explorer instead: that sends the ` +
      `path rather than the bytes, and has no limit.`
    );
  }
  return undefined;
}

/** How the dimensions read on a chip. Empty when the image would not decode. */
export function formatDimensions(width: number, height: number): string {
  return width > 0 && height > 0 ? `${width}×${height}` : '';
}

/** Strip the `data:...;base64,` prefix a FileReader result carries. */
export function stripDataUrl(result: string): string {
  const comma = result.indexOf(',');
  return comma === -1 ? result : result.slice(comma + 1);
}

let nextId = 0;

/**
 * The draft with something put on the end of it.
 *
 * Two things arrive this way and both are text rather than an attachment: a
 * dropped LINK, which has no path to make a chip out of, and a REFERENCE
 * pushed in from an editor menu. One rule for both on purpose - it was
 * `draftWithLinks` while there was one caller, and a second caller appending
 * with its own spacing is exactly how two subtly different rules get written.
 *
 * One space before it and never two, whatever trailing whitespace the draft
 * had, and no leading space at all into an empty one.
 */
export function draftWithAppended(draft: string, addition: string): string {
  const before = draft.replace(/\s*$/, '');
  return before ? `${before} ${addition}` : addition;
}

/**
 * A sent picture as a chip again, for a message taken back out of the queue to
 * be edited. The bubble kept it as a data URL and its dimensions as text, which
 * is everything a chip holds; `size` is worked back from the base64, which is
 * what the guard and the tooltip read it for. Undefined for anything that is
 * not an inline image of a type the composer accepts.
 */
export function chipFromSent(image: SentImage): ImageChip | undefined {
  const type = /^data:([^;,]+);base64,/.exec(image.url)?.[1];
  if (!type || !isSupportedImage(type)) {
    return undefined;
  }
  const data = stripDataUrl(image.url);
  const [width = 0, height = 0] = image.size.split('×').map((side) => Number(side) || 0);
  return {
    kind: 'image',
    id: `a${nextId++}`,
    name: image.name,
    size: Math.floor((data.length * 3) / 4),
    mediaType: type,
    data,
    width,
    height,
  };
}

export function fileChip(path: string): FileChip {
  return { kind: 'file', id: `a${nextId++}`, name: displayName(path), path };
}

/**
 * Add paths to what is already attached, ignoring any that are there twice.
 * The same file again is a slip, not a request for two copies - whether it
 * repeats an earlier drop or itself, which a multi-select in the explorer can
 * do in one go.
 */
export function addFileChips(chips: Chip[], paths: string[]): Chip[] {
  const already = new Set(
    chips.filter((chip): chip is FileChip => chip.kind === 'file').map((chip) => chip.path)
  );
  const fresh: FileChip[] = [];
  for (const path of paths) {
    if (already.has(path)) {
      continue;
    }
    already.add(path);
    fresh.push(fileChip(path));
  }
  return fresh.length === 0 ? chips : [...chips, ...fresh];
}

/**
 * Read one dropped or pasted image. Rejects with a message meant to be shown,
 * so the caller can put it straight on screen.
 */
export async function readImageChip(file: File): Promise<ImageChip> {
  const reason = rejectionReason(file);
  if (reason) {
    throw new Error(reason);
  }
  const result = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error(`Could not read ${file.name || 'that image'}.`));
    reader.readAsDataURL(file);
  });
  return {
    kind: 'image',
    id: `a${nextId++}`,
    // A pasted screenshot has no name of its own; the clipboard calls it "image.png".
    name: file.name || 'Pasted image',
    size: file.size,
    mediaType: file.type as ImageMediaType,
    data: stripDataUrl(result),
    ...(await measure(result)),
  };
}

/**
 * The image's own dimensions. A file that decodes as far as a thumbnail but
 * not as far as a size is still worth attaching, so this never rejects - it
 * reports zeroes and the chip simply says less.
 */
async function measure(url: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
    image.onerror = () => resolve({ width: 0, height: 0 });
    image.src = url;
  });
}

/**
 * Every file in a paste or a drop, whatever its type - a PDF and an HTML page
 * are as attachable as a screenshot, they just travel by a different route.
 *
 * The string entries are skipped rather than read: a paste carries the same
 * screenshot several times over, as a file and as HTML and text describing it,
 * and taking those would attach the same picture twice. Which of the files
 * survive is `pasteTakesFiles`' decision, not this one's.
 */
export function filesFrom(transfer: DataTransfer | null): File[] {
  if (!transfer) {
    return [];
  }
  const files: File[] = [];
  for (const item of Array.from(transfer.items ?? [])) {
    if (item.kind !== 'file') {
      continue;
    }
    const file = item.getAsFile();
    if (file) {
      files.push(file);
    }
  }
  return files;
}

/**
 * Whether a paste may take its files, or has to let the text through.
 *
 * A drop has nothing to protect, so it takes everything. A paste does: copying
 * from a word processor or a browser puts the text on the clipboard AND a
 * file-shaped rich-text representation of the same thing beside it, so taking
 * every file entry would swallow an ordinary paste and attach an `.html` the
 * user never chose. An image is the exception - a screenshot arrives as a file
 * with no text beside it worth having, which is the case this started as.
 */
export function pasteTakesFiles(transfer: DataTransfer | null, files: File[]): File[] {
  if (files.length === 0) {
    return [];
  }
  const images = files.filter((file) => isSupportedImage(file.type));
  if (images.length > 0) {
    return images;
  }
  const hasText = Array.from(transfer?.items ?? []).some(
    (item) => item.kind === 'string' && item.type === 'text/plain'
  );
  return hasText ? [] : files;
}

/**
 * One file as bytes for the host to write to disk. No size guard here - the
 * caller checks with `rejectionReason` first, so the file that is too big is
 * never read into a string at all.
 */
export async function readFileBytes(file: File): Promise<{ name: string; data: string }> {
  const result = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error(`Could not read ${file.name || 'that file'}.`));
    reader.readAsDataURL(file);
  });
  return { name: file.name || 'attachment', data: stripDataUrl(result) };
}

/**
 * Whether the file open in the editor is already attached by hand. Mentioning
 * it twice is noise, and the explicit one is the stronger signal.
 */
export function isAlreadyAttached(chips: Chip[], active: ActiveFile | undefined): boolean {
  return (
    active !== undefined && chips.some((chip) => chip.kind === 'file' && chip.path === active.path)
  );
}

/**
 * Whether Send has anything to send: words, an attachment, the open file the
 * composer offers, or a quote picked with Reply - each of which is a message
 * on its own. One rule for the button and for the send itself, so the two
 * cannot disagree about a message that is only a quote.
 */
export function canSend(draft: string, chipCount: number, offersFile: boolean, quote?: string): boolean {
  return draft.trim() !== '' || chipCount > 0 || offersFile || Boolean(quote);
}

/**
 * What actually gets sent. Attached paths lead, on their own line, so the
 * model has read what it is being asked about before it reads the question.
 * The open editor follows them, labelled, because ambient context deserves
 * less weight than something the user chose to attach.
 *
 * A quote being replied to goes ahead of all of it (`replyQuote.ts`), and
 * `quoted` says whether it went: a slash command leaves it behind for the
 * next message rather than spending it. With nothing typed the quote is the
 * whole message, the way an attachment can be.
 */
export function composeMessage(
  draft: string,
  chips: Chip[],
  active?: ActiveFile,
  quote?: string
): { text: string; images: ImageAttachment[]; previews: SentImage[]; quoted: boolean } {
  const paths = chips.filter((chip): chip is FileChip => chip.kind === 'file').map((c) => c.path);
  const images = chips
    .filter((chip): chip is ImageChip => chip.kind === 'image')
    .map(({ mediaType, data }) => ({ mediaType, data }));
  // Not on a bare `/mcp`: the panel answers that one itself by matching the
  // sent text, so ambient context riding on it sent it to the CLI instead.
  const offersFile = active && !isAlreadyAttached(chips, active) && !isMcpCommand(draft);
  const context = offersFile ? activeFileLine(active) : '';
  const quoted = Boolean(quote) && replyApplies(draft);
  const text = [pathsAsText(paths), context, draft.trim()].filter(Boolean).join('\n');
  return {
    text: quoted ? withReply(quote, text) : text,
    quoted,
    images,
    previews: chips
      .filter((chip): chip is ImageChip => chip.kind === 'image')
      .map((chip) => ({
        url: dataUrl(chip),
        name: chip.name,
        size: formatDimensions(chip.width, chip.height),
      })),
  };
}

export { fileReference };
