import { describe, it, expect } from 'vitest';
// @ts-expect-error - scripts/ is plain JS with no declarations, on purpose.
import { startPreview } from '../scripts/previewServer.mjs';

/**
 * The preview's live reload, and the two ways it could quietly do harm.
 *
 * It exists because a preview goes stale in a way that looks exactly like it
 * being fine: an older server keeps answering on the port, so the page loads,
 * the panel works, and what is on screen is the build and the demo from before
 * the change being looked at. That is the failure this suite cannot see and
 * the owner can only catch by suspecting it.
 *
 * Two properties matter more than the reloading itself:
 *
 *   - It is OFF unless asked for. `verify-ui.mjs` and the two width/figure
 *     probes all call `startPreview()` bare, and a reload arriving mid-run
 *     would land somewhere between a screenshot and the assertion about it.
 *   - `close()` really closes. An event stream never ends by itself, and
 *     `server.close()` waits for its connections - so an unclosed listener
 *     hangs the caller on the way OUT, which is a much harder failure to read
 *     than one on the way in.
 */
async function get(url: string, path: string) {
  const response = await fetch(new URL(path, url));
  return { status: response.status, headers: response.headers, body: await response.text() };
}

describe('the preview server', () => {
  it('serves no reload stream and injects no client unless live is asked for', async () => {
    const preview = await startPreview({ demo: false });
    try {
      const page = await get(preview.url, '/index.html');
      expect(page.body).not.toContain('/__reload');
      expect(await (await fetch(new URL('/__reload', preview.url))).status).toBe(404);
    } finally {
      await preview.close();
    }
  });

  it('injects the client and opens the stream when it is', async () => {
    const preview = await startPreview({ demo: false, live: true });
    try {
      const page = await get(preview.url, '/index.html');
      expect(page.body).toContain("new EventSource('/__reload')");

      const stream = await fetch(new URL('/__reload', preview.url));
      expect(stream.status).toBe(200);
      expect(stream.headers.get('content-type')).toBe('text/event-stream');
      // Cancelled rather than read to the end: it has no end. Reading it whole
      // is how this test would hang instead of the server.
      await stream.body?.cancel();
    } finally {
      await preview.close();
    }
  });

  it('still shuts down with a reload stream open', async () => {
    const preview = await startPreview({ demo: false, live: true });
    const stream = await fetch(new URL('/__reload', preview.url));
    expect(stream.status).toBe(200);

    // The assertion is that this resolves at all. Without the listener being
    // ended in `close()`, `server.close()` never calls back and this test
    // times out - which is exactly what a probe would do in the field.
    await preview.close();
    await stream.body?.cancel();
  });
});
