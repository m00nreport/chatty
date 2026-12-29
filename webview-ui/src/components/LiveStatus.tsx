import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { LiveActivity } from '../session/types';
import { clockKeys, liveTime, sinceFirst } from '../session/liveClock';
import { useNow } from '../session/clock';
import { useStreamHasText, useStreamText } from '../useStreamBuffer';
import { FadeText } from './FadeSpan';
import type { StreamBuffer } from '../session/streamBuffer';
import type { DraftStore } from '../session/toolDraft';
import { liveHeading, liveMood } from '../session/reducer';
import type { Asking } from '../session/reducer';
import { Mascot } from './Mascot';
import { MOTION_OVER_MS, reducedMotion } from '../reducedMotion';
import { LIVE_VIEWS } from '../../../src/types';
import type { LiveView } from '../../../src/types';
import { plural } from '../plural';
import { useSteady } from '../useSteady';
import { thoughtChunks } from '../session/thoughtChunks';

/**
 * How long the strip's heading and its line stay up before the next one may
 * replace them: long enough to read and for the 180ms entrance to finish. A
 * run of calls a few milliseconds apart otherwise reset both to transparent
 * on every call. See `session/steady.ts`.
 */
const HOLD_MS = 400;

type Props = {
  activity: LiveActivity;
  /** The card the turn is held by, if there is one. */
  asking: Asking | undefined;
  /** Stop was pressed and has not taken effect yet. */
  stopping: boolean;
  /** The pause in `activity` is over: the CLI has a request going again. */
  pauseOver: boolean;
  /** Bring that card into view. */
  onShowAsk: () => void;
  /** Running estimate of thinking tokens spent this turn. */
  thinkingTokens: number;
  /**
   * The two live buffers, not their text. Subscribed to HERE rather than read
   * in `App.tsx` and passed down - see `session/streamBuffer.ts` for why.
   */
  liveThinking: StreamBuffer;
  liveReply: StreamBuffer;
  /** The tool call being written, whose heading outranks the buffers. */
  toolDraft: DraftStore;
  /** False keeps the block mounted but collapsed, so it can animate away. */
  visible: boolean;
  /** Which of the three positions, remembered between sessions by the host. */
  view: LiveView;
  onChangeView: (view: LiveView) => void;
};

/**
 * How much of the commentary is on screen.
 *
 * Three positions rather than two, because the strip answers two different
 * questions and they want different amounts of room. "Is it still working" is
 * one line; "what is it actually doing" is a window; "what exactly did it just
 * say" is the whole thing. A two-way toggle makes one of those the loser.
 */
const VIEWS = LIVE_VIEWS;

type View = LiveView;

const NEXT_VIEW: Record<View, string> = {
  lines: 'Show all of it',
  all: 'Collapse to one line',
  one: 'Show the last few lines',
};

/**
 * The tail of what is streaming, for the one-line position, and where in the
 * text it starts - which is what lets its newest words fade the way the body's
 * do (`FadeText`).
 *
 * By index rather than `split`, which allocated an array of every line of a
 * growing thought on every revealed chunk and threw all but the last away.
 */
function lastLine(text: string): { text: string; start: number } {
  const trimmed = text.trimEnd();
  const lineStart = trimmed.lastIndexOf('\n') + 1;
  const line = trimmed.slice(lineStart);
  const words = line.trimStart();
  return { text: words, start: lineStart + line.length - words.length };
}

/**
 * The running commentary shown while a turn is in flight. It exists to answer
 * one question the user should never have to guess at: is it still working, or
 * has it hung?
 */
