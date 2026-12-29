import { createContext, useContext, type ReactNode } from 'react';

/**
 * Stopping a running task - a subagent, or a background command - needs a
 * route back to the host, from anywhere in the tree.
 *
 * A module of its own, with nothing above it, because the two rows that offer
 * it import each other's neighbours: the agent box renders the transcript, and
 * the transcript renders tool rows.
 */
export const StopTaskContext = createContext<((taskId: string) => void) | undefined>(undefined);

/**
 * The Stop on a running row's summary line. Nothing where no route back is
 * provided - a lane drawing the transcript without a live session.
 */
export function StopButton({ taskId, tooltip }: { taskId: string; tooltip: string }) {
  const stopTask = useContext(StopTaskContext);
  return stopTask ? (
    <RowButton tooltip={tooltip} onPress={() => stopTask(taskId)}>
      Stop
    </RowButton>
  ) : null;
}

/** Moving work the turn is waiting on to the background, by its call's id. */
export const MoveToBackgroundContext = createContext<((toolUseId: string) => void) | undefined>(undefined);

/**
 * The other thing to do with a running row: let it go on by itself, so Claude
 * stops waiting for it. The terminal's Ctrl+B, for one row.
 *
 * One button for a folded run with several, not one each like Stop: Claude
 * waits for all of them, so moving one alone would free nothing.
 *
 * Shown only while its row is pointed at or reached by the keyboard, unlike
 * Stop: it came three seconds into every command and went with it, so buttons
 * flickered through the transcript (asked for 2026-12-28).
 */
export function BackgroundButton({ toolUseIds, what }: { toolUseIds: readonly string[]; what: string }) {
  const move = useContext(MoveToBackgroundContext);
  return move && toolUseIds.length > 0 ? (
    <RowButton
      tooltip={`Keep ${what} running in the background, so Claude can go on`}
      onPress={() => toolUseIds.forEach(move)}
      onHover
    >
      Move to background
    </RowButton>
  ) : null;
}

function RowButton({
  tooltip,
  onPress,
  onHover = false,
  children,
}: {
  tooltip: string;
  onPress: () => void;
  onHover?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={onHover ? 'agent-stop is-on-hover' : 'agent-stop'}
      data-tooltip={tooltip}
      onClick={(event) => {
        // The summary would otherwise fold the row instead.
        event.preventDefault();
        event.stopPropagation();
        onPress();
      }}
    >
      {children}
    </button>
  );
}
