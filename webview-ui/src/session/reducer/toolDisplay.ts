import {
  AGENT_TOOL_NAMES,
  EDIT_TOOL_NAMES,
  SEND_MESSAGE_TOOL,
  friendlyToolName,
} from '../../../../src/toolNames';
import { describeInput, describedField } from '../../../../src/permissions';
import { withoutBidiControls } from '../../../../src/filePaths';
import { PLAN_SERVER } from '../../../../src/planNames';
import { SHOW_FILE_TOOL_PERMISSION } from '../../../../src/previewNames';
/**
 * How a tool call reads on screen: its name, what it changed, and its
 * arguments - in full, and as a one-line stand-in.
 *
 * Its own file because none of it needs the fold. Each answer is a pure
 * reading of one `tool_use` block, which is also why every one of them can be
 * tested without building a session at all.
 */

/**
 * Re-exported so the components that already import it from here keep working.
 * It lives in `src/toolNames.ts` now because the HOST needs the same set, and
 * two sets that must agree used to be declared apart.
 */
export { AGENT_TOOL_NAMES };

import { text } from './blocks';
import type { EditPair } from '../../diff';

/**
 * Re-exported for the same reason `AGENT_TOOL_NAMES` above is: it moved to
 * `src/toolNames.ts` when the permission card - which is drawn by the HOST -
 * needed the same answer, and the components importing it from here should not
 * have to care.
 */
export { friendlyToolName };

/** The SDK renamed this tool from Task to Agent; older CLIs still emit Task. */

/** Tools that change a file. Everything else is a plain tool row. */

/**
 * What a tool call becomes in the transcript, from its name alone: nothing
 * (the plan tools report into the pin), a subagent's box, a workflow's, a file
 * change, a file card, a message to another session, or a plain row - the one
 * kind a run folds into "N tool calls".
 *
 * Decided here once. `foldAssistant` branches on it for the finished frame,
 * and the draft of a call still being written reads it too, because a draft
 * has nothing but the name yet. The fold's own fallbacks sit on top: a file
 * change whose input names no file still lands as a row.
 */
export type CallKind = 'hidden' | 'agent' | 'workflow' | 'edit' | 'preview' | 'peer' | 'row';

export function callKind(name: string): CallKind {
  if (name.startsWith(`mcp__${PLAN_SERVER}__`)) {
    return 'hidden';
  }
  if (AGENT_TOOL_NAMES.has(name)) {
    return 'agent';
  }
  if (name === 'Workflow') {
    return 'workflow';
  }
  if (EDIT_TOOL_NAMES.has(name)) {
    return 'edit';
  }
  if (name === SHOW_FILE_TOOL_PERMISSION) {
    return 'preview';
  }
  return name === SEND_MESSAGE_TOOL ? 'peer' : 'row';
}

/** One file's change, read out of the call that made it. */
export type FileChange = { path: string; edits: EditPair[]; whole: boolean };

/**
 * What a tool call changed, or undefined if it changed no file.
 *
 * `Edit` and `MultiEdit` carry both sides, so their diff is exact. `Write` and
 * `NotebookEdit` carry only what they wrote: the previous content is simply not
 * in the transcript, and `whole` says so rather than reporting zero removals as
 * if the file had been empty.
 */
export function fileChangeFrom(name: string, input: unknown): FileChange | undefined {
  if (!EDIT_TOOL_NAMES.has(name) || typeof input !== 'object' || input === null) {
    return undefined;
  }
  const record = input as Record<string, unknown>;
  const path = text(record.file_path) || text(record.notebook_path);
  if (!path) {
    return undefined;
  }
  if (name === 'MultiEdit') {
    const given = Array.isArray(record.edits) ? (record.edits as Record<string, unknown>[]) : [];
    const edits = given
      .filter((entry) => typeof entry?.old_string === 'string' || typeof entry?.new_string === 'string')
      .map((entry) => ({ before: text(entry.old_string), after: text(entry.new_string) }));
    return edits.length > 0 ? { path, edits, whole: false } : undefined;
  }
  if (name === 'Edit') {
    return {
      path,
      edits: [{ before: text(record.old_string), after: text(record.new_string) }],
      whole: false,
    };
  }
  return { path, edits: [{ before: '', after: text(record.content) || text(record.new_source) }], whole: true };
}

// Generous: the line is cut by CSS at the panel's edge anyway, and the whole
// input is one click away in the row's fold.
const SUMMARY_MAX = 400;

/**
 * Text as one capped line: a tool row's summary, the live strip's, and the
 * draft's. A call's summary is `toolSummary`.
 */
export function oneLineSummary(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > SUMMARY_MAX ? `${line.slice(0, SUMMARY_MAX)}...` : line;
}

/**
 * The argument the summary stands in for, as the model wrote it - the command
 * with its line breaks, the whole url. What an opened row shows and what its
 * Copy takes.
 *
 * Which field that is comes from the permission card's own table, so a Grep
 * reads as its pattern rather than the folder it searched, and the two places
 * that name a call's telling field cannot disagree. A tool neither knows falls
 * back to its first string.
 */
export function toolInputText(name: string, input: unknown): string {
  if (typeof input !== 'object' || input === null) {
    return '';
  }
  const record = input as Record<string, unknown>;
  const named = describeInput(name, record);
  if (named) {
    return named;
  }
  const first = Object.values(record).find((value) => typeof value === 'string' && value.trim());
  return typeof first === 'string' ? first.trim() : '';
}

/**
 * A call's one-line summary, the part of a row that is DRAWN: a file path
 * loses its bidi controls here, while `toolInputText` - the opened row and
 * its Copy - keeps it as the model wrote it. A command is drawn as written.
 */
export function toolSummary(name: string, input: unknown): string {
  const text = toolInputText(name, input);
  const isPath =
    typeof input === 'object' && input !== null && describedField(name, input as Record<string, unknown>)?.isPath;
  return oneLineSummary(isPath ? withoutBidiControls(text) : text);
}
