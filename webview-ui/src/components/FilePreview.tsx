import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import { previewKindOf } from '../../../src/filePreview';
import { displayName, withoutBidiControls } from '../../../src/filePaths';
import { formatBytes } from '../../../src/byteSize';
import type { FileAction } from '../../../src/types';
import { getVsCodeApi } from '../vscodeApi';
import { previewHidden, previewReadable, useFilePreview } from '../session/filePreviews';
import type { ContentItem } from '../session/types';
import { useOverflows } from '../useOverflows';
import { CopyButton } from './CopyReply';
import { Lightbox } from './Lightbox';
import { Markdown } from './Markdown';
import { useCopied } from './useCopied';

type PreviewNode = Extract<ContentItem, { kind: 'preview' }>;

/**
 * How much of a Markdown file is rendered while the card is cut. A clamped box
 * shows about a screen; rendering a megabyte of generated report into it -
 * every highlighted block, every path checked - froze the panel for nothing.
 */
const MARKDOWN_PREVIEW_LINES = 120;

/** The strip at the foot of a video where its controls are drawn - see the double-click. */
const CONTROLS_BAND_PX = 48;

/**
 * A file the model put in front of the user with `show_file`.
 *
 * The preview is the point and the buttons are what to do next: enlarge it,
 * copy it, keep a copy somewhere, find it on disk, or hand it to VS Code. A
 * picture or a document sits in the card itself; a video plays there.
 *
 * Read from disk when drawn - see `session/filePreviews.ts` - so a file that
 * has since gone says so, and one written over shows what is there now. Only
 * once the card is on screen: the transcript keeps its newest 150 blocks
 * mounted (`session/transcriptWindow.ts`), which is still far more than a
 * screen, so reopening a session of forty screenshots would otherwise read
 * all forty at once.
 */
export function FilePreview({ node }: { node: PreviewNode }) {
  const kind = previewKindOf(node.path);
  const card = useRef<HTMLDivElement>(null);
  const inline = useRef<HTMLVideoElement>(null);
  const seen = useSeen(card);
  const view = useFilePreview(node.id, node.path, seen && previewReadable(node.status));
  /** Where the enlarged video starts, in seconds; undefined while not enlarged. */
  const [enlarged, setEnlarged] = useState<number>();
  const name = displayName(node.path);
  const act = (action: FileAction) => () =>
    getVsCodeApi().postMessage({ type: 'fileAction', action, path: node.path });
  // The card's own player stops where it is and the large one carries on from
  // there: two players on one recording played over each other.
  const enlarge = () => {
    const at = inline.current?.currentTime ?? 0;
    inline.current?.pause();
    setEnlarged(at);
  };

  if (previewHidden(node.status)) {
    return null;
  }

  const url = view && 'url' in view ? view.url : undefined;
  const there = view !== undefined && view.state !== 'missing';
  const size = view && 'size' in view ? view.size : undefined;

  return (
    <div className="file-preview" ref={card}>
      {view === undefined && kind !== 'other' && (
        <div className="file-preview-placeholder">Loading</div>
      )}
      {view?.state === 'image' && (
        // No tooltip: the zoom-in cursor already says it.
        <button type="button" className="file-preview-image" onClick={enlarge}>
          <img src={view.url} alt={name} />
        </button>
      )}
      {view?.state === 'video' && (
        // No full-screen button: VS Code gives a panel's frame no permission
        // to go full screen, so the player's own button is drawn dead. A
        // double-click, and Enlarge beside the name, fill the panel instead.
        <video
          ref={inline}
          className="file-preview-video"
          src={view.url}
          controls
          controlsList="nofullscreen"
          preload="metadata"
          onDoubleClick={(event) => {
            // The player's own controls sit in its bottom band, and their
            // clicks arrive here as the video's: two quick ones on play or on
            // the seek bar are not a request to fill the panel. The band's
            // height is the controls' (about 40px in Chromium), not measured.
            const box = event.currentTarget.getBoundingClientRect();
            if (event.clientY < box.bottom - CONTROLS_BAND_PX) {
              enlarge();
            }
          }}
        />
      )}
      {view?.state === 'markdown' && <MarkdownBody text={view.text} />}
      {view?.state === 'tooLarge' && (
        <div className="file-preview-note">
          {formatBytes(view.size)} is more than the chat previews. Open it in VS Code to see it.
        </div>
      )}
      {view?.state === 'missing' && (
        <div className="file-preview-note">This file is no longer there.</div>
      )}
      {node.caption && <div className="file-preview-caption">{node.caption}</div>}
      <div className="file-preview-bar">
        <span className="file-preview-name" data-tooltip={withoutBidiControls(node.path)}>
          {name}
        </span>
        {size !== undefined && <span className="file-preview-size">{formatBytes(size)}</span>}
        {there && (
          <span className="file-preview-actions">
            {view?.state === 'video' && <Action onClick={enlarge}>Enlarge</Action>}
            {view?.state === 'image' && <CopyImageButton blob={view.blob} url={view.url} />}
            {view?.state === 'markdown' && (
              <CopyButton what="document" className="file-preview-action" markdown={() => view.text} />
            )}
            <Action tip="Save a copy" onClick={act('saveAs')}>
              Save as…
            </Action>
            <Action tip="Show the file in its folder" onClick={act('reveal')}>
              Show in folder
            </Action>
            <Action
              tip={kind === 'markdown' ? 'Open the preview in VS Code' : 'Open in VS Code'}
              onClick={act('open')}
            >
              Open
            </Action>
          </span>
        )}
      </div>
      <Lightbox
        src={enlarged !== undefined ? url : undefined}
        alt={name}
        video={view?.state === 'video'}
        startAt={enlarged}
        onClose={() => setEnlarged(undefined)}
      />
    </div>
  );
}

