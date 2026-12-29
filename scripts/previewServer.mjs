/**
 * Serves the built webview outside VS Code.
 *
 * The panel's entire input surface is the typed message protocol, so with one
 * stand-in for `acquireVsCodeApi` the real bundle runs in an ordinary browser
 * and can be driven by posting `HostToWebviewMessage`s at it. That is what
 * makes a UI change checkable in about two seconds instead of a dev-host
 * window, a manual session and a screenshot by hand.
 *
 * `npm run preview` to look at it; `npm run verify` to have it checked.
 */
import { createServer } from 'node:http';
import { readFileSync, statSync, watch } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as path from 'node:path';

/**
 * The demo overlay, re-imported whenever its file changes.
 *
 * A plain top-level import is cached for the life of the process, so editing
 * the demo while the server runs changes nothing and the page keeps serving
 * the version from before the edit - which is exactly the confusion this tool
 * exists to avoid. Keyed on mtime, so an unchanged file is not re-imported.
 */
const DEMO = new URL('./demo.mjs', import.meta.url);
let cached = { stamp: 0, script: '' };
async function currentDemoScript() {
  const stamp = statSync(DEMO).mtimeMs;
  if (stamp !== cached.stamp) {
    const module = await import(`${DEMO.href}?v=${stamp}`);
    cached = { stamp, script: module.demoScript() };
  }
  return cached.script;
}

const TYPES = {
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.html': 'text/html; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

/**
 * Everything the host normally provides. Messages the webview sends are kept
 * in `__toHost` rather than logged, so a test can assert on what a click
 * actually asked the host to do.
 */
const SHIM = `<script>
  window.__toHost = [];
  window.acquireVsCodeApi = () => {
    // Once a page, as VS Code has it: a panel started twice must fail here too.
    window.acquireVsCodeApi = () => {
      throw new Error('An instance of the VS Code API has already been acquired');
    };
    return {
      postMessage: (message) => window.__toHost.push(message),
      // Kept where a test can read it: the id stored here is what VS Code hands
      // back after a reload, and whether it was stored is the thing worth
      // checking.
      getState: () => window.__state,
      setState: (state) => {
        window.__state = state;
      },
    };
  };
</script>`;

/**
 * Reload the page when the build or the demo changes.
 *
 * `EventSource` rather than a poll, and it reconnects by itself - which is the
 * half that matters here. A restarted server drops the stream, the browser
 * dials back, and the `open` handler reloads: so restarting the server is
 * enough to refresh an open tab, without the tab having been told anything.
 *
 * `first` keeps the very first connection from reloading the page that just
 * loaded, which would be an endless loop.
 */
const LIVE = `<script>
  (() => {
    let first = true;
    const connect = () => {
      const stream = new EventSource('/__reload');
      stream.onopen = () => {
        if (first) {
          first = false;
          return;
        }
        location.reload();
      };
      stream.onmessage = () => location.reload();
    };
    connect();
  })();
</script>`;

export const WEBVIEW_DIST = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'webview-dist'
);

/**
 * Start the server. Port 0 asks the OS for a free one, which is what keeps
 * concurrent runs from colliding; the resolved URL comes back.
 */
