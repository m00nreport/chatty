/**
 * The title Claude Code writes for a session, waited for.
 *
 * The CLI names every session itself: a small request of its own at the first
 * message (1.3K tokens on Haiku), written to the
 * transcript as an `ai-title` entry. The SDK hands it back as `customTitle`
 * when nobody has renamed the session - it has no field called `aiTitle`,
 * which is what an older probe here read and found empty.
 *
 * Until 2026-11-21 the panel named sessions with a call of its own: a second
 * `claude` process and a 21.8K-token request, three or four seconds, written
 * over the CLI's title. That was built in August, when the CLI of the day
 * wrote none (`scripts/probe-ai-title-generation.mjs`). Measured again on
 * 2026-11-21 (`scripts/probe-ai-title.mjs`): every real conversation since
 * CLI 2.1.309 carries one, 106 of 107 in the script of the first message,
 * readable 1.8s after a session starts and never changed afterwards.
 *
 * Nothing announces it on the stream, so it is looked for: a few times, a
 * little further apart each time, and then not at all. A CLI too old to write
 * one, or a first message that is a slash command, simply leaves the tab with
 * the line that was typed.
 */
export const CLI_TITLE_WAITS_MS: readonly number[] = [1000, 1000, 1500, 2500, 4000, 6000, 8000];

/**
 * Look for the title until there is one, the tab stops wanting it, or the
 * waits run out. `read` answers nothing while the session has no id yet.
 */
export async function waitForCliTitle(
  read: () => Promise<string | undefined>,
  stillWanted: () => boolean,
  waits: readonly number[] = CLI_TITLE_WAITS_MS,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
): Promise<string | undefined> {
  for (const wait of waits) {
    await sleep(wait);
    if (!stillWanted()) {
      return undefined;
    }
    let title: string | undefined;
    try {
      title = (await read())?.trim();
    } catch {
      // A transcript that cannot be read yet is the same as one with no title.
      title = undefined;
    }
    if (title) {
      return title;
    }
  }
  return undefined;
}
