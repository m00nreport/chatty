/**
 * Rebuilding the version of a file that existed before an edit.
 *
 * Nothing stores it. What the transcript has is what each edit replaced and
 * what it wrote, so the previous file is the current one with those
 * replacements undone - last edit first, since a later edit may sit inside
 * text an earlier one produced.
 *
 * Pure, and free of `vscode`, so the rule below can be tested rather than
 * argued about.
 */

export type EditPair = { before: string; after: string };

/**
 * The file as it was, or undefined when that cannot be known.
 *
 * The rule is deliberately strict: the text an edit wrote must appear in the
 * file EXACTLY ONCE. Two occurrences and there is no way to tell which one this
 * edit made, so undoing either is a guess - and a diff built on a guess is
 * worse than no diff, because it looks exactly like a real one. The caller
 * falls back to showing the snippets instead.
 *
 * Undefined also covers the ordinary case of the region having changed again
 * since: the text is simply not there to undo.
 */
export function reverseApply(current: string, edits: EditPair[]): string | undefined {
  let text = current;
  for (let index = edits.length - 1; index >= 0; index--) {
    const { before, after } = edits[index];
    if (after === '') {
      // Nothing to search for. An edit that wrote nothing removed text, and
      // where it did so is not recoverable from the file alone.
      return undefined;
    }
    const at = text.indexOf(after);
    if (at === -1 || text.indexOf(after, at + 1) !== -1) {
      return undefined;
    }
    text = text.slice(0, at) + before + text.slice(at + after.length);
  }
  return text;
}

/** The snippets as one document, for when the real file cannot be reconstructed. */
export function snippetSide(edits: EditPair[], side: 'before' | 'after'): string {
  return edits.map((edit) => edit[side]).join('\n\n');
}

/**
 * Which lines of the file an edit touched, 1-based and inclusive.
 *
 * The CLI does not say. Measured 2026-08-25 against recorded sessions: an
 * Edit answers "The file ... has been updated successfully" and nothing else,
 * with no `cat -n` snippet and no structured patch - so the only way to know
 * where a change landed is to find it in the file afterwards.
 *
 * Located by the text it wrote, the same way `reverseApply` finds it to undo
 * it, and with the same limitation: identical text appearing twice resolves to
 * the first. An edit whose text is no longer there - the file moved on, or the
 * edit was undone - contributes nothing rather than a wrong number.
 */
export function editRange(
  fileText: string,
  edits: EditPair[]
): { from: number; to: number } | undefined {
  let from: number | undefined;
  let to: number | undefined;
  for (const edit of edits) {
    // A deletion wrote nothing, and `indexOf('')` is 0 - which would report
    // line 1 for an edit that could be anywhere.
    if (edit.after === '') {
      continue;
    }
    const at = fileText.indexOf(edit.after);
    if (at === -1) {
      continue;
    }
    const start = countLines(fileText.slice(0, at)) + 1;
    const end = start + countLines(edit.after);
    from = from === undefined ? start : Math.min(from, start);
    to = to === undefined ? end : Math.max(to, end);
  }
  return from === undefined || to === undefined ? undefined : { from, to };
}

/** Newlines in a string. CRLF counts once, like every editor's gutter. */
function countLines(text: string): number {
  let count = 0;
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === '\n') {
      count += 1;
    }
  }
  return count;
}

/**
 * Whether an edit is ready to be located in the file.
 *
 * Not while it is running, and that is the whole of it. A changed-file row is
 * built from the `tool_use` block, which the model emits BEFORE the tool has
 * run - so a row exists, and is drawn, while the file on disk still holds the
 * old text. Asking then finds nothing, and since each edit is only ever asked
 * about once, it is never found at all.
 *
 * Measured 2026-08-25: every row in a seven-step manual run came back without
 * a line number for exactly this reason.
 *
 * A `Write` is excluded for a different reason: it carries only what it wrote,
 * so there is no edit to locate, and the whole file is the answer anyway. An
 * errored edit changed nothing, so there is nothing to point at.
 */
export function shouldLocate(item: { whole: boolean; status: string }): boolean {
  return !item.whole && item.status === 'done';
}

/**
 * Whether the row may offer to put the file back.
 *
 * The same rule, and it should have been the same rule all along. A row is
 * drawn from the `tool_use` block, which the model emits BEFORE the tool runs,
 * so one exists for an edit that is still running, that errored, or that the
 * user DENIED. None of those changed the file, and `Discard` on one of them is
 * not an undo: `discardEdit` finds `new_string` in the file and writes
 * `old_string` over it, which for an edit that never ran is the first time
 * that text lands - underneath a modal promising the file goes back to how it
 * was.
 *
 * That matters beyond tidiness because both strings came from the model. A
 * denied `Edit` naming a real file, with a `new_string` that occurs in it
 * once, turns the refusal into a button that writes the attacker's
 * `old_string` - and the user presses it to get rid of the edit they just
 * refused.
 */
export function canDiscard(item: { whole: boolean; status: string }): boolean {
  return shouldLocate(item);
}