export function startPreview({ root = WEBVIEW_DIST, port = 0, demo = false, live = false } = {}) {
  /**
   * Open reload streams. Held so `close()` can end them: `server.close()`
   * waits for its connections to finish, and an event stream never finishes -
   * so without this a preview started by a probe would hang that probe on the
   * way out rather than on the way in, which is a far worse place for it.
   */
  const listeners = new Set();

  const server = createServer(async (request, response) => {
    const url = request.url === '/' ? '/index.html' : request.url.split('?')[0];
    // Gated on `live`, not merely unused without it. A server started by
    // `verify-ui.mjs` or a probe injects no client, but the route would still
    // be there for anything that asked - and a stream that never ends is
    // exactly what makes `server.close()` never call back.
    if (url === '/__reload' && live) {
      response.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      // A comment line, so the browser sees the stream open immediately
      // rather than after the first change - `onopen` is what the client
      // reconnect path hangs off.
      response.write(': open\n\n');
      listeners.add(response);
      request.on('close', () => listeners.delete(response));
      return;
    }
    try {
      const file = path.join(root, url);
      if (!file.startsWith(root)) {
        throw new Error('outside root');
      }
      const type = TYPES[path.extname(file)] ?? 'application/octet-stream';
      let body = readFileSync(file);
      if (url === '/index.html') {
        // The demo overlay goes after the app's own script so the panel is
        // mounted and listening before anything is posted at it.
        const overlay = demo ? await currentDemoScript() : '';
        body = Buffer.from(
          String(body)
            // Stamped as `webviewHtml.ts` stamps them: what a chunk imports by
            // the bare name is then another file, here as in VS Code.
            .replace(/\/assets\/index\.(?:js|css)/g, '$&?v=preview')
            .replace('<head>', () => `<head>${SHIM}`)
            .replace('</body>', () => `${overlay}${live ? LIVE : ''}</body>`)
        );
      }
      response.writeHead(200, { 'Content-Type': type });
      response.end(body);
    } catch {
      response.writeHead(404).end('not found');
    }
  });

  /**
   * Watched: the built webview, and the demo overlay beside it.
   *
   * Both, because a preview goes stale in two different ways and only one of
   * them is a rebuild - adding a state to `demo.mjs` changes nothing on disk
   * under `webview-dist/`. The demo is already re-imported per request on
   * mtime, so watching it here is only about telling the page to ask again.
   *
   * Debounced: one `npm run build` writes several files, and a reload per
   * file would race the build and serve a half-written bundle.
   */
  const stopWatching = live ? watchSources(root, () => {
    for (const listener of listeners) {
      listener.write('data: change\n\n');
    }
  }) : () => {};

  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(port, '127.0.0.1', () => {
      resolve({
        url: `http://127.0.0.1:${server.address().port}/`,
        close: () =>
          new Promise((done) => {
            stopWatching();
            for (const listener of listeners) {
              listener.end();
            }
            listeners.clear();
            server.close(done);
          }),
      });
    });
  });
}

/** Returns a function that stops watching. Never throws: a preview that cannot watch is still a preview. */
function watchSources(root, onChange) {
  const watchers = [];
  let timer;
  const bump = () => {
    clearTimeout(timer);
    timer = setTimeout(onChange, 150);
  };
  for (const target of [root, fileURLToPath(DEMO)]) {
    try {
      watchers.push(watch(target, { recursive: true }, bump));
    } catch {
      // A platform without recursive watch, or a directory that is not there
      // yet. The page simply keeps needing a manual refresh, which is what it
      // needed before any of this.
    }
  }
  return () => {
    clearTimeout(timer);
    for (const watcher of watchers) {
      watcher.close();
    }
  };
}

// Run directly to just serve it and leave it up.
if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  const args = process.argv.slice(2);
  // The LAST number wins, not the first. `npm run preview` passes 4321 from
  // package.json, so `npm run preview -- 4322` arrives as `4321 4322` - and
  // taking the first made the message below, which recommends exactly that,
  // give advice that does not work.
  const port = Number(args.findLast((arg) => /^\d+$/.test(arg)) ?? 4321);
  const demo = !args.includes('--bare');
  let url;
  try {
    ({ url } = await startPreview({ port, demo, live: true }));
  } catch (error) {
    // Silently dying on a busy port is worse than not starting - but the
    // reason is NOT that the old instance is stale, and this said it was
    // until 2026-08-29. It reads the bundle from disk on every request and
    // re-imports demo.mjs on mtime, and a directly-run preview always passes
    // `live: true` just above, so it watches both and pushes the reload
    // itself. Believing the old wording cost a second server nobody needed.
    console.error(
      error.code === 'EADDRINUSE'
        ? [
            `Port ${port} is already serving something - very likely an older preview.`,
            '',
            'That is usually FINE, and reloading is not your job: it reads the bundle',
            'from disk on every request, re-imports demo.mjs when it changes, and a',
            'directly-run preview watches both and reloads the open page by itself.',
            'So it is already showing your latest build.',
            '',
            'Restart it only to change how it was STARTED - `--bare` turns the demo off:',
            `  Windows      npx kill-port ${port}`,
            `  macOS/Linux  kill $(lsof -ti tcp:${port})`,
            '',
            `Or run a second one beside it: npm run preview -- ${port + 1}`,
          ].join('\n')
        : String(error)
    );
    process.exit(1);
  }
  console.log(`Companion webview on ${url}`);
  console.log(
    demo
      ? 'Seeded, with controls at the top right. --bare for an empty panel.'
      : 'Empty. Post protocol messages at it from the console.'
  );
  // Said explicitly, because the whole point is that nothing further is asked
  // of the reader: a rebuild or a demo edit refreshes the open tab by itself,
  // and so does restarting this process.
  console.log('Live: the page reloads itself when the build or scripts/demo.mjs changes.');
}
