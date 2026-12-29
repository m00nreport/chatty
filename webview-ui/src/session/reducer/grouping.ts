/**
 * The last pass over the folded transcript, run at draw time rather than in
 * the fold.
 *
 * Its own file because it is not part of building the view at all: it takes
 * the items the fold already produced and decides which of them share a row.
 * Nothing here reads a raw message, and the components that call it - the
 * transcript, each agent's own list, and each work window's rows through
 * `workRows` - call it on their own items.
 */

import type { ContentItem } from '../types';

export type ToolItem = Extract<ContentItem, { kind: 'tool' }>;
export type EditItem = Extract<ContentItem, { kind: 'edit' }>;

export type TextItem = Extract<ContentItem, { kind: 'text' }>;
type ThinkingItem = Extract<ContentItem, { kind: 'thinking' }>;
/**
 * A pause: a limit warning, a retry, a compaction under way. It says the turn
 * paused, not that its work ended, so it neither cuts a work window nor ends
 * the live one, and is drawn after the window, where it is seen.
 */
type WaitingItem = Extract<ContentItem, { kind: 'waiting' }>;
type NoteItem = Extract<ContentItem, { kind: 'note' }>;

/**
 * Whether a note joins the run it comes after: a task that finished beside the
 * turn (`background` - "Background command ... completed"), straight after a
 * step of the work. Standing outside it split the turn and was a line nobody
 * needed (the owner, 2026-11-30). Not after text: that may be the answer,
 * and a task finishing after the turn is what starts the CLI's next one.
 * And code Claude ran that failed (`failed`), after anything in the run,
 * text too: it is a step of this work whenever it lands, and standing on its
 * own it cut the window in two (reported 2026-11-30). After an answer it
 * still ends up after the answer, outside the window - see `workWindows`.
 * Every other note - the line a turn ends with, a command's output, a line
 * the panel wrote - cuts the run and stands where it was, as it always did.
 */
function noteJoins(item: ContentItem, run: readonly (WorkItem | WaitingItem)[]): item is NoteItem {
  if (item.kind !== 'note') {
    return false;
  }
  if (item.failed) {
    return run.some((step) => step.kind !== 'waiting');
  }
  if (!item.background) {
    return false;
  }
  for (let at = run.length - 1; at >= 0; at -= 1) {
    if (run[at]!.kind !== 'waiting') {
      return run[at]!.kind !== 'text';
    }
  }
  return false;
}

/**
 * What a work window holds: the calls, the thinking, the narration between
 * them, a background task's "completed" line that came meanwhile, and the
 * line saying code Claude ran failed (neither is one of the "N notes" its
 * folded line counts, which are the narration).
 */
export type WorkItem = ToolItem | EditItem | ThinkingItem | TextItem | NoteItem;

/**
 * A stretch of a turn's work drawn as one window - see `workWindows`. `live`
 * while it is the work the turn is doing right now.
 */
export type WorkNode = { kind: 'work'; id: string; items: WorkItem[]; live: boolean };

export type RenderNode =
  | ContentItem
  | { kind: 'toolGroup'; id: string; tools: ToolItem[] }
  | WorkNode;

/** The calls whose result is a list of sources - see `isWebCall`. */
const WEB_TOOLS = new Set(['WebSearch', 'WebFetch']);

/**
 * A call that finds things on the web stands on its own in a run of calls:
 * folded into "N tool calls", its sources would be behind a click, and the row
 * has to be visible to be the answer to "where did that come from". By name
 * as well as by `web`, which only arrives with the result - a call that left
 * its run when its sources came would split the run in two. In a work window
 * it is a row like any other - see `isWork`.
 */
function isWebCall(item: ToolItem): boolean {
  return Boolean(item.web) || WEB_TOOLS.has(item.name);
}

/**
 * A bubble this panel sent that the CLI has not taken off its queue yet
 * (`queued`, by send uuid - `sendQueue.ts`). It stands where it was typed,
 * but the turn running above it is still the one before it: the work window
 * stays live through it, and the live strip does not start a turn at it.
 */
export function stillQueued(item: RenderNode, queued: readonly string[]): boolean {
  return item.kind === 'user' && item.sendUuid !== undefined && queued.includes(item.sendUuid);
}

/**
 * Code Claude ran that failed, standing outside a window: after narration it
 * is drawn after it, as the answer would be, and like a pause it neither ends
 * the live window nor stops the next call joining it.
 */
function isFailure(node: RenderNode): boolean {
  return node.kind === 'note' && node.failed === true;
}

/** Whether an item joins a run of tool calls: the one rule the grouping folds by. */
function joinsRun(item: ContentItem): item is ToolItem {
  return item.kind === 'tool' && !isWebCall(item);
}

/**
 * Whether a plain tool call landing next would fold into the last block
 * rather than stand as a row of its own. Asked by the transcript about the
 * call still being written, which draws no draft when it would only vanish
 * into the run - see `StreamingTool`.
 */
