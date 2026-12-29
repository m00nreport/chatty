import { describe, it, expect } from 'vitest';
import { CLI_TITLE_WAITS_MS, waitForCliTitle } from '../src/cliTitle';

/**
 * The tab takes the title Claude Code writes for the session. Nothing on the
 * stream announces it, so the panel looks for it a few times and then stops.
 */
describe('waiting for the title the CLI writes', () => {
  const noSleep = async () => {};

  it('hands back the first title it finds, trimmed', async () => {
    const answers = [undefined, '', '  Ingest path fix  ', 'never reached'];
    let reads = 0;
    const title = await waitForCliTitle(async () => answers[reads++], () => true, [1, 1, 1, 1], noSleep);
    expect(title).toBe('Ingest path fix');
    expect(reads).toBe(3);
  });

  it('stops looking once the tab no longer wants it, without reading again', async () => {
    let reads = 0;
    let wanted = true;
    const title = await waitForCliTitle(
      async () => {
        reads += 1;
        wanted = false;
        return undefined;
      },
      () => wanted,
      [1, 1, 1],
      noSleep
    );
    expect(title).toBeUndefined();
    expect(reads).toBe(1);
  });

  it('gives up when the waits run out, as it does on a CLI that writes no title', async () => {
    let reads = 0;
    const title = await waitForCliTitle(async () => void (reads += 1), () => true, [1, 1, 1], noSleep);
    expect(title).toBeUndefined();
    expect(reads).toBe(3);
  });

  it('treats a transcript that cannot be read yet as one with no title', async () => {
    let reads = 0;
    const title = await waitForCliTitle(
      async () => {
        reads += 1;
        if (reads === 1) {
          throw new Error('not there yet');
        }
        return 'Parser work';
      },
      () => true,
      [1, 1],
      noSleep
    );
    expect(title).toBe('Parser work');
  });

  it('waits before the first look, and for the measured second or two before most of them', async () => {
    // The title was readable 1.8s after a session started (2026-11-21), so a
    // look at once would always miss and the second look should be near it.
    const slept: number[] = [];
    await waitForCliTitle(async () => undefined, () => true, CLI_TITLE_WAITS_MS, async (ms) => void slept.push(ms));
    expect(slept).toEqual([...CLI_TITLE_WAITS_MS]);
    expect(slept[0]).toBeGreaterThan(0);
    expect(slept[0] + slept[1]).toBeLessThanOrEqual(2500);
    expect(slept.reduce((sum, ms) => sum + ms, 0)).toBeLessThanOrEqual(30_000);
  });
});
