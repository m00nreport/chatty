/**
 * Everything that puts a chip on the composer: the drop target, the paste
 * handler, the two ticked messages from the host, and the editor selection
 * that offers itself.
 *
 * Its own file because these are four different ARRIVALS of the same thing and
 * the rules for telling them apart are the subtle part - a drag out of the VS
 * Code tree carries a path under three names AND the file itself, so reading
 * all of them is how you attach one file twice. The pure helpers they lean on
 * (`addFileChips`, `routeFor`, `rejectionReason`) are in
 * `webview-ui/src/attachments.ts`; what is here is the state and the wiring.
 *
 * `composeMessage` is not: turning chips into a message belongs with sending,
 * which is the component's.
 */

import { useEffect, useState } from 'react';
import type { ClipboardEvent, Dispatch, DragEvent, RefObject, SetStateAction } from 'react';
import type { ActiveFile } from '../../../../src/types';
import { carriesFiles, droppedPaths, droppedUrls, resourcePaths } from '../../../../src/filePaths';
import { fileReference } from '../../../../src/activeSelection';
import {
  addFileChips,
  filesFrom,
  isAlreadyAttached,
  pasteTakesFiles,
  readFileBytes,
  readImageChip,
  rejectionReason,
  routeFor,
} from '../../attachments';
import type { Chip } from '../../attachments';

type Options = {
  /** Session root, so a dropped path reads relative to it. */
  workspaceRoot: string;
  /** Paths to attach; the tick changes even when the same file arrives twice. */
  attach: { paths: string[]; tick: number };
  /** A drop the host could not write. Ticked for the same reason as `attach`. */
  attachFailure: { message: string; tick: number };
  /** Hand bytes to the host to write, for a file that has no path of its own. */
  onSaveAttachment: (name: string, data: string) => void;
  /** What the user is looking at, offered without being asked for. */
  activeFile?: ActiveFile;
  /**
   * Put dropped links into the draft.
   *
   * A callback rather than the draft's setter, and that is the fix rather than
   * a preference: this is the one arrival here that writes TEXT instead of a
   * chip, so it is the one the microphone can argue with. Handing it back to
   * the composer puts it through the same door a keystroke goes through, which
   * ends the run of dictated words rather than leaving the next transcript to
   * overwrite the link.
   */
  addLinks: (links: string) => void;
  textareaRef: RefObject<HTMLTextAreaElement>;
};

export type Attachments = {
  chips: Chip[];
  setChips: Dispatch<SetStateAction<Chip[]>>;
  attachError: string | undefined;
  setAttachError: Dispatch<SetStateAction<string | undefined>>;
  /** A drag is over the composer, so it can say it will take the drop. */
  dragging: boolean;
  setDragging: Dispatch<SetStateAction<boolean>>;
  /** An attached image being looked at full size. 16px tells them apart, not what they are. */
  viewing: Chip | undefined;
  setViewing: Dispatch<SetStateAction<Chip | undefined>>;
  /** The editor selection worth offering, or undefined once it is attached or waved away. */
  offered: ActiveFile | undefined;
  /** Wave the offer away, by the reference itself rather than by a flag. */
  dismiss: (reference: string) => void;
  remove: (id: string) => void;
  /** Take every chip off at once. */
  clear: () => void;
  handlePaste: (event: ClipboardEvent<HTMLTextAreaElement>) => void;
  handleDrop: (event: DragEvent<HTMLDivElement>) => void;
  /** Whether a drag is offering anything this panel could attach. */
  takesDrop: (transfer: DataTransfer) => boolean;
};

