import { describe, it, expect } from 'vitest';
import Module from 'node:module';
import * as path from 'node:path';
import * as fs from 'node:fs';
// "3m 12s" reads as a staleness; "192000ms" has to be divided before it means
// anything. Borrowed rather than copied: this file used to carry its own
// fourth spelling of the same arithmetic.
import { describeSpan } from '../src/duration';

// This is the one automated check that catches "the bundle throws while VS Code is loading
// it" - a class of bug the rest of the suite (which only unit-tests source modules, and a
// prior grep for the string "activate" in the built file) cannot see. If esbuild ever again
// produces a bundle that throws before `require('vscode')` runs (e.g. an unhandled
// `import.meta` rewrite when bundling the ESM-only Agent SDK to CJS), this test fails instead
// of the extension silently never activating for a real user.
/** Everything a bundler reads out of a source tree. Defaults to the `.ts` esbuild takes from src/. */
function sourceFiles(dir: string, match = /\.ts$/): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return sourceFiles(full, match);
    }
    return match.test(entry.name) ? [full] : [];
  });
}

describe('built extension bundle', () => {
  const bundlePath = path.resolve(__dirname, '../dist/extension.js');
  const srcDir = path.resolve(__dirname, '../src');

  it('loads without throwing and exports activate/deactivate', () => {
    if (!fs.existsSync(bundlePath)) {
      throw new Error(
        `dist/extension.js not found at "${bundlePath}". This test loads the already-built ` +
          'bundle, it does not build it - run "npm run build" (or "npm run compile") first.'
      );
    }

    // Stub out the `vscode` module so the bundle can be require()'d outside of a real
    // Extension Host, the same trick VS Code's own test runner does not give us for free
    // in a plain Vitest process.
    const moduleWithLoad = Module as unknown as {
      _load: (request: string, ...rest: unknown[]) => unknown;
    };
    const originalLoad = moduleWithLoad._load;
    moduleWithLoad._load = function (request: string, ...rest: unknown[]): unknown {
      if (request === 'vscode') {
        // Only what the bundle touches while it is being loaded. EventEmitter
        // is here because a static field constructs one at module load - the
        // real API has it, but the stub has to as well or the load fails for a
        // reason that has nothing to do with the extension.
        return {
          window: {},
          commands: {},
          Uri: { joinPath: () => ({}) },
          workspace: {},
          EventEmitter: class {
            event = () => ({ dispose() {} });
            fire() {}
            dispose() {}
          },
        };
      }
      return originalLoad.apply(this, [request, ...rest]);
    };

    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const ext = require(bundlePath);
      expect(typeof ext.activate).toBe('function');
      expect(typeof ext.deactivate).toBe('function');
    } finally {
      moduleWithLoad._load = originalLoad;
    }
  });

  // The test above proves a bundle loads. It does not prove it is THIS bundle: `npm test`
  // never rebuilds dist/ (only `npm run build` does, and `npm run verify` rebuilds the
  // webview alone), so a host-side change under src/ can sit uncompiled while the suite
  // goes green against a bundle several commits old. VS Code loads dist/extension.js out
  // of the symlinked tree, so that is also exactly what the owner is looking at in his
  // second window - green tests beside a panel running yesterday's code.
  //
  // No tolerance, deliberately. A build reads src/ and then writes dist/, so a fresh
  // bundle is always strictly newer and any slack here is slack that hides a real stale
  // build. The tempting reason to allow some - a checkout or a branch switch stamps src/
  // mtimes to now without touching dist/ - is not a false positive on inspection: after
  // one, dist/ was genuinely built from different sources and does need rebuilding. The
  // fix in both cases is the same command, so both should say so.
  it('was built after the sources it is built from', () => {
    if (!fs.existsSync(bundlePath)) {
      throw new Error(
        `dist/extension.js not found at "${bundlePath}" - run "npm run build". ` +
          'This test compares mtimes, it does not build.'
      );
    }

    const builtAt = fs.statSync(bundlePath).mtimeMs;
    const newest = sourceFiles(srcDir)
      .map((file) => ({ file, mtime: fs.statSync(file).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime)[0];

    if (newest && newest.mtime > builtAt) {
      throw new Error(
        `dist/extension.js is stale: ${path.relative(path.dirname(srcDir), newest.file)} ` +
          `is ${describeSpan(newest.mtime - builtAt)} newer than the bundle - run "npm run build".`
      );
    }

    expect(newest?.mtime ?? 0).toBeLessThanOrEqual(builtAt);
  });
});

// The host half above is the less dangerous of the two. `npm run build` also runs vite over
// webview-ui/ into webview-dist/, and `npm run verify` rebuilds ONLY that half - so the two
// bundles go stale independently and for different reasons. This is the half the owner is
// actually looking at: the panel is drawn from webview-dist/assets, so a stale webview bundle
// is a change he cannot see while the suite says it shipped.
describe('built webview bundle', () => {
  const webviewDir = path.resolve(__dirname, '../webview-ui/src');
  // Both, because they are written by the same vite run but a CSS-only change touches one and
  // a TSX-only change touches the other, and either being older than its sources is stale.
  const outputs = ['assets/index.js', 'assets/index.css'].map((name) =>
    path.resolve(__dirname, '../webview-dist', name)
  );

  // VS Code loads the panel as `index.js?v=<build>` (`webviewHtml.ts`). A chunk
  // importing `../index.js` names another URL, so the browser would run the panel
  // a second time over the first and leave the tab blank at the first diagram.
  it('has no chunk that imports the panel itself', () => {
    const assets = path.resolve(__dirname, '../webview-dist/assets');
    const chunks = fs
      .readdirSync(assets, { recursive: true, encoding: 'utf8' })
      .filter((name) => name.endsWith('.js') && name !== 'index.js');
    expect(chunks.length).toBeGreaterThan(0);
    expect(
      chunks.filter((name) => /["'`]\.{1,2}\/index\.js["'`]/.test(fs.readFileSync(path.join(assets, name), 'utf8')))
    ).toEqual([]);
  });

  it('was built after the sources it is built from', () => {
    for (const output of outputs) {
      if (!fs.existsSync(output)) {
        throw new Error(
          `${path.basename(output)} not found at "${output}" - run "npm run build". ` +
            'Without it the panel renders blank.'
        );
      }
    }

    // .css is in the list because main.css is 3086 lines and is the file most likely to be
    // edited alone, which is exactly the edit a .ts/.tsx-only walk would miss.
    const newest = sourceFiles(webviewDir, /\.(ts|tsx|css)$/)
      .map((file) => ({ file, mtime: fs.statSync(file).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime)[0];
    const builtAt = Math.min(...outputs.map((output) => fs.statSync(output).mtimeMs));

    if (newest && newest.mtime > builtAt) {
      throw new Error(
        `webview-dist is stale: ${path.relative(path.dirname(path.dirname(webviewDir)), newest.file)} ` +
          `is ${describeSpan(newest.mtime - builtAt)} newer than the bundle - run "npm run build".`
      );
    }

    expect(newest?.mtime ?? 0).toBeLessThanOrEqual(builtAt);
  });
});
