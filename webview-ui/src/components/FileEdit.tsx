import { Fragment, createContext, useContext, useEffect, useState } from 'react';
import { displayPath, shortPath, withoutBidiControls } from '../../../src/filePaths';
import { rememberedName } from '../../../src/memoryFiles';
import { canDiscard, shouldLocate } from '../../../src/editReverse';
import type { DiffLine } from '../diff';
import type { EditItem } from '../session/reducer';
import { isRowOpen, rememberRow } from './openRows';

/**
 * What the transcript needs to draw a file change: where the workspace is, so
 * a path reads the way every other path in the conversation does, and how to
 * hand the change to the editor's own diff view.
 *
 * **The answers the host sends back are NOT here**, and that split is the
 * point. Everything in this object is stable for the life of the panel, so a
 * context update never fires - which matters because a context update walks
 * straight through `React.memo`, and the reader of `rewindTo` is every user
 * bubble in the session. When the two lived together, one `editRange` reply
 * re-rendered the whole transcript, so a turn touching a dozen files did a
 * dozen full re-renders in a row.
 *
 * It did NOT move the measured cost of a turn editing files - the entry in
 * docs/TODO.md has the numbers and what is actually left. What it fixed is
 * real and is not that.
 */
export type EditActions = {
  root: string;
  /** Where auto-memory lives, so a write into it reads as remembering. */
  memoryDir?: string;
  open: (item: EditItem) => void;
  /** Undo this one edit, leaving the rest of the turn alone. */
  discard: (item: EditItem) => void;
  /** Ask which lines this edit touched. The CLI does not say; the host looks. */
  locate: (item: EditItem) => void;
  /** Undo everything a turn changed, named by its position and its text. */
  rewindTo: (turn: number, text: string) => void;
};

/** What the host has answered so far. Changes often; read only by an edit row. */
export type EditFacts = {
  /** Which edits the host has put back, by the id of the call that made them. */
  discarded: ReadonlySet<string>;
  /** Which lines each edit touched, once the host has looked them up. */
  ranges: ReadonlyMap<string, { from: number; to: number }>;
};

export const EditContext = createContext<EditActions>({
  root: '',
  open: () => {},
  discard: () => {},
  locate: () => {},
  rewindTo: () => {},
});

export const EditFactsContext = createContext<EditFacts>({
  discarded: new Set<string>(),
  ranges: new Map<string, { from: number; to: number }>(),
});

/**
 * A file's path as a row shows it: relative to the workspace and cut to its
 * file and three folders, in an `.is-path` span that clips what still does not
 * fit from the LEFT, so the file name is the last thing to go. The whole path
 * is the hover. One component, span and hover included, because three rows
 * draw a path - a changed file, the file still being written and a Read - and
 * a hover copied into each caller is a hover one of them forgets to clean.
 *
 * Every segment is its own isolate inside an ltr one. A bare <bdi> takes its
 * direction from the first strong character, so a Hebrew or Arabic folder
 * would turn the whole path around; and a `/` between two rtl folders
 * resolves rtl, so even inside an ltr isolate two of them would swap places.
 */
export function ShortPath({ path, className }: { path: string; className: string }) {
  const { root } = useContext(EditContext);
  const segments = shortPath(displayPath(path, root)).split('/');
  return (
    <span className={`${className} is-path`} data-tooltip={withoutBidiControls(path)}>
      <bdi dir="ltr">
        {segments.map((segment, index) => (
          <Fragment key={index}>
            {index > 0 && '/'}
            <bdi>{segment}</bdi>
          </Fragment>
        ))}
      </bdi>
    </span>
  );
}

/** One line of a diff. Shared with the file still being written (`StreamingTool`). */
export function DiffRow({ line }: { line: DiffLine }) {
  if (line.kind === 'gap') {
    return (
      <div className="diff-gap">
        {line.count > 0 ? `${line.count} unchanged` : ''}
      </div>
    );
  }
  const sign = line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' ';
  return (
    <div className={`diff-line ${line.kind}`}>
      <span className="diff-sign" aria-hidden="true">
        {sign}
      </span>
      {/* An empty line still needs height, and a lone space is the cheapest
          way to give it one without a rule that only applies to empties. */}
      <span className="diff-text">{line.text || ' '}</span>
    </div>
  );
}

/**
 * One changed file, as a row that opens to its diff.
 *
 * The question at a glance is what changed, not whether to keep it - agentic
 * work edits directly, and review has moved to the diff and the commit. So the
 * row is a summary, never a gate.
 */
