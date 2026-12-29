/**
 * The copy of this repository that strangers read: github.com/m00nreport/chatty.
 *
 *   npm run export:public                 replace the public checkout beside this
 *                                         one with what HEAD holds
 *
 *   node scripts/export-public.mjs
 *     --to <folder>                       into an empty folder, for a trial
 *     --from <commit>                     something other than HEAD
 *     --no-check                          skip the install, build and tests
 *
 * Options go to `node`, not to `npm run`: npm in PowerShell takes `--to` for
 * itself, and a trial once landed in the public checkout that way (2026-12-28).
 * So an argument this does not know stops it.
 *
 * It reads a commit, never the working tree, copies only what `GOES` names, and
 * stops before writing anything when the scan finds a secret, an address or a
 * machine's account name. Then it installs, builds and tests the copy the way a
 * stranger would.
 *
 * It never commits and never pushes. A pattern cannot recognise a private note
 * written as prose, so the added lines are read before anybody publishes them.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const PUBLIC_REPOSITORY = 'm00nreport/chatty';

/**
 * What goes, and nothing else does. A name ending in `/` takes everything under
 * that folder, new files too, which is why the run ends with a list of the ones
 * the public repository has not seen.
 */
export const GOES = [
  '.github/',
  '.gitignore',
  '.vscode/',
  '.vscodeignore',
  'CHANGELOG.md',
  'CONTRIBUTING.md',
  'DEVELOPING.md',
  'LICENSE',
  'README.md',
  'SECURITY.md',
  'THIRD-PARTY-NOTICES.txt',
  'esbuild.js',
  'licenses/',
  'media/icon-color.svg',
  'media/icon-dot.svg',
  'media/icon.png',
  'media/icon.svg',
  'package-lock.json',
  'package.json',
  'public/',
  'scripts/compare-package.mjs',
  'scripts/demo.mjs',
  'scripts/demoSettings.mjs',
  'scripts/dev.mjs',
  'scripts/export-public.mjs',
  'scripts/make-buttons.mjs',
  'scripts/make-icon.mjs',
  'scripts/make-promo.mjs',
  'scripts/previewServer.mjs',
  'scripts/promoFilms.mjs',
  'scripts/publish-ovsx.mjs',
  'scripts/scenarios.mjs',
  'scripts/shots.mjs',
  'scripts/themes.mjs',
  'scripts/third-party-notices.mjs',
  'scripts/verify-ui.mjs',
  'src/',
  'test/',
  'tsconfig.json',
  'tsconfig.webview.json',
  'vite.config.mts',
  'vitest.config.mts',
  'webview-ui/',
];

export function goesPublic(file) {
  return GOES.some((name) => (name.endsWith('/') ? file.startsWith(name) : file === name));
}

/** Account names that belong to nobody. Any other one in a home folder's path is somebody's. */
const PLACEHOLDERS = new Set(['friend', 'me', 'o', 'someone', 'u', 'user', 'web']);

const HOMES = [
  // C:\Users\user, /Users/user, /home/user, and a drive as Git Bash and WSL
  // write it: /c/Users/user, separators doubled inside a string literal.
  /(?:[a-z]:[\\/]+|(?<![\w.~-])\/(?:(?:mnt\/)?[a-z]\/)?)(?:Users|home)[\\/]+([\w.-]+)/gi,
  // The same on another machine, or inside WSL: a share, then the home folder.
  /\\\\[\w.$-]+[\\/]+[\w.$-]+[\\/]+(?:Users|home)[\\/]+([\w.-]+)/gi,
  // The same as Claude Code names a project's folder: C--Users-user-work.
  /(?:\b[a-z]-|(?<![\w-]))-(?:Users|home)-([a-z0-9]+)/gi,
];

/** Addresses that belong to nobody, or to a robot. */
const FINE_ADDRESS = /@(?:[\w.-]+\.)?(?:example(?:\.(?:com|org|net))?|test|invalid)$|^(?:a@b\.co|noreply@anthropic\.com|git@github\.com)$/i;

