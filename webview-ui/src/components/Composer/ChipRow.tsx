/**
 * The row of pills above the textarea: what is attached, plus the editor
 * selection that offers itself.
 *
 * Its own file because it is the one part of the composer with a shape of its
 * own - two kinds of chip drawn as one pill, and a third that nobody attached
 * - and the reasoning for that is worth reading without a settings menu and a
 * drop handler either side of it.
 */

import { displayName, withoutBidiControls } from '../../../../src/filePaths';
import { dataUrl, formatDimensions } from '../../attachments';
import type { Chip } from '../../attachments';
import type { ActiveFile } from '../../../../src/types';
import { fileReference } from '../../../../src/activeSelection';
import { ReplyIcon } from '../icons';

type Props = {
  chips: Chip[];
  /** The part of a reply being answered, if one was picked - see `replyQuote.ts`. */
  quote?: string;
  onDropQuote: () => void;
  /** The editor selection worth showing, if there is one. */
  offered: ActiveFile | undefined;
  /** Wave the offer away, named by its reference so another selection returns. */
  onDismiss: (reference: string) => void;
  onRemove: (id: string) => void;
  onView: (chip: Chip) => void;
  onClear: () => void;
};

export function ChipRow({
  chips,
  quote,
  onDropQuote,
  offered,
  onDismiss,
  onRemove,
  onView,
  onClear,
}: Props) {
  if (chips.length === 0 && !offered && !quote) {
    return null;
  }
  return (
    <div className="chips">
      <div className="chips-body">
        {quote && (
          // First and a row of its own: it says what the message answers,
          // which is read before what is attached to it. One line here, the
          // whole of it on hover - the reply it came from is on screen above.
          <div className="chip chip-quote" data-tooltip={quote}>
            <ReplyIcon />
            <span className="chip-name">{quote.replace(/\s+/g, ' ')}</span>
            <button className="chip-remove" aria-label="Remove the quote" onClick={onDropQuote}>
              ×
            </button>
          </div>
        )}
        {offered && (
          // Set apart from the rest: nobody attached this one, so it should
          // not read as though somebody did.
          <div
            className="chip chip-active"
            data-tooltip={`Claude can see your selection: ${withoutBidiControls(fileReference(offered))}`}
          >
            <span className="chip-name">{displayName(offered.path)}</span>
            {offered.startLine !== undefined && (
              <span className="chip-meta">
                {offered.endLine && offered.endLine !== offered.startLine
                  ? `${offered.startLine}-${offered.endLine}`
                  : offered.startLine}
              </span>
            )}
            <button
              className="chip-remove"
              aria-label="Stop showing the current file"
              onClick={() => onDismiss(fileReference(offered))}
            >
              ×
            </button>
          </div>
        )}
        {chips.map((chip) => (
          // Both kinds are the same pill. An image carries a thumbnail in
          // front of its name, which is enough to tell two screenshots
          // apart without a row of tiles beside a row of labels.
          <div
            className={`chip chip-${chip.kind}`}
            key={chip.id}
            data-tooltip={chip.kind === 'file' ? withoutBidiControls(chip.path) : chip.name}
          >
            {chip.kind === 'image' ? (
              // A thumbnail at 16px is enough to tell two screenshots apart
              // and not enough to read one, so it opens - and so does the
              // name beside it. The whole pill was the target under a sent
              // message (SentImages.tsx) and only the 16px square here,
              // which is the same control behaving two ways. What has to
              // stay outside is the x, and only the x: "look at this" and
              // "get rid of it" cannot share a surface.
              <button
                className="chip-open"
                data-tooltip={`View ${chip.name}`}
                onClick={() => onView(chip)}
              >
                <img className="chip-thumb" src={dataUrl(chip)} alt="" />
                <span className="chip-name">{chip.name}</span>
                <span className="chip-meta">
                  {formatDimensions(chip.width, chip.height)}
                </span>
              </button>
            ) : (
              <span className="chip-name">{chip.name}</span>
            )}
            <button
              className="chip-remove"
              aria-label={`Remove ${chip.name}`}
              onClick={() => onRemove(chip.id)}
            >
              ×
            </button>
          </div>
        ))}
        {chips.length > 1 && (
          // Only once there is a list: with one chip its own x is nearer.
          <button className="chips-clear" onClick={onClear}>
            Clear
          </button>
        )}
      </div>
    </div>
  );
}
