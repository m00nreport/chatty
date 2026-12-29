import { useEffect, useRef } from 'react';
import { KEY } from '../keys';

type Props = {
  /** The image or video to show, or nothing. */
  src: string | undefined;
  alt: string;
  onClose: () => void;
  /** A video rather than a picture: drawn with its controls, and playing. */
  video?: boolean;
  /** Where in the video to start, in seconds - where the card's player was. */
  startAt?: number;
  /** A drawing with no ground of its own, in the theme's ink: it gets the panel's under it. */
  page?: boolean;
};

/**
 * One image, filling the panel.
 *
 * Shared by the composer's attachments and the images in a sent message: both
 * show a 16px thumbnail, and 16px is enough to tell two screenshots apart but
 * not enough to read one. Clicking either opens the same viewer.
 *
 * A file card's video opens here too. Its player in the card is as wide as the
 * transcript, and the panel's own frame may not go full screen, so this is the
 * larger view there is.
 */
export function Lightbox({ src, alt, onClose, video = false, startAt = 0, page = false }: Props) {
  // Read through a ref: every caller passes an inline arrow, and as a
  // dependency of the effect below it took the listener off and put it back
  // on each of their renders - a keystroke in the composer, a frame in the
  // transcript - for as long as an image was open.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  // Esc closes it, which is what every viewer in the editor does.
  useEffect(() => {
    if (!src) {
      return;
    }
    const close = (event: KeyboardEvent) => {
      if (event.key === KEY.escape) {
        event.stopPropagation();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [src]);

  if (!src) {
    return null;
  }

  return (
    // Fixed, so it covers the panel from wherever the thumbnail was clicked.
    <div className="lightbox" onClick={onClose} role="presentation">
      {video ? (
        // A click on the player is a click on its controls, not a request to
        // close: only the backdrop around it closes.
        <video
          src={src}
          controls
          controlsList="nofullscreen"
          autoPlay
          onLoadedMetadata={(event) => {
            event.currentTarget.currentTime = startAt;
          }}
          onClick={(event) => event.stopPropagation()}
        />
      ) : (
        <img src={src} alt={alt} className={page ? 'lightbox-page' : undefined} />
      )}
    </div>
  );
}