// No `\b` in front of a prefix nothing else starts with: in a recorded
// terminal's JSON the letter before a token is the n of an escaped line break.
const SECRETS = [
  ['an Anthropic key', /sk-ant-[\w-]{16,}/],
  ['an API key', /sk-(?:(?:proj|svcacct|admin|or-v1)-[\w-]{20,}|[A-Za-z0-9]{32,})/],
  ['a live key', /(?:sk|rk|pk)_live_\w{16,}/],
  ['a GitLab or Hugging Face token', /glpat-[\w-]{16,}|hf_[A-Za-z0-9]{30,}/],
  ['a GitHub token', /(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{30,})/],
  ['an npm token', /npm_[A-Za-z0-9]{30,}/],
  ['an Open VSX token', /ovsxat_[\w-]{20,}/],
  ['a Slack token', /xox[abprs]-[\w-]{10,}/],
  ['an AWS key', /AKIA[0-9A-Z]{16}/],
  ['a Google key', /AIza[\w-]{30,}/],
  ['a signed token', /eyJ[\w-]{10,}\.eyJ[\w-]{10,}\./],
  ['a private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  // Deepgram's keys are 40 hex digits; 32 and 64 are the other usual lengths.
  ['a hex key', /(?<![0-9a-f])(?:[0-9a-f]{32}|[0-9a-f]{40}|[0-9a-f]{64})(?![0-9a-f])/i],
  ['a value named as a secret', /(?:token|api[_-]?key|secret|password|bearer)["']?\s*[:= ]\s*["']?(?=[\w-]*\d)[\w-]{24,}/i],
  // The ids of real sessions and devices on claude.ai. A made-up one says so.
  ['a claude.ai id', /(?:cse|env|session)_01(?!Example)[A-Za-z0-9]{16,}/],
  ['the id of a recorded request', /(?:req|msg|toolu)_01[A-Za-z0-9]{20,}/],
];

/** The names of a PNG's chunks, in order. Nothing for any other file. */
function pngChunks(bytes) {
  const names = [];
  if (bytes.length > 8 && bytes.readUInt32BE(0) === 0x89504e47) {
    for (let at = 8; at + 8 <= bytes.length; at += bytes.readUInt32BE(at) + 12) {
      names.push(bytes.toString('latin1', at + 4, at + 8));
    }
  }
  return names;
}

/**
 * What a GIF says in words: its comments and the other blocks beside the
 * pictures, and anything after its end. The pictures are left out. They are
 * compressed, so any run of characters turns up in them sooner or later: one in
 * 14 MB read as an address when this was measured, 2026-12-28.
 *
 * A file that does not read as one comes back whole.
 */
function gifWords(bytes) {
  const table = (flags) => (flags & 0x80 ? 3 << ((flags & 7) + 1) : 0);
  const words = [];
  let at = 13 + table(bytes[10]);
  const blocks = (keep) => {
    while (bytes[at] > 0) {
      if (keep) {
        words.push(bytes.toString('latin1', at + 1, at + 1 + bytes[at]));
      }
      at += bytes[at] + 1;
    }
    at += 1;
  };
  while (at < bytes.length) {
    const kind = bytes[at];
    if (kind === 0x21) {
      at += 2;
      blocks(true);
      words.push('\n');
    } else if (kind === 0x2c) {
      at += 11 + table(bytes[at + 9]);
      blocks(false);
    } else if (kind === 0x3b) {
      return words.join('') + bytes.toString('latin1', at + 1);
    } else {
      break;
    }
  }
  return bytes.toString('latin1');
}

/** A line, and the line as whoever reads it sees it: colours out, %5C and \\n taken back to what they stand for. */
function readings(line) {
  const plain = line
    // A colour, whole: its last letter would stand in front of a path.
    .replace(/(?:\u001b|\\u001b|\\x1b)\[[0-9;?]*[a-z]/gi, ' ')
    .replace(/\\[nrt]/g, ' ')
    // Run by run, so that a lone % elsewhere on the line spoils nothing.
    .replace(/(?:%[0-9a-f]{2})+/gi, (run) => {
      try {
        return decodeURIComponent(run);
      } catch {
        return run;
      }
    });
  return plain === line ? [line] : [line, plain];
}

/**
 * A file as text to scan. A PNG is read byte for byte, since its metadata can
 * carry words too, and a GIF without its pictures; anything else that is not
 * text has no business here.
 */
export function readable(file, bytes) {
  if (/\.(?:png|gif)$/.test(file)) {
    for (const chunk of pngChunks(bytes)) {
      if (/^(?:zTXt|iTXt|eXIf)$/.test(chunk)) {
        throw new Error(`${file} carries metadata this cannot read (${chunk}). Save it again without. Nothing was written.`);
      }
    }
    return /^GIF8[79]a/.test(bytes.toString('latin1', 0, 6)) ? gifWords(bytes) : bytes.toString('latin1');
  }
  if (bytes.includes(0)) {
    throw new Error(`${file} is neither text nor a picture, so it cannot be scanned. Nothing was written.`);
  }
  return bytes.toString('utf8');
}

/** What is wrong with one file, as lines to print. Empty when nothing is. */
export function scanFile(file, text) {
  // Its own name is line 0: a folder can be called after a customer's account.
  const lines = [`/${file}`, ...text.split('\n')];
  return [...new Set(lines.flatMap((line, index) => readings(line).flatMap((reading) => scanLine(file, `${file}:${index}`, reading))))];
}

function scanLine(file, at, whole) {
  // A workflow names the exact commit of what it runs, which is as long as a key.
  const line = file.startsWith('.github/workflows/') ? whole.replace(/(uses: [\w./-]+@)[0-9a-f]{40}\b/, '$1') : whole;
  // The lock file is nothing but hashes, and the licences name their authors,
  // which is what they are there for.
  const secrets = file === 'package-lock.json' ? [] : SECRETS.filter(([, pattern]) => pattern.test(line)).map(([what]) => what);
  const addresses =
    file === 'THIRD-PARTY-NOTICES.txt'
      ? []
      : [...line.matchAll(/[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}\b/gi)]
          .filter(([address]) => !FINE_ADDRESS.test(address))
          .map(([address]) => `an address: ${address}`);
  const accounts = HOMES.flatMap((pattern) => [...line.matchAll(pattern)])
    .filter(([, account]) => !PLACEHOLDERS.has(account.toLowerCase()))
    .map(([, account]) => `an account name in a path: ${account}`);
  return [...secrets, ...addresses, ...accounts].map((what) => `${at} ${what}`);
}

/** The address a store page loads this repository's pictures from. */
const RAW = `https://raw.githubusercontent.com/${PUBLIC_REPOSITORY}/main/`;

/** Markdown links in the copy that lead to a file it does not have. A picture's whole address counts as one. */
export function brokenLinks(files) {
  const has = (target) => files.has(target) || [...files.keys()].some((name) => name.startsWith(`${target.replace(/\/$/, '')}/`));
  return [...files].flatMap(([file, text]) =>
    /^[^/]*\.md$|^\.github\/.*\.md$/.test(file)
      ? [...text.matchAll(/\]\(([^)\s]+)\)|\bsrc="([^"]+)"/g)]
          .map(([, link, picture]) => (link ?? picture).split('#')[0])
          .filter((link) => link !== '' && (link.startsWith(RAW) || !/^[a-z]+:/i.test(link)))
          .filter((link) => !has(link.startsWith(RAW) ? link.slice(RAW.length) : path.posix.normalize(path.posix.join(path.posix.dirname(file), link))))
          .map((link) => `${file} links to ${link}, which the copy does not have`)
      : []
  );
}

/** The options, or an error for anything that is not one of them. */
export function readArguments(args) {
  const options = { to: undefined, from: undefined, noCheck: false };
  for (let at = 0; at < args.length; at += 1) {
    const name = args[at];
    if (name === '--no-check') {
      options.noCheck = true;
    } else if ((name === '--to' || name === '--from') && args[at + 1] && !args[at + 1].startsWith('--')) {
      options[name.slice(2)] = args[(at += 1)];
    } else {
      throw new Error(`"${name}" is not understood. Pass options as: node scripts/export-public.mjs --to <folder>`);
    }
  }
  return options;
}

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const git = (args, cwd = ROOT) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 1 << 28 });

