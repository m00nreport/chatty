const esbuild = require('esbuild');
const fs = require('fs');
const path = require('path');

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');

// The microphone module, whole and unchanged, beside the bundle. The package is
// built without node_modules, and this one cannot be bundled: it loads a native
// library by a path relative to its own files. Its Raspberry Pi builds stay out.
// Its licence, Apache-2.0, asks for a copy beside it and the npm package has
// none, so that comes from its repository through `licenses/`.
//
// A file already there with the same bytes is left alone. Windows will not
// overwrite a library that is loaded, and the owner's development window has it
// loaded whenever its microphone has been used. What an older version left
// behind goes: the whole folder is packaged.
function copyRecorder() {
  const from = path.join(__dirname, 'node_modules', '@picovoice', 'pvrecorder-node');
  const to = path.join(__dirname, 'dist', 'pvrecorder');
  const wanted = /^(package\.json|dist\/[^/]+\.js|lib\/(windows|mac|linux)\/.+\.node)$/;
  const kept = new Set();
  const copy = (source, name) => {
    const target = path.join(to, name);
    kept.add(target);
    const bytes = fs.readFileSync(source);
    if (!fs.existsSync(target) || !fs.readFileSync(target).equals(bytes)) {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, bytes);
    }
  };
  for (const name of fs.readdirSync(from, { recursive: true })) {
    if (wanted.test(name.replaceAll('\\', '/'))) {
      copy(path.join(from, name), name);
    }
  }
  copy(path.join(__dirname, 'licenses', 'pvrecorder.txt'), 'LICENSE');
  for (const entry of fs.readdirSync(to, { recursive: true, withFileTypes: true })) {
    const file = path.join(entry.parentPath, entry.name);
    if (entry.isFile() && !kept.has(file)) {
      fs.rmSync(file);
    }
  }
}

/** The two bundles of the extension host. `scripts/third-party-notices.mjs` asks what is in them. */
const entryPoints = { extension: 'src/extension.ts', micWorker: 'src/dictation/micWorker.ts' };

async function main() {
  copyRecorder();
  const ctx = await esbuild.context({
    entryPoints,
    bundle: true,
    format: 'cjs',
    minify: production,
    sourcemap: !production,
    platform: 'node',
    outdir: 'dist',
    external: ['vscode'],
    logLevel: 'info',
    // The SDK is ESM-only and its top-level code calls createRequire(import.meta.url).
    // esbuild rewrites import.meta to an empty object when bundling to CJS, which turns
    // that call into createRequire(undefined) and throws during module evaluation - before
    // `require('vscode')` even runs. Redirect import.meta.url to a real file:// URL built
    // from CJS's own __filename instead.
    define: { 'import.meta.url': '__importMetaUrl' },
    banner: { js: "const __importMetaUrl = require('url').pathToFileURL(__filename).href;" },
  });

  if (watch) {
    await ctx.watch();
  } else {
    await ctx.rebuild();
    await ctx.dispose();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}

module.exports = { entryPoints };