export function useAttachments({
  workspaceRoot,
  attach,
  attachFailure,
  onSaveAttachment,
  activeFile,
  addLinks,
  textareaRef,
}: Options): Attachments {
  const [chips, setChips] = useState<Chip[]>([]);
  const [attachError, setAttachError] = useState<string | undefined>();
  /** A drag is over the composer, so it can say it will take the drop. */
  const [dragging, setDragging] = useState(false);
  /**
   * An editor reference the user waved away. Held as the reference itself, so
   * moving to another file or another selection offers it again - dismissing
   * is about this view, not about the feature.
   */
  const [dismissed, setDismissed] = useState<string | undefined>();
  /** An attached image being looked at full size. 16px tells them apart, not what they are. */
  const [viewing, setViewing] = useState<Chip | undefined>();

  // Files dropped on the Sessions list arrive here as paths.
  useEffect(() => {
    if (attach.tick === 0) {
      return;
    }
    setChips((previous) => addFileChips(previous, attach.paths));
    textareaRef.current?.focus();
  }, [attach]);

  /**
   * Attach files that arrived as bytes, each by whichever route suits it.
   *
   * An image small enough goes inline, because that is what makes it something
   * the model SEES. Everything else - a PDF, an HTML page, a log, an image too
   * big to inline - is handed to the host, written to disk, and comes back as
   * a path in `attach`. Nothing is refused for its type: Read opens all of it.
   */
  const attachFiles = async (files: File[]) => {
    setAttachError(undefined);
    for (const file of files) {
      const reason = rejectionReason(file);
      if (reason) {
        setAttachError(reason);
        continue;
      }
      try {
        if (routeFor(file) === 'inline') {
          const chip = await readImageChip(file);
          setChips((previous) => [...previous, chip]);
        } else {
          const bytes = await readFileBytes(file);
          onSaveAttachment(bytes.name, bytes.data);
        }
      } catch (error) {
        setAttachError(error instanceof Error ? error.message : String(error));
      }
    }
    textareaRef.current?.focus();
  };

  const handlePaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = pasteTakesFiles(event.clipboardData, filesFrom(event.clipboardData));
    if (files.length === 0) {
      // Let a normal text paste through untouched.
      return;
    }
    event.preventDefault();
    void attachFiles(files);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    setDragging(false);
    // Three things can be dropped and they are not interchangeable, so each is
    // taken by the best representation available rather than by all of them at
    // once: a drag from a file explorer carries BOTH `file://` URIs and the
    // files themselves, and attaching both would attach everything twice.
    //
    // A path can arrive under three different names, and which one depends on
    // where the drag came from rather than on what was dragged. VS Code's
    // source names all three: `text/uri-list` is the standard one, `resourceurls` is a JSON
    // array and is what the VS Code explorer tree uses, and the `vnd.code` one
    // is its internal uri-list. `addFileChips` dedupes, so reading all three
    // and concatenating cannot attach anything twice.
    const uriList = event.dataTransfer.getData('text/uri-list');
    const paths = [
      ...droppedPaths(uriList, workspaceRoot),
      ...resourcePaths(event.dataTransfer.getData('resourceurls'), workspaceRoot),
      ...droppedPaths(event.dataTransfer.getData('application/vnd.code.uri-list'), workspaceRoot),
    ];
    const files = filesFrom(event.dataTransfer);
    const urls = droppedUrls(uriList);

    if (paths.length === 0 && files.length === 0 && urls.length === 0) {
      // Text dragged out of the editor is an ordinary drop and has to go
      // through untouched. Only a drag that CARRIED files has failed at
      // anything - and that is exactly the one the composer lit up for, so
      // staying silent there is what reads as a broken panel.
      if (carriesFiles(event.dataTransfer.types)) {
        setAttachError('Nothing in that drop could be attached.');
      }
      return;
    }
    event.preventDefault();

    // A path costs nothing and can be re-read, so it always wins.
    if (paths.length > 0) {
      setChips((previous) => addFileChips(previous, paths));
      textareaRef.current?.focus();
      return;
    }
    if (files.length > 0) {
      void attachFiles(files);
      return;
    }
    // A link is not a file and has no path to attach. It goes into the draft
    // as text, where WebFetch can reach it.
    addLinks(urls.join(' '));
    textareaRef.current?.focus();
  };

  // A write the host could not do lands in the same place a webview-side
  // rejection does: to the user it is one event, "that did not attach".
  useEffect(() => {
    if (attachFailure.tick === 0) {
      return;
    }
    setAttachError(attachFailure.message);
  }, [attachFailure]);

  const offered =
    activeFile && !isAlreadyAttached(chips, activeFile) && fileReference(activeFile) !== dismissed
      ? activeFile
      : undefined;

  /**
   * Take a chip off, and put the cursor back where it was.
   *
   * The focus call is not symmetry with the arrivals above, it is the whole
   * point: the x lives INSIDE the chip it removes, so the click focuses that
   * button and the re-render then unmounts it, which drops focus to `<body>`.
   * Nothing looks wrong and the next keystroke goes nowhere. Same for the two
   * below - clearing removes the Clear button, and waving the editor
   * selection away removes its x.
   */
  const remove = (id: string) => {
    setChips((previous) => previous.filter((chip) => chip.id !== id));
    textareaRef.current?.focus();
  };

  const clear = () => {
    setChips([]);
    textareaRef.current?.focus();
  };

  const dismiss = (reference: string) => {
    setDismissed(reference);
    textareaRef.current?.focus();
  };

  // What lights the composer up: the four names in `DROP_TYPES` - and
  // `resourceurls` in particular is why
  // a drag out of the VS Code tree used to pass over the panel unnoticed.
  const takesDrop = (transfer: DataTransfer) => carriesFiles(transfer.types);

  return {
    chips,
    setChips,
    attachError,
    setAttachError,
    dragging,
    setDragging,
    viewing,
    setViewing,
    offered,
    dismiss,
    remove,
    clear,
    handlePaste,
    handleDrop,
    takesDrop,
  };
}
