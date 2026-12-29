/**
 * The fold that turns the raw SDK stream into what the panel draws.
 *
 * What is left in THIS file is the barrel and one pure reference fold. The
 * loop and the publication moved to `sessionFold.ts` (`foldOne` and
 * `publish`), each frame kind's own reading lives in `fold/`, and the readings
 * that do not need the loop at all - a tool's name, a workflow snapshot, the
 * live strip, the trim - live beside it here.
 *
 * The re-exports below are the whole of what the rest of the panel imports as
 * `session/reducer`, which is why the split cost no caller an edit.
 */

import { createFoldState } from './fold/state';
import { foldOne, publish } from './sessionFold';
import type { ContentItem, RawMessage, SessionView } from '../types';

export { createSessionFold } from './sessionFold';
export type { SessionFold } from './sessionFold';
export { friendlyToolName, fileChangeFrom } from './toolDisplay';
export type { FileChange } from './toolDisplay';
// Only the per-row predicates go out. `runningWorkflowAgents` beside them, and
// `runningAgents` in `activity.ts`, each answer HALF of "how many subagents are
// working" - which is exactly the half-answer two labels printed at each other
// until 2026-09-01. `liveSubagents` is the whole one, so it is the only one the
// panel can import.
export { workflowAgentPhase } from './workflowProgress';
export type { WorkflowAgentPhase } from './workflowProgress';
export { continuesRun, continuesWork, groupForDisplay, takenIntoWindow, workRows, workWindows } from './grouping';
export type { EditItem, RenderNode, TextItem, ToolItem, WorkItem, WorkNode, WorkRow } from './grouping';
export { WEB_KEY, trimForMemory } from './transcriptMemory';
export { readStreamSignal } from './streamSignal';
export type { StreamSignal } from './streamSignal';
export { countDescendants, describeActivity, liveHeading, liveMood, liveSubagents } from './activity';
export type { Asking, LiveNow, LiveSubagents } from './activity';

/**
 * Fold the raw SDK stream into what the UI draws: a main-thread transcript and a
 * tree of subagents. Subagent content is deliberately kept out of `main` - that
 * separation is the whole point of the panel.
 *
 * A pure function of the whole array, and the reference the incremental fold in
 * `sessionFold.ts` is held against at every prefix by
 * `test/sessionFold.test.ts`. The panel itself uses `createSessionFold`; this
 * is for a caller with one array and no history, and for that test.
 */
export function buildSessionView(messages: RawMessage[]): SessionView {
  const state = createFoldState();
  for (const message of messages) {
    foldOne(state, message);
  }
  return publish(state, undefined);
}

/**
 * Whether the tab is still on its opening screen - the title and the list of
 * sessions to resume.
 *
 * A recalled memory is the one line that can sit in the transcript before the
 * user has said anything: the auto-memory the session started with is appended
 * the moment the session opens. It is context, not conversation, so it must
 * not count as a started session - on 2026-08-27 it did, and the whole
 * Recent Sessions list disappeared from every new tab the day the fold began
 * drawing.
 *
 * A warning from the CLI about the session's set-up is the same case one
 * kind over: it can arrive as the session starts, before anybody has typed.
 * The opening screen draws it above its title instead, see `openingWarnings`.
 */
export function isSessionEmpty(view: SessionView): boolean {
  return (
    view.agents.length === 0 &&
    view.main.every((item) => item.kind === 'memoryRecall' || item.kind === 'warning')
  );
}

type WarningItem = Extract<ContentItem, { kind: 'warning' }>;

/**
 * The warnings the opening screen draws above its title.
 *
 * Counting one as conversation would take Recent sessions away, and leaving
 * it to the transcript hid it until the first message had already gone - the
 * wrong order for the one saying permission rules or sandbox settings did
 * not load. Raised by a security review of the commit that did the second.
 */
export function openingWarnings(view: SessionView): WarningItem[] {
  return view.main.filter((item): item is WarningItem => item.kind === 'warning');
}
