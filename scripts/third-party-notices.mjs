/**
 * THIRD-PARTY-NOTICES.txt: the packages that end up inside the extension, and
 * the licence each one asks to have passed on.
 *
 *   npm run notices
 *
 * Asked of the two bundlers rather than read off the lock file: most of what
 * is installed here only builds and tests the extension, and a notice for a
 * package nobody receives is a claim that is not true. Run it after adding,
 * removing or updating a dependency; `test/thirdPartyNotices.test.ts` fails
 * when the file has fallen behind.
 */
import { build as bundleHost } from 'esbuild';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build as bundleWebview } from 'vite';
import host from '../esbuild.js';

const { entryPoints } = host;

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

/** The folder of the package a bundled file came from, or undefined for our own. */
function packageFolder(file) {
  const parts = /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(path.resolve(root, file).replaceAll('\\', '/'));
  return parts?.[1];
}

async function bundledFiles() {
  const host = await bundleHost({
    absWorkingDir: root,
    entryPoints,
    outdir: 'dist',
    bundle: true,
    write: false,
    metafile: true,
    platform: 'node',
    external: ['vscode'],
    logLevel: 'error',
  });
  const webview = await bundleWebview({
    configFile: path.join(root, 'vite.config.mts'),
    root: path.join(root, 'webview-ui'),
    logLevel: 'error',
    build: { write: false },
  });
  return [
    // Only what is left after tree shaking.
    ...Object.values(host.metafile.outputs).flatMap(({ inputs }) =>
      Object.entries(inputs).flatMap(([file, { bytesInOutput }]) => (bytesInOutput > 0 ? [file] : []))
    ),
    ...[webview].flat().flatMap(({ output }) => output.flatMap((chunk) => chunk.moduleIds ?? [])),
  ];
}

/** The licence texts a package ships, or a line saying it ships none. */
function licenceOf(folder, manifest) {
  const files = readdirSync(folder).filter((name) => /^(licen[cs]e|copying|notice)/i.test(name));
  if (files.length > 0) {
    return files.map((name) => readFileSync(path.join(folder, name), 'utf8').replaceAll('\r\n', '\n').trim()).join('\n\n');
  }
  const author = typeof manifest.author === 'string' ? manifest.author : manifest.author?.name;
  return `The package carries no licence file. Its manifest says: ${manifest.license}${author ? `, by ${author}` : ''}.`;
}

// Loaded beside the bundle rather than inside it, so no bundler names it, and
// its npm package has no licence file: `esbuild.js`.
const recorder = path.join(root, 'node_modules', '@picovoice', 'pvrecorder-node').replaceAll('\\', '/');

const folders = new Set([recorder, ...(await bundledFiles()).map(packageFolder).filter(Boolean)]);
/** Packages by the exact licence text they share: a family published together says it once. */
const byText = new Map();
for (const folder of folders) {
  const manifest = JSON.parse(readFileSync(path.join(folder, 'package.json'), 'utf8'));
  const text =
    folder === recorder ? readFileSync(path.join(root, 'licenses', 'pvrecorder.txt'), 'utf8').replaceAll('\r\n', '\n').trim() : licenceOf(folder, manifest);
  const names = byText.get(text) ?? [];
  names.push(`${manifest.name} ${manifest.version} (${manifest.license})`);
  byText.set(text, names);
}

const rule = '-'.repeat(78);
const sections = [...byText]
  .map(([text, names]) => ({ names: [...new Set(names)].sort(), text }))
  .sort((a, b) => (a.names[0] < b.names[0] ? -1 : 1));
const out = path.join(root, 'THIRD-PARTY-NOTICES.txt');
writeFileSync(
  out,
  [
    'Chatty Powered by Claude includes the packages below. Each stays under its own',
    "licence. Chatty's own licence, MIT, is in LICENSE and covers none of them.",
    '',
    'Written by `npm run notices`. Do not edit by hand.',
    '',
    ...sections.flatMap(({ names, text }) => [rule, ...names, '', text, '']),
  ].join('\n')
);
const missing = sections.filter(({ text }) => text.startsWith('The package carries no licence file'));
console.log(`wrote ${path.basename(out)}: ${folders.size} packages, ${sections.length} licence texts`);
for (const { names } of missing) {
  console.log(`  no licence file: ${names.join(', ')}`);
}
