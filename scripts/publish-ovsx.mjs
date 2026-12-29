/**
 * Publish the VSIX that `npm run package` already built to Open VSX.
 *
 *   npm run package
 *   npm run publish:ovsx
 *   npm run publish:ovsx some.vsix     that one, whatever is built here now
 *
 * **Why a second store at all.** Open VSX is the registry Cursor, Windsurf,
 * VSCodium and every other non-Microsoft build of VS Code read; they have no
 * access to the Visual Studio Marketplace.
 *
 * **The same artifact, not a second build.** This publishes the exact `.vsix`
 * vsce produced, so the two stores cannot drift. It does not repackage, which
 * also means `.vscodeignore`'s allowlist still governs what a stranger gets.
 * The README's screenshots are already absolute raw.githubusercontent.com URLs
 * (see CLAUDE.md, "Git here"), so they render here too with no --baseImagesUrl.
 *
 * **The token is read from the environment and never passed on argv.**
 * Measured rather than assumed: with nothing set, `ovsx verify-pat` opens an
 * interactive prompt; with `OVSX_PAT=dummy` it answers "Invalid access token"
 * without prompting, so the CLI does read the variable. Keeping it out of the
 * argument list keeps it out of the process list and out of shell history.
 *
 * Set it for one command rather than exporting it into the session:
 *
 *   OVSX_PAT=... npm run publish:ovsx           # bash, zsh
 *   $env:OVSX_PAT='...'; npm run publish:ovsx   # PowerShell
 *
 * **Before the first publish ever succeeds, three things are the owner's**,
 * and none of them can be done from here. An Eclipse Foundation account, with
 * the Open VSX Publisher Agreement signed under it. Then the namespace, which
 * did not exist when this was written (`GET /api/m00nreport` was a 404):
 *
 *   npx ovsx create-namespace m00nreport
 *
 * And a token from the Open VSX profile page, which is what OVSX_PAT holds.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const { name, version, publisher } = manifest;

// A package named on the command line is the one that is meant, whatever has
// been built here since: the one the other store has, once somebody is already
// working on the next version.
const [named] = process.argv.slice(2);
const vsix = named ? path.resolve(named) : path.join(root, `${name}-${version}.vsix`);
if (!existsSync(vsix)) {
  console.error(`No package at ${vsix}`);
  console.error('Run `npm run package` first - this publishes that artifact, it does not build one.');
  process.exit(1);
}

// Matching the version in the filename is not enough. A fix committed after
// packaging leaves a .vsix carrying the right number and the wrong bits, and
// the store will not accept a re-upload of a version it already has - so the
// mistake is only fixable by burning a version. CLAUDE.md warns twice that
// dist/ is the easy thing to leave stale; this is the check for it.
const built = named ? Infinity : statSync(vsix).mtimeMs;
const stale = ['dist/extension.js', 'webview-dist/assets/index.js', 'webview-dist/assets/index.css']
  .map((relative) => path.join(root, relative))
  .filter((file) => existsSync(file) && statSync(file).mtimeMs > built);
if (stale.length > 0) {
  console.error(`${path.basename(vsix)} is older than the build it is supposed to contain:`);
  for (const file of stale) {
    console.error(`  ${path.relative(root, file)}`);
  }
  console.error('Run `npm run package` again before publishing.');
  process.exit(1);
}

// `.env` is read only when the variable is not already set, so an explicit
// `OVSX_PAT=... npm run publish:ovsx` still wins. The file is gitignored and
// exists so the token is not re-typed at every release. Deliberately not a
// dependency: one KEY=VALUE per line, no quoting rules, no export syntax.
if (!process.env.OVSX_PAT && existsSync(path.join(root, '.env'))) {
  for (const line of readFileSync(path.join(root, '.env'), 'utf8').split(/\r?\n/)) {
    const at = line.indexOf('=');
    if (at > 0 && !line.startsWith('#')) {
      process.env[line.slice(0, at).trim()] ??= line.slice(at + 1).trim();
    }
  }
}

if (!process.env.OVSX_PAT) {
  console.error('OVSX_PAT is not set, and without it ovsx stops on an interactive prompt.');
  console.error('Get a token from https://open-vsx.org/user-settings/tokens and put it in');
  console.error('.env as  OVSX_PAT=...  (gitignored), or pass it for this one command.');
  process.exit(1);
}

// A 404 here is the confusing failure this check exists to name: publishing
// into a namespace nobody has claimed fails deep inside ovsx.
const namespace = await fetch(`https://open-vsx.org/api/${publisher}`);
if (namespace.status === 404) {
  console.error(`The namespace "${publisher}" does not exist on Open VSX yet.`);
  console.error(`Claim it once with:  npx ovsx create-namespace ${publisher}`);
  console.error('That needs an Eclipse Foundation account with the Publisher Agreement signed.');
  process.exit(1);
}

console.log(`Publishing ${path.basename(vsix)} to Open VSX as ${publisher}...`);

// `--skip-duplicate` so re-running after a half-finished release is safe
// rather than an error. `shell: true` is what `scripts/dev.mjs` uses too, and
// is what makes an npm-installed shim runnable on Windows as well as the Mac.
//
// Synchronous because nothing here runs alongside the child: stdio is already
// inherited, and the script's only remaining job is to report where it landed.
//
// The copy in the lock file, never one fetched now: this process holds the
// token, and "whatever npm serves today" is somebody else's code running with it.
const { status } = spawnSync('npx', ['--no', 'ovsx', 'publish', vsix, '--skip-duplicate'], {
  cwd: root,
  stdio: 'inherit',
  shell: true,
});
if (status === 0) {
  console.log(`\nDone: https://open-vsx.org/extension/${publisher}/${name}`);
}
process.exit(status ?? 1);
