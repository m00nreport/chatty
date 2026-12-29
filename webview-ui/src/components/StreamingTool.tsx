import { useLayoutEffect, useReducer, useRef, useSyncExternalStore } from 'react';
import type { AnimationEvent } from 'react';
import { DiffRow, ShortPath } from './FileEdit';
import { ToolLineParts } from './ToolRow';
import { plural } from '../plural';
import { leavingHeight } from '../session/toolDraft';
import type { DraftStore, ToolDraft } from '../session/toolDraft';

/**
 * How long a let-go draft may stay on screen if its leaving animation never
 * reports an end - reduced motion takes the animation away, and then nothing
 * would. Longer than `--motion`, so the animation is what normally ends it.
 */
export const LEAVE_FALLBACK_MS = 400;

/**
 * The height of the transcript above a draft drawn at its foot: how far down
 * it the draft starts. Read from the draft's own place, and not as the
 * transcript's height less the draft's - the transcript is stretched to fill
 * the panel while the conversation is short (`flex: 1`), so that height did
 * not move as a row landed above, and the draft folded whole under a row as
 * tall as itself, the line on screen twice for twelve frames (measured
 * 2026-11-30). `offsetTop`, not a bounding box: the draft's entrance moves it
 * with a transform, which is not where it is laid out.
 */
function heightAbove(element: HTMLElement): number | undefined {
  const transcript = element.parentElement;
  if (!transcript) {
    return undefined;
  }
  return element.offsetParent === transcript ? element.offsetTop : element.offsetTop - transcript.offsetTop;
}

/**
 * The tool call the model is still writing, at the foot of the transcript.
 *
 * `StreamingReply`'s twin, and a component of its own for the same reason: it
 * subscribes to the store itself, so a growing file re-renders this and not
 * the transcript above it. The finished frame replaces it with the real row.
 *
 * A file change looks like the edit row it is about to become, with the newest
 * lines under it as they arrive. The count beside it is lines WRITTEN, not the
 * diff's +/- - for an Edit those differ, and a `+` that shrank when the call
 * finished would read as something having been taken back.
 *
 * **It leaves the way it arrived, not in one frame.** Reported 2026-10-03, and
 * measured in the preview: the draft of a Write stood 99px tall and was gone in
 * a single frame, with the finished row - 19px - fading in where it had been.
 * The transcript jumped by the difference. So the last draft is kept for one
 * `--motion` after the store lets it go, folding up and fading under the row
 * that replaced it, and a new draft arriving meanwhile takes over at once.
 *
 * **And it folds only what the transcript did not gain.** The row lands above
 * the draft, not in its place, so folding all of it kept both on screen: at
 * the bottom of a long conversation every Bash call pushed the text up by a
 * row and slid it back down (2026-11-11, `scripts/probe-bash-jump.mjs`). A
 * row as tall as its draft now replaces it with nothing moving at all - see
 * `leavingHeight`.
 *
 * **A call that will fold into a closed run draws nothing.** Its line would
 * stand for the moment it is written and then vanish into "N tool calls",
 * which at the bottom of a long conversation is the text going up a line and
 * back down for every call of the run - the owner's choice on 2026-11-11,
 * over keeping the space. The live strip still names the call being written.
 * `inRun` is the transcript's half of that; the draft's own half is `row`.
 *
 * **Nor does a file change that will land in a work window.** With compact
 * work on, its draft stood at the foot, under the window, for as long as the
 * call was written, and went as the row landed inside the window above it
 * (reported 2026-11-30). The live strip names the file being written - so
 * with the strip switched off the draft stays, or a long write would show
 * nothing at all until it landed. `inWindow` is the transcript's half of
 * that.
 */
