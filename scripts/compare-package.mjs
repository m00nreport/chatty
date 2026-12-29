/**
 * Is what the stores give people built from this source?
 *
 *   npm run package
 *   node scripts/compare-package.mjs claude-code-companion-vscode-<version>.vsix
 *
 * Downloads that version from the Marketplace and from Open VSX and compares
 * every file in it with the one just built. The programs have to match byte for
 * byte. In the few files that are only text, such as the README, line endings
 * are left out, since those depend on the system that packed them.
 *
 * GitHub runs this for every version (.github/workflows/package.yml).
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';

/** The files of a VSIX, which is a zip, by name. */
export function filesIn(zip) {
  const end = zip.lastIndexOf(Buffer.from('PK\u0005\u0006', 'latin1'));
  if (end === -1) {
    throw new Error('not a VSIX');
  }
  const files = new Map();
  let at = zip.readUInt32LE(end + 16);
  for (let left = zip.readUInt16LE(end + 10); left > 0; left -= 1) {
    const [method, size, nameLength, extra, comment, header] = [
      zip.readUInt16LE(at + 10),
      zip.readUInt32LE(at + 20),
      zip.readUInt16LE(at + 28),
      zip.readUInt16LE(at + 30),
      zip.readUInt16LE(at + 32),
      zip.readUInt32LE(at + 42),
    ];
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength);
    const start = header + 30 + zip.readUInt16LE(header + 26) + zip.readUInt16LE(header + 28);
    const packed = zip.subarray(start, start + size);
    if (files.has(name)) {
      throw new Error(`${name} is in there twice`);
    }
    files.set(name, method === 0 ? packed : inflateRawSync(packed));
    at += 46 + nameLength + extra + comment;
  }
  return files;
}

const TEXT = /(?:\.(?:md|json|html|txt|xml|vsixmanifest)|\/LICENSE)$/;

/** What one package has that the other has not, or has otherwise. Empty when they are the same. */
export function differences(built, published) {
  const same = (name) =>
    TEXT.test(name)
      ? built.get(name).toString('utf8').replace(/\r/g, '') === published.get(name).toString('utf8').replace(/\r/g, '')
      : built.get(name).equals(published.get(name));
  return [...new Set([...built.keys(), ...published.keys()])].flatMap((name) => {
    if (!published.has(name)) {
      return [`${name} is in the source's package only`];
    }
    if (!built.has(name)) {
      return [`${name} is in the published package only`];
    }
    return same(name) ? [] : [`${name} is not the same`];
  });
}

const STORES = {
  'the Marketplace': ({ publisher, name, version }) =>
    `https://marketplace.visualstudio.com/_apis/public/gallery/publishers/${publisher}/vsextensions/${name}/${version}/vspackage`,
  'Open VSX': ({ publisher, name, version }) =>
    `https://open-vsx.org/api/${publisher}/${name}/${version}/file/${publisher}.${name}-${version}.vsix`,
};

async function main() {
  const file = process.argv[2];
  if (!file) {
    throw new Error('Name the package to compare: node scripts/compare-package.mjs <file.vsix>');
  }
  const built = filesIn(readFileSync(file));
  const manifest = JSON.parse(built.get('extension/package.json').toString('utf8'));
  let wrong = 0;
  for (const [store, address] of Object.entries(STORES)) {
    const answer = await fetch(address(manifest));
    if (!answer.ok) {
      console.log(`${store}: no ${manifest.version} there (${answer.status})`);
      wrong += 1;
      continue;
    }
    const bytes = Buffer.from(await answer.arrayBuffer());
    const found = differences(built, filesIn(bytes));
    console.log(`${store}: ${manifest.version}, ${built.size} files, ${found.length === 0 ? 'built from this source' : 'NOT built from this source'}`);
    console.log(`  sha256 ${createHash('sha256').update(bytes).digest('hex')}`);
    found.forEach((what) => console.log(`  ${what}`));
    wrong += found.length;
  }
  process.exitCode = wrong === 0 ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
