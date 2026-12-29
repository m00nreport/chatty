import { Fragment } from 'react';
import { UnfinishedBlock } from './DiagramBlock';
import { Markdown } from './Markdown';
import { useStreamText } from '../useStreamBuffer';
import type { StreamBuffer } from '../session/streamBuffer';
import { blockStarts } from '../session/streamBlocks';
import { fadeIn } from '../session/fade';

/**
 * The reply as it is being written.
 *
 * A component of its own, and that is the entire point: it subscribes to the
 * buffer, so a revealed character re-renders THIS and not `App`. What that
 * cost when the text was App's own state is in `session/streamBuffer.ts`.
 *
 * Rendered as Markdown while streaming too (not plain text swapped for
 * Markdown at the end), so the finished block never visibly redraws - see
 * `session/typewriter.ts` for the pacing, and `Markdown.tsx`'s module-level
 * `components` for why this does not remount `<CodeBlock>` on every tick.
 *
 * One `Markdown` per block, inside one `.md`: a finished block keeps its
 * parse and only the last is parsed again (`session/streamBlocks.ts`). The
 * newline between them is the one a single parse puts between top-level
 * elements, so the markup is the same as the finished reply's. Each block
 * carries the pieces of it still fading in (`session/fade.ts`).
 */
export function StreamingReply({ buffer }: { buffer: StreamBuffer }) {
  // Already held back where its Markdown is half written: the buffer is paced
  // up to `revealLimit`.
  const text = useStreamText(buffer);
  if (!text) {
    return null;
  }
  const starts = blockStarts(text);
  const reveals = buffer.fading();
  const now = performance.now();
  return (
    <div className="turn-text turn-streaming">
      <div className="md">
        {starts.map((start, index) => {
          const end = starts[index + 1] ?? text.length;
          return (
            <Fragment key={start}>
              {index > 0 && '\n'}
              <UnfinishedBlock.Provider value={index === starts.length - 1}>
                <Markdown bare text={text.slice(start, end)} fade={fadeIn(reveals, start, end, now)} />
              </UnfinishedBlock.Provider>
            </Fragment>
          );
        })}
      </div>
    </div>
  );
}