export function LiveStatus({
  activity,
  asking,
  stopping,
  pauseOver,
  onShowAsk,
  thinkingTokens,
  liveThinking: thinkingBuffer,
  liveReply: replyBuffer,
  toolDraft,
  visible,
  view,
  onChangeView,
}: Props) {
  const liveThinking = useStreamText(thinkingBuffer);
  // The heading only, a string: this re-renders when the file being written
  // changes, not on every line of it.
  const drafting = useSyncExternalStore(toolDraft.subscribe, () => toolDraft.read()?.heading ?? '');
  // The reply's BOOLEAN, not its text: this strip draws the thought and never
  // the answer, and the only question it asks of the reply is whether one has
  // started. Subscribing to the text re-rendered the whole strip on every
  // revealed character of the answer, and re-scanned the answer to do it.
  const replySaid = useStreamHasText(replyBuffer);
  const thinkingSaid = /\S/.test(liveThinking);
  const { toolCount, lines, lineIds } = activity;
  const thinkingRef = useRef<HTMLDivElement>(null);
  /**
   * Whether the reader is at the newest words of the full view, which scrolls.
   * Scrolled up to read the start of a thought, they are left there rather
   * than pulled back down by the next revealed piece.
   */
  const following = useRef(true);

  /**
   * What is happening. Which word wins is `liveMood`'s, so that the order is a
   * tested pure function rather than a ternary in a component no suite can
   * run; the heading and the mascot's face both come from it.
   *
   * NOT from the thinking token count. That is a running total for the turn,
   * so once a single thought had been had it stayed above zero and the strip
   * said "Thinking" for the rest of the turn, through every tool call.
   */
  const moment = { thinking: thinkingSaid, reply: replySaid, drafting, asking, stopping, pauseOver };
  const mood = liveMood(activity, moment);
  const heading = liveHeading(activity, moment);

  // Written during render, which a second render of the same moment leaves as
  // it was. See `session/liveClock.ts`.
  const seen = useRef(new Map<string, number>());
  const keys = visible ? clockKeys(mood, activity) : [];
  const now = useNow(keys.length > 0) ?? 0;
  // Asked with no keys as well: that is what forgets the ones that were up.
  const first = sinceFirst(seen.current, keys, now);
  const time = keys.length > 0 ? liveTime(mood, activity, now - first) : undefined;
  /**
   * Whether the BODY shows the thought rather than the activity lines. It
   * follows the mood rather than the buffer: a thought can still be in the
   * buffer while a call or a card is what is happening, and showing it put a
   * stale paragraph where the tool's own lines belong.
   */
  const streaming = mood === 'thinking' && thinkingSaid;

  // Keep the newest words in view as they stream, and from the bottom again
  // when the view changes or a new thought starts. Before the paint: the full
  // view runs from the top, so a box mounting with a long thought in it would
  // otherwise show its start for a frame and then jump.
  useLayoutEffect(() => {
    following.current = true;
  }, [view, streaming]);
  useLayoutEffect(() => {
    const node = thinkingRef.current;
    if (node && following.current) {
      node.scrollTop = node.scrollHeight;
    }
  }, [liveThinking, view, streaming]);

  /**
   * The view the reader has just left, while the body moves between the two.
   * Only after their own click: the body also changes by itself, between a
   * thought and a tool's lines, and that swap has to stand still - the height
   * is fixed for it.
   *
   * Closing keeps the old body on screen until it has folded away. Without
   * that all three steps were one frame each, 73px of them, beside a strip
   * that itself arrives and leaves smoothly.
   */
  const [from, setFrom] = useState<View | undefined>(undefined);
  useEffect(() => {
    if (from === undefined) {
      return undefined;
    }
    const timer = setTimeout(() => setFrom(undefined), MOTION_OVER_MS);
    return () => clearTimeout(timer);
  }, [from]);
  const closing = view === 'one' && from !== undefined;
  /** Which body is on screen: the view's, or the one still folding away. */
  const body = closing ? from : view;
  const moving = closing ? ' is-closing' : from === 'one' ? ' is-opening' : from === 'lines' ? ' is-growing' : '';
  const turnView = () => {
    if (!reducedMotion()) {
      setFrom(view);
    }
    onChangeView(VIEWS[(VIEWS.indexOf(view) + 1) % VIEWS.length]);
  };

  // The thought in blocks that lay out on their own (`thoughtChunks`). The
  // four-line view draws the last two: anything older is above the top of a
  // box anchored to its bottom, and two blocks are thousands of characters.
  const chunks = body !== 'one' && streaming ? thoughtChunks(liveThinking) : [];
  const firstChunk = body === 'lines' ? Math.max(0, chunks.length - 2) : 0;

  // The one-line position still has to say what is happening, so it borrows
  // the newest line of whatever the body would have shown.
  // Only the one-line position draws it, so the other two should not pay for
  // scanning the buffer to build it.
  const thought = view === 'one' && streaming ? lastLine(liveThinking) : undefined;
  // Not while a card is up, which says itself what it is about, nor over a
  // reply being written: the newest line is what came before it.
  const past = Boolean(asking) || (mood === 'writing' && !drafting);
  const peek = view !== 'one' || past ? '' : thought ? thought.text : (lines[lines.length - 1] ?? '');
  // What the head row shows, each held for `HOLD_MS`. The face goes with its
  // heading, so the two cannot disagree for the length of a hold.
  const head = useSteady(heading, { heading, mood }, HOLD_MS);
  const line = useSteady(thought ? `thought-${thought.start}` : `line-${peek}`, { thought, peek }, HOLD_MS);

  return (
    // The position is an `is-` class: `live-lines` and `live-peek` are already
    // the body and the tail, and a view class sharing either name matches the
    // root as well as the part it was meant to describe.
    <div className={`live is-${body}${moving}${visible ? ' is-visible' : ''}${mood === 'asking' ? ' is-asking' : ''}`}>
      <button
        className="live-head"
        onClick={mood === 'asking' ? onShowAsk : turnView}
        data-tooltip={mood === 'asking' ? 'Show what is waiting for you' : NEXT_VIEW[view]}
      >
        <Mascot face={head.mood} />
        {/* Keyed by its words, so a new heading is a new element and plays
            `.live-label`'s entrance rather than swapping in one frame - at
            most once per hold. */}
        <span className="live-label" key={head.heading}>
          {head.heading}
        </span>
        {/* Only beside the moment it was counted for: a heading still held on
            screen would otherwise wear the next one's time. */}
        {time && head.heading === heading && <span className="live-count live-time">{time}</span>}
        {thinkingTokens > 0 && (
          <span className="live-count">{thinkingTokens} tokens</span>
        )}
        {toolCount > 0 && (
          <span className="live-count">
            {plural(toolCount, 'tool call')}
          </span>
        )}
        {view === 'one' && line.peek && (
          // A thought's line fades a piece at a time, as the body does, and is
          // keyed by where it starts so the next line is a new element. Any
          // other line - what a tool is doing - arrives whole, keyed by its
          // words, with `.is-arriving`'s entrance.
          <span
            className={line.thought ? 'live-peek' : 'live-peek is-arriving'}
            key={line.thought ? `thought-${line.thought.start}` : `line-${line.peek}`}
          >
            {line.thought ? (
              <FadeText text={line.thought.text} start={line.thought.start} reveals={thinkingBuffer.fading()} />
            ) : (
              line.peek
            )}
          </span>
        )}
        <span className="caret expand-caret" aria-hidden="true" />
      </button>

      {body !== 'one' && streaming && (
        <div
          className="live-thinking"
          ref={thinkingRef}
          onScroll={(event) => {
            const box = event.currentTarget;
            following.current = box.scrollHeight - box.scrollTop - box.clientHeight < 8;
          }}
        >
          {/* One wrapper holding the blocks: `.live-thinking` is a flex column
              anchored to its bottom in the four-line view, and this is the
              single item it anchors. The full view runs from the top and is
              scrolled to the newest words by the effect above. */}
          <div className="ink">
            {/* The thought fades in the way the reply does - `session/fade.ts`. */}
            {chunks.slice(firstChunk).map((start, index) => (
              <div key={start}>
                <FadeText
                  text={liveThinking.slice(start, chunks[firstChunk + index + 1] ?? liveThinking.length)}
                  start={start}
                  reveals={thinkingBuffer.fading()}
                />
              </div>
            ))}
          </div>
        </div>
      )}

      {body !== 'one' && !streaming && lines.length > 0 && (
        <div className="live-lines">
          {lines.map((line, index) => (
            // By the item the line stands for: see `recentLines`.
            <div className="live-line" key={lineIds[index]}>
              {line}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
