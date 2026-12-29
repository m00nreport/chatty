import type { EditItem, ToolItem, WorkItem } from '../session/reducer';
import type { ContentItem } from '../session/types';

type ThinkingItem = Extract<ContentItem, { kind: 'thinking' }>;

/**
 * Which rows the reader opened. Outside React because no component here lives
 * long enough to hold it: a lone call is drawn as a bare row, and when a
 * second one lands beside it the two become a group - a different component,
 * so React mounts it fresh, and the command someone was reading would close
 * under them. A work window forming around a row is the same move: the row
 * goes from the transcript into the window, and a Thinking or a file change
 * opened there closed mid-sentence (measured in the preview, 2026-11-30).
 */
const opened = new Set<string>();

/**
 * What a row is remembered by. A call or a file change by its tool_use id; a
 * thought by its words, since its id is a counter that starts again with every
 * fold, and after a /clear it would open some other thought.
 */
function rowKey(item: ToolItem | EditItem | ThinkingItem): string {
  return item.kind === 'thinking' ? `thinking:${item.text}` : item.id;
}

export function isRowOpen(item: ToolItem | EditItem | ThinkingItem): boolean {
  return opened.has(rowKey(item));
}

export function rememberRow(item: ToolItem | EditItem | ThinkingItem, open: boolean): void {
  if (open) {
    opened.add(rowKey(item));
  } else {
    opened.delete(rowKey(item));
  }
}

/**
 * Whether a window's items hold a row the reader has open. A live window that
 * forms around one opens with it, since a live window is clipped to a few
 * rows and an open fold would rise out of its top.
 */
export function holdsOpenRow(items: readonly WorkItem[]): boolean {
  return items.some(
    (item) => (item.kind === 'tool' || item.kind === 'edit' || item.kind === 'thinking') && isRowOpen(item)
  );
}
