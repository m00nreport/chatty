import { useState } from 'react';
import type { SentImage } from '../session/types';
import { Lightbox } from './Lightbox';

/**
 * Images that went with a sent message, as pills.
 *
 * A message is read far more often than it is written, and a full-width
 * screenshot in every bubble buries the conversation around it - scrolling
 * back through a session becomes scrolling past pictures. The pill says which
 * image it was; clicking it shows the picture.
 */
export function SentImages({ images }: { images: SentImage[] }) {
  const [open, setOpen] = useState<SentImage | undefined>();

  return (
    <>
      <div className="sent-images">
        {images.map((image, index) => (
          <button
            className="chip chip-image sent-image"
            // By position, because the url is not unique: the same picture
            // attached twice to one message is two chips, and keying on a
            // slice of its data url collapsed them into one. Position is safe
            // here in the way it usually is not - this array belongs to a
            // message that has already been sent, so it never reorders, never
            // grows and never has anything removed from it.
            key={index}
            data-tooltip={`${image.name}. Click to view.`}
            onClick={() => setOpen(image)}
          >
            <img className="chip-thumb" src={image.url} alt="" />
            <span className="chip-name">{image.name}</span>
            {image.size && <span className="chip-meta">{image.size}</span>}
          </button>
        ))}
      </div>

      <Lightbox src={open?.url} alt={open?.name ?? ''} onClose={() => setOpen(undefined)} />
    </>
  );
}
