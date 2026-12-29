/**
 * The uuid a send is stamped with, minted HERE rather than on the host.
 *
 * **Why this side.** The bubble is invented in the webview the moment Send is
 * pressed (`App.tsx` - the host drops the CLI's echo of it), and the badge on
 * it has to be findable again when the CLI names the send it has taken. The
 * host used to mint the uuid inside `sendMessage` and never tell anyone, so
 * the half that draws had no handle on the half that sends. Minting here and
 * passing it down is one field on one protocol message; the alternative was a
 * second id, a map on the host and a frame coming back to correlate them.
 *
 * `crypto.randomUUID` is available in both lanes this code runs in - a VS Code
 * webview is a secure context, and so is `http://localhost` for
 * `npm run preview`. The fallback is not for those; it is so that a lane
 * nobody has thought of yet degrades to an ugly id rather than to a crash
 * inside a click handler.
 */
export function newSendId(): string {
  const api = globalThis.crypto;
  if (api && typeof api.randomUUID === 'function') {
    return api.randomUUID();
  }
  // Shaped like a uuid because the SDK's field is typed as one: a value that
  // does not look like a uuid may be rejected somewhere that never explains
  // itself, and nothing here is worth that risk.
  const hex = (length: number): string => {
    let out = '';
    for (let index = 0; index < length; index += 1) {
      out += Math.floor(Math.random() * 16).toString(16);
    }
    return out;
  };
  return `${hex(8)}-${hex(4)}-4${hex(3)}-a${hex(3)}-${hex(12)}`;
}