/** Every public file of a commit, as bytes. */
function filesOf(commit) {
  const names = git(['ls-tree', '-r', '-z', '--name-only', commit]).split('\0').filter(Boolean).filter(goesPublic);
  // One process for all of them: a `git show` each is five hundred processes.
  const out = execFileSync('git', ['cat-file', '--batch'], {
    cwd: ROOT,
    input: names.map((name) => `${commit}:${name}\n`).join(''),
    maxBuffer: 1 << 28,
  });
  const files = new Map();
  let at = 0;
  for (const name of names) {
    const end = out.indexOf(10, at);
    const size = Number(out.toString('utf8', at, end).split(' ')[2]);
    files.set(name, out.subarray(end + 1, end + 1 + size));
    at = end + 1 + size + 1;
  }
  return files;
}

function stop(message, lines = []) {
  console.error(message);
  for (const line of lines) {
    console.error(`  ${line}`);
  }
  process.exit(1);
}

/** Clear the public checkout of what the last export put there, or refuse to touch it. */
function clearCheckout(folder) {
  if (!existsSync(path.join(folder, '.git'))) {
    stop(`${folder} is not a git checkout. For a trial, name an empty folder with --to.`);
  }
  const remote = git(['remote', 'get-url', 'origin'], folder).trim();
  if (!new RegExp(`[:/]${PUBLIC_REPOSITORY}(?:\\.git)?$`).test(remote)) {
    stop(`${folder} belongs to ${remote}, not to ${PUBLIC_REPOSITORY}.`);
  }
  if (git(['status', '--porcelain'], folder).trim() !== '') {
    stop(`${folder} has changes that are not committed. Nothing was written.`);
  }
  for (const name of git(['ls-files', '-z'], folder).split('\0').filter(Boolean)) {
    rmSync(path.join(folder, name), { force: true });
  }
}

