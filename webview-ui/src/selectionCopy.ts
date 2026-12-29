/**
 * Ctrl+C on text selected in the chat, copied by the panel rather than by
 * VS Code.
 *
 * A webview never sees Ctrl+C as a copy: the frame VS Code wraps around it
 * cancels the key, and VS Code's own copy command comes back as
 * `execCommand('copy')`. Since 1.143 that handler first refocuses the last
 * element that had focus whenever the document itself holds it - which is
 * the case after selecting plain text with the mouse, and that element is
 * usually the composer. Focusing a textarea moves the selection into it, so
 * the copy took nothing and the cursor jumped into the box.
 *
 * So in exactly that case - focus on the document, something selected - the
 * panel copies the selection itself and the key never reaches VS Code.
 * Everything else, a selection inside the composer included, goes to VS Code
 * as before. Making the panel focusable answered the copy too, and cost
 * PageDown and the arrows scrolling whatever was clicked;
 * `scripts/probe-copy-focus.mjs` measures all three.
 */

/** The parts of a keydown that decide it. */
export interface CopyKey {
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  keyCode: number;
}

/**
 * `keyCode`, as VS Code's frame reads it, so the two agree on which key is
 * Ctrl+C: `key` is another letter on a non-Latin layout, and `code` is the
 * physical key, which is not C on Dvorak.
 */
const KEY_C = 67;

/** Ctrl+C or Cmd+C alone - Ctrl+Shift+C is a VS Code command of its own. */
export function isCopyKey(key: CopyKey): boolean {
  return (key.ctrlKey || key.metaKey) && !key.shiftKey && !key.altKey && key.keyCode === KEY_C;
}

/** Whether this keydown is the panel's to copy rather than VS Code's. */
export function copiesHere(key: CopyKey, focusOnDocument: boolean, selectionEmpty: boolean): boolean {
  return isCopyKey(key) && focusOnDocument && !selectionEmpty;
}

/** Once, at start-up. Capturing, so it runs before VS Code's listener on the same window. */
export function installSelectionCopy(): void {
  window.addEventListener(
    'keydown',
    (event) => {
      const active = document.activeElement;
      const focusOnDocument = !active || active === document.body || active === document.documentElement;
      if (!copiesHere(event, focusOnDocument, document.getSelection()?.isCollapsed ?? true)) {
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      document.execCommand('copy');
    },
    true
  );
}
