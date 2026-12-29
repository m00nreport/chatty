/**
 * Is what the stores give people built from this source?
 *
 *   npm run package
 *   node scripts/compare-package.mjs claude-code-companion-vscode-<version>.vsix
 *
 * Downloads that version from the Marketplace and from Open VSX, for every
 * system it is there for, and compares each file with the one just built. With
 * `--newest` it also has to be the version the stores give people now.
 *
 * The programs have to match byte for byte. In the few files that are only text,
 * such as the README, line endings are left out, since those depend on the
 * system that packed them.
 *
 * GitHub runs this for every version (.github/workflows/package.yml).
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';

/**
 * The files of a VSIX, which is a zip, by name.
 *
 * Read strictly, because two programs can read a careless zip as two different
 * sets of files, and then what was compared is not what gets installed. So there
 * is one index, at the very end; the files stand one after another with nothing
 * between them; and each is called the same in the index and in its place.
 */
export function filesIn(zip) {
  const refuse = (why) => {
    throw new Error(`not a VSIX as vsce packs one: ${why}`);
  };
  const end = zip.length - 22;
  if (end < 0 || zip.readUInt32LE(end) !== 0x06054b50 || zip.readUInt16LE(end + 20) !== 0) {
    refuse('its index is not at the end');
  }
  const count = zip.readUInt16LE(end + 10);
  const index = zip.readUInt32LE(end + 16);
  const files = new Map();
  const places = [];
  let at = index;
  for (let left = count; left > 0; left -= 1) {
    if (at + 46 > end || zip.readUInt32LE(at) !== 0x02014b50) {
      refuse('its index is broken');
    }
    const [flags, method, size, length] = [zip.readUInt16LE(at + 8), zip.readUInt16LE(at + 10), zip.readUInt32LE(at + 20), zip.readUInt32LE(at + 24)];
    const nameLength = zip.readUInt16LE(at + 28);
    const header = zip.readUInt32LE(at + 42);
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength);
    if (header + 30 > index || zip.readUInt32LE(header) !== 0x04034b50 || (method !== 0 && method !== 8)) {
      refuse(`${name} cannot be read`);
    }
    // An extra field can give a file a second name, and vsce writes none.
    if (zip.readUInt16LE(at + 30) !== 0 || zip.readUInt16LE(at + 32) !== 0 || zip.readUInt16LE(header + 28) !== 0) {
      refuse(`${name} carries more than itself`);
    }
    const start = header + 30 + zip.readUInt16LE(header + 26);
    if (zip.toString('utf8', header + 30, header + 30 + zip.readUInt16LE(header + 26)) !== name || zip.readUInt16LE(header + 8) !== method) {
      refuse(`${name} is called something else in its place`);
    }
    if ([...files.keys()].some((other) => other.toLowerCase() === name.toLowerCase())) {
      refuse(`${name} is in there twice`);
    }
    const packed = zip.subarray(start, start + size);
    const bytes = method === 0 ? packed : inflateRawSync(packed);
    if (bytes.length !== length) {
      refuse(`${name} is not as long as it says`);
    }
    files.set(name, bytes);
    // Its size follows a file that was packed before its size was known.
    const after = flags & 8 ? (zip.readUInt32LE(start + size) === 0x08074b50 ? 16 : 12) : 0;
    places.push([header, start + size + after]);
    at += 46 + nameLength;
  }
  places.sort(([one], [other]) => one - other);
  if (at !== end || places.some(([from], order) => from !== (order === 0 ? 0 : places[order - 1][1])) || places.at(-1)?.[1] !== index) {
    refuse('something stands between its files');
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

const json = async (address, options) => {
  const answer = await fetch(address, options);
  if (!answer.ok) {
    throw new Error(`${address} answered ${answer.status}`);
  }
  return answer.json();
};

/** Each store: its newest version, and where every package of one version is. A version can have one for each system. */
const STORES = {
  'the Marketplace': async ({ publisher, name, version }) => {
    const found = await json('https://marketplace.visualstudio.com/_apis/public/gallery/extensionquery', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json;api-version=3.0-preview.1' },
      // 7 is a search by full name, and 1 asks for the versions.
      body: JSON.stringify({ filters: [{ criteria: [{ filterType: 7, value: `${publisher}.${name}` }] }], flags: 1 }),
    });
    const versions = found.results[0]?.extensions[0]?.versions ?? [];
    return {
      newest: versions[0]?.version,
      packages: versions
        .filter((one) => one.version === version)
        .map(({ targetPlatform }) => [
          targetPlatform ?? 'universal',
          `https://marketplace.visualstudio.com/_apis/public/gallery/publishers/${publisher}/vsextensions/${name}/${version}/vspackage${targetPlatform ? `?targetPlatform=${targetPlatform}` : ''}`,
        ]),
    };
  },
  'Open VSX': async ({ publisher, name, version }) => {
    const about = `https://open-vsx.org/api/${publisher}/${name}`;
    const { version: newest } = await json(about);
    const { downloads } = await json(`${about}/${version}`).catch(() => ({ downloads: {} }));
    return { newest, packages: Object.entries(downloads) };
  },
};

async function main() {
  const [file, option] = process.argv.slice(2);
  if (!file || (option !== undefined && option !== '--newest')) {
    throw new Error('Name the package to compare: node scripts/compare-package.mjs <file.vsix> [--newest]');
  }
  const built = filesIn(readFileSync(file));
  const manifest = JSON.parse(built.get('extension/package.json').toString('utf8'));
  let wrong = 0;
  const fault = (line) => {
    console.log(`  ${line}`);
    wrong += 1;
  };
  for (const [store, look] of Object.entries(STORES)) {
    const { newest, packages } = await look(manifest);
    console.log(`${store}, ${manifest.version}`);
    if (option === '--newest' && newest !== manifest.version) {
      fault(`gives people ${newest}, and this is not that version`);
    }
    if (packages.length === 0) {
      fault('does not have it');
    }
    for (const [system, address] of packages) {
      const answer = await fetch(address);
      if (!answer.ok) {
        fault(`${system}: could not be downloaded (${answer.status})`);
        continue;
      }
      const bytes = Buffer.from(await answer.arrayBuffer());
      const found = differences(built, filesIn(bytes));
      console.log(`  ${system}: ${built.size} files, ${found.length === 0 ? 'built from this source' : 'NOT built from this source'}`);
      console.log(`  sha256 ${createHash('sha256').update(bytes).digest('hex')}`);
      found.forEach(fault);
    }
  }
  process.exitCode = wrong === 0 ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