export function FileEditRow({ item }: { item: EditItem }) {
  const { memoryDir, open, discard, locate } = useContext(EditContext);
  const { discarded, ranges } = useContext(EditFactsContext);
  // A memory the model saved is the one write in a session that is not a
  // change to the project. Left as a plain path it read as an unexplained
  // write to somewhere outside the workspace.
  const remembered = rememberedName(item.path, memoryDir);
  // Asked for when the row is drawn rather than when the edit happened: it
  // costs the host a file read, and a turn can change files nobody looks at.
  //
  // Keyed on the ANSWER, not on `item`. The row is created while the edit is
  // still running and settled by a mutation in place, so its object identity
  // never changes - it only looked like a signal because the fold used to
  // re-allocate every item on every arriving frame, and this effect was
  // quietly riding on that. `createSessionFold` stopped, and without `wanted`
  // here the effect would run once at mount, find the edit still running, and
  // never ask again: no line numbers on any edit made in a live session.
  const wanted = shouldLocate(item);
  useEffect(() => {
    if (wanted) {
      locate(item);
    }
  }, [wanted, item, locate]);
  // A Write over an existing file knows where it landed from its own result,
  // and is never asked about: `shouldLocate` skips a row drawn whole.
  const range = ranges.get(item.id) ?? item.patch;
  /**
   * Put back, so the row is struck out and offers nothing more to do with it:
   * there is no edit left to undo, and the diff Open would show is one the
   * file no longer contains. The fold still opens onto what it had been.
   */
  const undone = discarded.has(item.id);
  // Never made, so the diff below is what it would have been. A red dot was the
  // only sign of it, over lines drawn exactly as an applied change draws them.
  const failed = item.status === 'error';
  // Remembered outside the row (`openRows`): a work window forming around it
  // mounts it again, and a diff being read closed under the reader.
  const [expanded, setExpanded] = useState(() => isRowOpen(item));

  return (
    <details
      className={undone ? 'fold edit is-discarded' : failed ? 'fold edit is-failed' : 'fold edit'}
      open={expanded}
      onToggle={(event) => {
        const now = event.currentTarget.open;
        rememberRow(item, now);
        setExpanded(now);
      }}
    >
      <summary>
        <span className="caret" aria-hidden="true" />
        <span className={`dot ${item.status}`} />
        {remembered ? (
          <span className="edit-path is-memory" data-tooltip={withoutBidiControls(item.path)}>
            Remembered: {withoutBidiControls(remembered)}
          </span>
        ) : (
          <ShortPath className="edit-path" path={item.path} />
        )}
        {range && (
          <span className="edit-lines" data-tooltip="Lines changed">
            {range.from === range.to ? "L" + range.from : "L" + range.from + "-" + range.to}
          </span>
        )}
        <span className="edit-counts">
          <span className="edit-add">+{item.added}</span>
          {(!item.whole || item.patch) && <span className="edit-del">-{item.removed}</span>}
        </span>
        {failed && <span className="edit-failed">not applied</span>}
        {/* Inside a summary, so both of these stop the click short of the
            fold - otherwise the row would open every time a button was used.
            Kept together in one group beside the counts: given an auto margin
            each, the free space split between them and the two buttons sat
            apart at whatever width the row happened to be. */}
        {!undone && (
          <span className="edit-actions">
            {/* Not `!item.whole`: an edit that is still running, that errored,
                or that the user DENIED changed nothing, so there is nothing to
                put back - and discarding one would write the model's
                `old_string` into the file for the first time, under a modal
                promising the opposite. */}
            {canDiscard(item) && (
              <button
                type="button"
                className="edit-open"
                data-tooltip="Restore the file to how it was before this edit"
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  discard(item);
                }}
              >
                Discard
              </button>
            )}
            <button
              type="button"
              className="edit-open"
              data-tooltip="Open in VS Code"
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                open(item);
              }}
            >
              Open
            </button>
          </span>
        )}
      </summary>
      <div className="fold-body diff">
        {failed && item.error && <div className="diff-note is-failed">{item.error}</div>}
        {item.whole && !item.patch && (
          <div className="diff-note">Written whole - the previous version is not in the transcript.</div>
        )}
        {item.lines.map((line, index) => (
          <DiffRow key={index} line={line} />
        ))}
      </div>
    </details>
  );
}