export function continuesRun(nodes: RenderNode[]): boolean {
  const last = nodes[nodes.length - 1];
  return last !== undefined && last.kind !== 'work' && (last.kind === 'toolGroup' || joinsRun(last));
}

/**
 * Whether a call or an edit landing next would go into a work window rather
 * than stand as a row of its own, with "compact work" on. Asked by the
 * transcript about a file change still being written: its draft stood at the
 * foot, under the window, for as long as the call was written, and went as
 * the row landed inside the window above it (reported 2026-11-30). Any work
 * item makes a window with the next call or edit, and a window takes it in.
 */
export function continuesWork(nodes: RenderNode[]): boolean {
  let at = nodes.length - 1;
  // A pause stands after the window it interrupted and does not end it - see
  // `workWindows` - and so does code that failed after the narration.
  while (at >= 0 && (nodes[at]!.kind === 'waiting' || isFailure(nodes[at]!))) {
    at -= 1;
  }
  const last = nodes[at];
  return last !== undefined && (last.kind === 'work' || (last.kind !== 'toolGroup' && isWork(last)));
}

/**
 * Whether an item is part of a turn's work, as the window draws it. Every
 * call is, a web call too: standing on its own it cut the window in two, the
 * live one folded shut mid-turn (128px to 32px, measured 2026-11-30), and a
 * finished turn came apart into a window, the search, the narration before
 * it in full as if it were the answer, and a second window. Asked by the
 * owner on 2026-11-30 to keep it in; opened, its row still shows its
 * sources. An edit is work too, though a folded window then hides its path
 * and its Discard: raised by a security review and kept by the owner on
 * 2026-11-28, as the Claude desktop app folds its edits too.
 */
function isWork(item: ContentItem): item is WorkItem {
  return (
    item.kind === 'tool' ||
    item.kind === 'edit' ||
    item.kind === 'thinking' ||
    (item.kind === 'text' && !standsInFull(item))
  );
}

/**
 * Longer than a line saying what comes next.
 *
 * Chosen 2026-12-28 from our own transcripts: 430 texts between two calls,
 * each labelled twice, by content alone, as worth reading in full or not (the
 * two passes agreed on 89%). Under 140 characters most were not, over 160 most
 * were, and that held for the first line of a turn exactly as for a later one,
 * so there is one bar for both.
 */
const LONG_TEXT = 150;
/** A question mark at the end, in the scripts that write it differently, inside whatever closes after it. */
const ENDS_IN_QUESTION = /[?\uFF1F\u061F][\s*_~`"'\u201D\u2019\u00BB\u300D)\]]*$/;
/** Scripts that say in one character what others say in two or three. */
const DENSE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu;
/** A Markdown heading, a fenced code block, or a table row. */
const STRUCTURED = /(^|\n) {0,3}(#{1,6} |```|~~~|\|)/;
/** A blank line between paragraphs. */
const PARAGRAPH_BREAK = /\n[ \t]*\n/;

/**
 * Text between two calls that is not narration, and so stands in full
 * rather than folding into the work window: what Claude said to a message
 * sent mid-turn (`reply`), a question, a passage longer than a line, or
 * anything with structure - a heading, code, a table, three paragraphs.
 *
 * Asked for 2026-12-02. Folding every text between calls hid findings and
 * answers along with "now the tests". The rule reads the shape of the text and
 * none of its words, so it needs no list per language.
 * A short list folds: it is how a plan is read out before the work.
 */
function standsInFull(item: TextItem): boolean {
  if (item.reply === true) {
    return true;
  }
  const text = item.text.trim();
  return (
    text.length + (text.match(DENSE)?.length ?? 0) > LONG_TEXT ||
    ENDS_IN_QUESTION.test(text) ||
    STRUCTURED.test(text) ||
    text.split(PARAGRAPH_BREAK).length >= 3
  );
}

/**
 * A turn's work as windows, for the "compact work" switch: asked for
 * 2026-11-28, with the Claude desktop app's folded work as the example. A
 * run of calls, thinking and the narration between them is one window that
 * shows its newest few rows while the turn works and folds into one line when
 * it is done; the answer after it stays in full.
 *
 * - A window is a maximal run of work items, cut at anything else - a user's
 *   message, a subagent, a card, a note - so those stay where they were.
 * - Except a pause (`WaitingItem`), drawn after the window rather than
 *   cutting it: cut, the live window folded shut mid-turn, and when a limit's
 *   share ticked the line moved down and the two halves merged into a window
 *   the reader had not been watching (measured in the preview, 2026-11-30).
 * - And a background task's note, or the line saying code Claude ran failed
 *   (`noteJoins`), folded in with the work. After narration the failed line
 *   stands after the window, like a pause, without ending it (`isFailure`).
 * - The TEXT after the run's last call or thought is not in it, nor what
 *   came after that text: that is what was said after the work, the answer.
 *   It joins the window if more work follows it, which is when it turns out
 *   to have been narration.
 * - Text that is not narration (`standsInFull`: an answer to a message sent
 *   mid-turn, a question, a long passage, structure) is not work: it cuts
 *   the run and stands in full, though more work follows it.
 * - A run needs a call or an edit and at least two items besides notes to be
 *   a window. A thought followed by its answer, or a lone call, is drawn as
 *   it always was.
 * - `live` marks the last window while the turn is running and nothing but
 *   its answer, a pause, a failed code run, or a message still waiting in
 *   the queue (`queued`, by send uuid), has come after it. A message sent mid-turn used to end
 *   the window, which folded shut with its call still running.
 */