function run(command, cwd) {
  console.log(`\n> ${command}`);
  const { status } = spawnSync(command, { cwd, stdio: 'inherit', shell: true });
  if (status !== 0) {
    stop(`\n"${command}" failed in the copy. Do not publish it.`);
  }
}

function main() {
  const { to: trial, from, noCheck } = readArguments(process.argv.slice(2));
  const commit = git(['rev-parse', '--verify', `${from ?? 'HEAD'}^{commit}`]).trim();
  const folder = path.resolve(trial ?? path.join(ROOT, '..', 'claude-code-companion-public'));

  const files = filesOf(commit);
  const texts = new Map([...files].map(([name, bytes]) => [name, readable(name, bytes)]));
  const problems = [...[...texts].flatMap(([name, text]) => scanFile(name, text)), ...brokenLinks(texts)];
  if (problems.length > 0) {
    stop(`${problems.length} thing(s) that must not be published. Nothing was written.`, problems);
  }

  if (trial === undefined) {
    clearCheckout(folder);
  } else if (existsSync(folder) && readdirSync(folder).length > 0) {
    stop(`${folder} is not empty.`);
  }
  for (const [name, bytes] of files) {
    const target = path.join(folder, name);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, bytes);
  }
  console.log(`${files.size} files of ${commit.slice(0, 7)} written to ${folder}`);

  if (!noCheck) {
    run('npm ci --no-audit --no-fund', folder);
    run('npm run typecheck', folder);
    run('npm run build', folder);
    run('npm test', folder);
  }
  if (trial === undefined) {
    const unseen = git(['ls-files', '--others', '--exclude-standard'], folder).trim();
    console.log(`\n${git(['status', '--short'], folder)}`);
    console.log(`New to the public repository:\n${unseen || '(nothing)'}\n`);
    console.log('Nothing was committed and nothing was pushed. Read the added lines before anybody does either.');
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    stop(error instanceof Error ? error.message : String(error));
  }
}