export function StreamingTool({ store, inRun, inWindow }: { store: DraftStore; inRun: boolean; inWindow: boolean }) {
  const draft = useSyncExternalStore(store.subscribe, store.read, store.read);
  /** The last draft seen, kept while it leaves. */
  const kept = useRef<ToolDraft | undefined>(undefined);
  const [, rerender] = useReducer((count: number) => count + 1, 0);
  const box = useRef<HTMLDivElement>(null);
  if (draft) {
    kept.current = draft;
  }
  const shown = draft ?? kept.current;
  const leaving = !draft && shown !== undefined;
  const hidden = (inRun && shown?.kind === 'tool' && shown.row) || (inWindow && shown?.kind === 'edit');
  /** A draft being written and drawn: the only time there is a height to keep. */
  const drafting = draft !== undefined && !hidden;
  /**
   * The height of the transcript above the draft while it is written: what
   * the commit that lets it go is measured against. `before` is where it
   * stood at the commit before the latest, which is the one to compare with:
   * the row lands in a commit that still draws the draft, and the commit that
   * lets it go comes straight after, from `App`'s layout effect.
   */
  const above = useRef<{ before?: number; now?: number }>({});

  const gone = () => {
    if (kept.current && !store.read()) {
      kept.current = undefined;
      rerender();
    }
  };

  useLayoutEffect(() => {
    const transcript = box.current?.parentElement;
    if (!drafting || !transcript) {
      return;
    }
    // Something above that changed size outside a render - an image, a fold
    // the reader opened - is the new place to measure from. Disconnected by
    // the very commit that lets the draft go, before the observer could report
    // the row that landed.
    const observer = new ResizeObserver(() => {
      const at = box.current ? heightAbove(box.current) : undefined;
      above.current = { before: at, now: at };
    });
    observer.observe(transcript);
    return () => observer.disconnect();
  }, [drafting]);

  // Every commit that draws the draft, because a row landing above arrives in
  // one: the transcript re-renders this with it. Watching the transcript's
  // size alone missed it while the conversation was short and the transcript
  // stretched to the panel. No dependencies on purpose.
  useLayoutEffect(() => {
    if (drafting && box.current) {
      const at = heightAbove(box.current);
      above.current = { before: above.current.now ?? at, now: at };
    }
  });

  // The height it leaves FROM, read before the first leaving frame is painted:
  // the animation folds `max-height` from here, and `auto` cannot be animated.
  // Nothing at all when it was never drawn, or when the row that replaced it
  // is as tall - gone before it is ever painted. And the fallback that lets it
  // go if no animation end ever comes.
  useLayoutEffect(() => {
    if (!leaving) {
      return;
    }
    const element = box.current;
    const now = element ? heightAbove(element) : undefined;
    const was = above.current.before;
    above.current = {};
    const rest =
      element && now !== undefined
        ? leavingHeight(element.offsetHeight, now - (was ?? now))
        : 0;
    if (!element || rest === 0) {
      gone();
      return;
    }
    element.style.setProperty('--leave-from', `${rest}px`);
    const timer = setTimeout(gone, LEAVE_FALLBACK_MS);
    return () => clearTimeout(timer);
    // `gone` reads refs and the store only; listing it would restart the timer
    // on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leaving]);

  if (!shown || hidden) {
    return null;
  }
  const state = leaving ? ' is-drafting is-leaving' : ' is-drafting';
  const onAnimationEnd = (event: AnimationEvent) => {
    // By name: the diff box inside plays an entrance of its own, which bubbles.
    if (event.animationName === 'draft-leave') {
      gone();
    }
  };

  // Nothing to open on either kind yet, but the caret's width keeps the dot
  // in the column every finished row's dot sits in.
  if (shown.kind === 'tool') {
    return (
      <div ref={box} className={`tool${state}`} onAnimationEnd={onAnimationEnd}>
        <div className="tool-line">
          <span className="caret is-blank" aria-hidden="true" />
          <ToolLineParts status="running" name={shown.name} summary={shown.summary} />
        </div>
      </div>
    );
  }
  return (
    <div ref={box} className={`edit${state}`} onAnimationEnd={onAnimationEnd}>
      <div className="draft-line">
        <span className="caret is-blank" aria-hidden="true" />
        <span className="dot running" />
        {shown.path ? (
          <ShortPath className="edit-path" path={shown.path} />
        ) : (
          <span className="edit-path">{shown.name}</span>
        )}
        {shown.lines > 0 && <span className="edit-lines">{plural(shown.lines, 'line')}</span>}
      </div>
      {shown.tail.length > 0 && (
        <div className="fold-body diff">
          {shown.tail.map((line, index) => (
            // A window sliding down the file, so position is the identity.
            <DiffRow key={index} line={{ kind: 'add', text: line }} />
          ))}
        </div>
      )}
    </div>
  );
}