export function workWindows(items: ContentItem[], busy: boolean, queued: readonly string[] = []): RenderNode[] {
  const nodes: RenderNode[] = [];
  let run: (WorkItem | WaitingItem)[] = [];

  const flush = () => {
    if (run.length === 0) {
      return;
    }
    let lastStep = -1;
    run.forEach((item, index) => {
      if (item.kind === 'tool' || item.kind === 'edit' || item.kind === 'thinking') {
        lastStep = index;
      }
    });
    const answer = run.findIndex((item, index) => index > lastStep && item.kind === 'text');
    const end = answer === -1 ? run.length : answer;
    const work = run.slice(0, end).filter((item): item is WorkItem => item.kind !== 'waiting');
    const paused = run.slice(0, end).filter((item) => item.kind === 'waiting');
    // Keyed by its first call's tool_use id: unique across sessions and the
    // same however the window grows. A thought's counter id restarts with
    // every fold, so an opened window's memory landed on another window after
    // /clear or in another session.
    const first = work.find((item) => item.kind === 'tool' || item.kind === 'edit');
    if (first && work.filter((item) => item.kind !== 'note').length >= 2) {
      nodes.push({ kind: 'work', id: `work-${first.id}`, items: work, live: false });
      nodes.push(...paused, ...run.slice(end));
    } else {
      nodes.push(...run);
    }
    run = [];
  };

  for (const item of items) {
    if (isWork(item) || noteJoins(item, run) || (item.kind === 'waiting' && run.length > 0)) {
      run.push(item);
      continue;
    }
    flush();
    nodes.push(item);
  }
  flush();

  if (busy) {
    const after = (node: RenderNode) =>
      node.kind === 'text' || node.kind === 'waiting' || isFailure(node) || stillQueued(node, queued);
    let last = nodes.length - 1;
    while (last >= 0 && after(nodes[last]!)) {
      last -= 1;
    }
    const tail = nodes[last];
    if (tail?.kind === 'work') {
      nodes[last] = { ...tail, live: true };
    }
  }
  return nodes;
}

/**
 * The narration a window has just taken in: text that stood at the foot of
 * `before`, in full, and is a row of a window in `after`. The transcript
 * draws it leaving from where it stood, so the paragraph folds away instead of
 * vanishing from one frame to the next. Matched by words as well as id: a
 * replaced transcript numbers its texts from the start again.
 */
export function takenIntoWindow(before: RenderNode[], after: RenderNode[]): TextItem[] {
  const foot: TextItem[] = [];
  for (let at = before.length - 1; at >= 0; at -= 1) {
    const node = before[at]!;
    if (node.kind === 'text') {
      foot.push(node);
    } else if (node.kind !== 'waiting' && !isFailure(node)) {
      // A pause, or code that failed, stands after the window without ending
      // it - see `workWindows` - so the narration above it is still the foot.
      break;
    }
  }
  if (foot.length === 0) {
    return [];
  }
  const inWindows = new Map<string, string>();
  for (const node of after) {
    if (node.kind === 'work') {
      for (const item of node.items) {
        if (item.kind === 'text') {
          inWindows.set(item.id, item.text);
        }
      }
    }
  }
  return foot.filter((text) => inWindows.get(text.id) === text.text).reverse();
}

/** One row of a work window: an item, or a run of calls folded into "N tool calls". */
export type WorkRow = WorkItem | Extract<RenderNode, { kind: 'toolGroup' }>;

/**
 * A work window's rows, live and opened alike: `groupForDisplay` over its
 * items, so a run of calls is one "N tool calls" row that grows as calls
 * land, the way the transcript folds them. Narrowed to the kinds a window
 * holds; `groupForDisplay` adds no kind but the run.
 */
export function workRows(items: WorkItem[]): WorkRow[] {
  return groupForDisplay(items) as WorkRow[];
}

/**
 * Collapse runs of consecutive tool calls into one folded row. The live strip
 * already narrates what is running, so repeating every call in the transcript
 * is noise the reader has to scroll past to find the actual answer. A work
 * window's rows go through here too, live as well as finished.
 */
export function groupForDisplay(items: ContentItem[]): RenderNode[] {
  const nodes: RenderNode[] = [];
  let run: ToolItem[] = [];

  const flush = () => {
    if (run.length === 0) {
      return;
    }
    nodes.push(run.length === 1 ? run[0] : { kind: 'toolGroup', id: run[0].id, tools: run });
    run = [];
  };

  for (const item of items) {
    if (joinsRun(item)) {
      run.push(item);
      continue;
    }
    flush();
    nodes.push(item);
  }
  flush();
  return nodes;
}
