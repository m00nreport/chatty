/**
 * Which stream has the microphone, across every tab in the window.
 *
 * One at a time, because what is said is meant for one composer: two live
 * streams would write the same words into two tabs. Two windows are two hosts
 * and both record, which is the same as two programs doing it.
 *
 * Switching on in one tab therefore switches the other off first. Its words so
 * far stay in its own composer: a stopped stream still delivers what the
 * endpoint owes it, and the old tab's button goes out through the same
 * `settling` and `idle` as a press of its own button would.
 */

type Stream = { stop: () => Promise<void> };

let owner: Stream | undefined;

/**
 * Make `stream` the microphone's, stopping whichever stream had it.
 *
 * `Dictation.stop()` cuts the old recorder off before its first `await`, so no
 * audio reaches the old tab once the new one opens. The device itself is let go
 * a moment later, from the recorder's own thread, and the two may overlap:
 * measured on Windows 2026-12-28, PvRecorder records twice at once. A hand-over within one tab claims too, and finds the stream it took
 * over from already stopping, so the stop is a no-op there.
 */
export function claimMicrophone(stream: Stream): void {
  const previous = owner;
  owner = stream;
  if (previous && previous !== stream) {
    void previous.stop();
  }
}

/**
 * Give it back as `stream` ends - only if it still holds it, because a tab
 * switched off from another one ends after that one has taken over.
 */
export function releaseMicrophone(stream: Stream): void {
  if (owner === stream) {
    owner = undefined;
  }
}