/**
 * Markdown, cut to about a screen until asked for the rest. A report can run
 * to hundreds of lines, and the card is a preview of it - the whole thing is
 * one click away, and the rendered file one more in VS Code.
 *
 * Faded at the cut only when there IS a cut: the fade over the last quarter
 * of a short note hid its last lines with nothing to bring them back. And
 * measured again whenever the box changes size, since a note that fits a wide
 * panel can overflow a narrow one.
 */
const MarkdownBody = memo(function MarkdownBody({ text }: { text: string }) {
  const body = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  // Once per text, not per render: the card re-renders with every frame that
  // reaches the main transcript, and a megabyte split into lines each time
  // is twenty thousand strings for nothing.
  const head = useMemo(() => leadingLines(text, MARKDOWN_PREVIEW_LINES), [text]);
  const cut = !open && head !== undefined;
  const shown = cut ? head : text;
  const overflows = useOverflows(body, shown, !open);
  const more = cut || overflows;
  return (
    <>
      <div
        ref={body}
        className={`file-preview-markdown${open ? '' : ' is-clamped'}${!open && more ? ' is-faded' : ''}`}
      >
        <Markdown text={shown} />
      </div>
      {(more || open) && (
        <button type="button" className="file-preview-more" onClick={() => setOpen(!open)}>
          {open ? 'Show less' : 'Show all'}
        </button>
      )}
    </>
  );
});

/** The first `count` lines, or undefined when the text has no more than that. */
export function leadingLines(text: string, count: number): string | undefined {
  let at = -1;
  for (let line = 0; line < count; line += 1) {
    at = text.indexOf('\n', at + 1);
    if (at === -1) {
      return undefined;
    }
  }
  return at === text.length - 1 ? undefined : text.slice(0, at);
}

/** One of the card's buttons: the quiet chip, with an optional tooltip. */
function Action({ tip, onClick, children }: { tip?: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className="file-preview-action" data-tooltip={tip} onClick={onClick}>
      {children}
    </button>
  );
}

/**
 * Copy the picture itself, so it pastes into a chat or a document as an image.
 *
 * Through `navigator.clipboard`, as `CopyReply` does it: VS Code's own
 * clipboard holds text only. The clipboard takes PNG and nothing else, so a
 * PNG goes as it is and every other format is drawn onto a canvas first. The
 * converted one is handed over as a promise, which lets `write` be called
 * inside the click itself - a write made after awaiting the conversion can
 * find the click's permission spent.
 */
function CopyImageButton({ blob, url }: { blob: Blob; url: string }) {
  const [copied, flashCopied] = useCopied();
  const [refused, flashRefused] = useCopied();
  return (
    <button
      type="button"
      className="file-preview-action"
      data-tooltip="Copy the picture"
      onClick={() => {
        navigator.clipboard
          .write([new ClipboardItem({ 'image/png': blob.type === 'image/png' ? blob : asPng(url) })])
          .then(flashCopied, flashRefused);
      }}
    >
      {copied ? 'Copied' : refused ? 'Not copied' : 'Copy'}
    </button>
  );
}

async function asPng(url: string): Promise<Blob> {
  const image = new Image();
  image.src = url;
  await image.decode();
  const canvas = document.createElement('canvas');
  // An SVG with no width or height of its own decodes at 0x0.
  canvas.width = image.naturalWidth || 1024;
  canvas.height = image.naturalHeight || 1024;
  canvas.getContext('2d')?.drawImage(image, 0, 0, canvas.width, canvas.height);
  const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!png) {
    throw new Error('The picture could not be drawn.');
  }
  return png;
}

/** Whether the element has been on screen yet. Stays true once it has. */
function useSeen(element: RefObject<HTMLElement>): boolean {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const target = element.current;
    if (seen || !target) {
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setSeen(true);
      }
    });
    observer.observe(target);
    return () => observer.disconnect();
  }, [element, seen]);
  return seen;
}
