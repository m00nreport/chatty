/**
 * The streamed text, held OUTSIDE React.
 *
 * It used to be a `useState` in `App.tsx`, which meant every reveal - eight to
 * sixty a second - re-ran the render function of the whole panel: every
 * transcript row, every tool row, every agent block, every diff line. Only
 * `Markdown` is memoized, and the live strip's own Markdown can never hit that
 * memo because its string is different on every tick. Measured with
 * `scripts/probe-scroll-fps.mjs` over 200 scrolled frames: 760ms of
 * main-thread time idle against 2103ms with a reply streaming, and the
 * renderer's own share grew by only 45% of that - so the extra was React, not
 * pixels.
 *
 * So the text lives in a plain object with subscribers, and the components
 * that draw it subscribe through `useSyncExternalStore`. A reveal then
 * re-renders those leaves and nothing else. The pacing is `releaseCount` and
 * `nextTickDelay` (`test/typewriter.test.ts`), held back by the `limit` a
 * reply passes in - `revealLimit`, with `safeCut` choosing where each reveal
 * stops (`test/streamBuffer.test.ts`, `test/revealLimit.test.ts`).
 *
 * This comment is the one copy. The hook, `StreamingReply` and `LiveStatus`
 * point here rather than repeating it.
 */

import { nextTickDelay, releaseCount } from './typewriter';
import { lastBlockStart } from './streamBlocks';
import { FADE_MS, type Handoff, type Reveal } from './fade';

export type StreamBuffer = {
  /** Text produced by the model, to append and reveal at the paced rate. */
  push(delta: string): void;
  /** Drop everything, shown and pending, and stop the timer. */
  reset(): void;
  /** What should be on screen now. Stable between reveals, which is what `useSyncExternalStore` requires. */
  read(): string;
  /**
   * Whether anything non-blank has been revealed.
   *
   * Its own reader because the live strip asks only this of the REPLY - it
   * draws the thought, never the answer - and subscribing to the text for it
   * would re-render the strip on every revealed character and re-scan the
   * whole answer each time. Kept as a flag rather than tested on read, so it
   * costs nothing to ask.
   */
  hasText(): boolean;
  /**
   * The recent reveals, ascending: where each began and when. What the fade
   * on new text is drawn from - see `session/fade.ts`. Only the last couple of
   * fades' worth is kept, so this stays a handful of entries.
   */
  fading(): readonly Reveal[];
  /**
   * What is on screen and how recently it came, for the finished reply that
   * is about to replace it; undefined when nothing was shown. Read it BEFORE
   * `reset`, which forgets it.
   */
  handOff(): Handoff | undefined;
  /**
   * Show everything pushed, held or not, at once: the turn has ended, and no
   * finished block is coming to replace the live text. Without it a reply
   * stopped mid-word kept its half word, open span or table row hidden for
   * good (`revealLimit` holds those until more text completes them).
   */
  flush(): void;
  subscribe(listener: () => void): () => void;
  /** For an unmounting owner: stops the pending reveal. */
  dispose(): void;
};

/**
 * Where to stop a reveal that was going to end at `end`: the furthest place
 * at or before it where the text holds nothing back, or further on if there
 * is none past what is already shown. `ceiling` is one such place, so it
 * always ends. Reaching twice as far each time keeps a long span to a few
 * looks.
 *
 * Without it the pacer stopped wherever its share of the text ended, and a
 * bold the limit had let through as a whole was drawn three characters at a
 * time - "Here is **th" - on its way to the end of it.
 */
function safeCut(all: string, from: number, end: number, ceiling: number, limit: (text: string) => number): number {
  let reach = end;
  while (reach < ceiling) {
    const safe = limit(all.slice(0, reach));
    if (safe > from) {
      return safe;
    }
    reach = Math.min(ceiling, reach + Math.max(3, reach - from));
  }
  return ceiling;
}

/**
 * `now` is `performance.now`, the clock `FadeSpan` reads; a test passes its own.
 *
 * `limit` says how much of everything pushed so far may be shown - the reply's
 * is `revealLimit`, which holds back Markdown that is half written. The pacer
 * reveals up to it and waits there for the next push, so what is held comes
 * out the moment it is complete, at the same pace as the rest. Without one,
 * everything pushed is revealed.
 */
export function createStreamBuffer(
  now: () => number = () => performance.now(),
  limit?: (text: string) => number
): StreamBuffer {
  let shown = '';
  let reveals: Reveal[] = [];
  let pending = '';
  let said = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();

  const stop = () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  };

  const announce = () => {
    // Iterated directly: a Set tolerates the current entry being deleted, and
    // an unsubscribe is the only mutation a listener can cause here. A copy
    // would allocate on every reveal, inside the module whose whole job is to
    // stop doing work on every reveal.
    for (const listener of listeners) {
      listener();
    }
  };

  const tick = () => {
    timer = undefined;
    const all = shown + pending;
    const ceiling = limit ? limit(all) : all.length;
    if (ceiling <= shown.length) {
      // Nothing pushed, or all of it held: the next push schedules a tick.
      return;
    }
    let end = shown.length + releaseCount(ceiling - shown.length);
    if (limit) {
      end = safeCut(all, shown.length, end, ceiling, limit);
    }
    const next = all.slice(shown.length, end);
    const at = now();
    // Twice the fade: a finished paragraph keeps its last words' fade for
    // FADE_MS after its NEWEST piece, so the oldest piece in that window can
    // be up to two fades old by the time it is drawn.
    const keepFrom = reveals.findIndex((reveal) => at - reveal.since < 2 * FADE_MS);
    reveals = keepFrom === -1 ? [] : reveals.slice(keepFrom);
    reveals.push({ from: shown.length, since: at });
    shown = all.slice(0, end);
    pending = all.slice(end);
    if (!said && /\S/.test(next)) {
      said = true;
    }
    if (end < ceiling) {
      // Paced by what it costs to render what is already there, not by a fixed
      // rate: see nextTickDelay. Only the last block is parsed again on a
      // reveal (`streamBlocks.ts`), so that is what is measured.
      timer = schedule(tick, nextTickDelay(shown.length - lastBlockStart(shown)));
    }
    announce();
  };

  // Named so the two call sites read the same and the pacing stays one idea.
  const schedule = (run: () => void, ms: number) => setTimeout(run, ms);

  return {
    push(delta) {
      pending += delta;
      if (timer === undefined) {
        timer = schedule(tick, nextTickDelay(shown.length - lastBlockStart(shown)));
      }
    },
    reset() {
      stop();
      const had = shown !== '' || pending !== '';
      shown = '';
      pending = '';
      reveals = [];
      said = false;
      // Silent when there was nothing to clear, so the frequent no-op reset on
      // every reply delta does not wake a single subscriber.
      if (had) {
        announce();
      }
    },
    read() {
      return shown;
    },
    hasText() {
      return said;
    },
    fading() {
      return reveals;
    },
    handOff() {
      return shown === '' ? undefined : { shown, reveals, at: now() };
    },
    flush() {
      stop();
      if (pending === '') {
        return;
      }
      reveals.push({ from: shown.length, since: now() });
      shown += pending;
      pending = '';
      if (!said && /\S/.test(shown)) {
        said = true;
      }
      announce();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispose: stop,
  };
}
