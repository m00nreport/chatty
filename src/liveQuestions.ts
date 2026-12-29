/**
 * Which of the live tick's two questions are worth asking: only the ones
 * whose answer can have moved.
 *
 * The tick asked both on a clock - the context every 2s of a turn, the usage
 * every 4s - and the panel's own count was that the context figure moved on 3
 * readings of 16. Neither was seen to move without a frame. So a turn
 * waiting two minutes on one Bash command asked sixty times for a number that
 * could not have changed.
 *
 * What an unneeded reading costs, measured 2026-11-21. The context summary
 * on a 401K-token session: 21-42ms while nothing has changed, 309ms for the
 * first, and an MCP status request sent beside it
 * waited out the same time. The usage request
 * (`scripts/probe-usage-holds-input.mjs`): 2-8ms, and
 * 30-420ms for the first one to three of a turn and for a session's first - and for exactly that long the CLI reads nothing else it is sent, a
 * permission answer and a Stop included.
 *
 * Two readings after a frame rather than one: an assistant frame is a
 * finished block, and the call it belongs to settles a moment later, so the
 * reading right behind the frame can still be the figure from before it.
 */
const READINGS_AFTER_A_FRAME = 2;

export class LiveQuestions {
  private context = READINGS_AFTER_A_FRAME;
  private usage = READINGS_AFTER_A_FRAME;
  /** Ticks since the last reset, for usage's slower beat. */
  private tick = 0;

  /** Usage is asked on every `usageEvery`-th tick at most. */
  constructor(private readonly usageEvery: number) {}

  /**
   * A frame arrived, so both figures may have moved. Not a `stream_event`:
   * those are a reply being written, several a second, and nothing settles
   * until the block they belong to lands as a frame of its own.
   */
  note(frame: { type?: unknown }): void {
    if (frame.type === 'stream_event') {
      return;
    }
    // The readings only, NOT the beat: a busy turn has a frame between most
    // ticks, and restarting the beat on each one asked for usage on every
    // tick instead of every other (found in review, 2026-11-21).
    this.context = READINGS_AFTER_A_FRAME;
    this.usage = READINGS_AFTER_A_FRAME;
  }

  /**
   * Ask both again, from the first tick of the beat: a turn began, or the tab
   * came back from being hidden. The beat restarts here and nowhere else, so
   * it is never inherited from whatever the last turn left.
   */
  reset(): void {
    this.context = READINGS_AFTER_A_FRAME;
    this.usage = READINGS_AFTER_A_FRAME;
    this.tick = 0;
  }

  /** What this tick asks. Usage keeps its own slower beat on top. */
  next(): { context: boolean; usage: boolean } {
    const tick = this.tick;
    this.tick += 1;
    const context = this.context > 0;
    const usage = this.usage > 0 && tick % this.usageEvery === 0;
    if (context) {
      this.context -= 1;
    }
    if (usage) {
      this.usage -= 1;
    }
    return { context, usage };
  }
}
