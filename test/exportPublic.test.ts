import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import * as path from 'node:path';
// @ts-expect-error - a plain script, with no types of its own
import { GOES, brokenLinks, goesPublic, readArguments, readable, scanFile } from '../scripts/export-public.mjs';

/**
 * What of this repository strangers get to read. A push there cannot be taken
 * back, so the rule is a list of what goes and the rest stays, and the files
 * that go are scanned: `scripts/export-public.mjs`.
 *
 * The bad examples are put together from pieces, or this file would be the one
 * the scan stops on.
 */
const root = path.join(__dirname, '..');

describe('what is copied', () => {
  it('leaves out our notes, our probes and anything nobody has named', () => {
    for (const file of ['CLAUDE.md', 'docs/TODO.md', '.claude/settings.json', '.env', 'scripts/probe-usage.mjs', 'notes.txt', 'srcs/a.ts', 'README.md.bak']) {
      expect(goesPublic(file), file).toBe(false);
    }
    for (const file of ['README.md', 'src/extension.ts', 'webview-ui/src/App.tsx', 'test/fixtures/terminal-chunks.json', 'public/icon.png']) {
      expect(goesPublic(file), file).toBe(true);
    }
  });

  it('names nothing that is not there', () => {
    expect((GOES as string[]).filter((name) => !existsSync(path.join(root, name)))).toEqual([]);
  });

  // A script the manifest runs and the copy does not have is a broken command
  // for every stranger who tries it.
  it('includes every script the manifest runs', () => {
    const { scripts } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as { scripts: Record<string, string> };
    const run = Object.values(scripts).flatMap((command) => command.match(/scripts\/[\w-]+\.mjs/g) ?? []);
    expect(run.length).toBeGreaterThan(5);
    expect(run.filter((file) => !goesPublic(file))).toEqual([]);
  });
});

// npm in PowerShell keeps `--to` and hands over only the folder. Ignored, that
// folder turned a trial into an export over the public checkout (2026-12-28).
describe('the options', () => {
  it('reads the ones it has', () => {
    expect(readArguments([])).toEqual({ to: undefined, from: undefined, noCheck: false });
    expect(readArguments(['--to', 'C:/temp/trial', '--no-check'])).toEqual({ to: 'C:/temp/trial', from: undefined, noCheck: true });
  });

  it.each([[['C:/temp/trial']], [['--to']], [['--to', '--no-check']], [['--dry-run']]])('refuses %j', (args) => {
    expect(() => readArguments(args)).toThrow('is not understood');
  });
});

describe('the scan', () => {
  const join = (...pieces: string[]) => pieces.join('');

  it.each([
    ['an Anthropic key', join('sk-', 'ant-', 'api03-abcdefghijklmnop')],
    ['a GitHub token', join('gh', 'p_', 'a1'.repeat(18))],
    ['a token right after an escaped line break', join('done\\n', 'gh', 'p_', 'a1'.repeat(18))],
    ['a key with dashes in it', join('sk-', 'proj-', 'ab-cd_ef-gh12-ij34-kl56')],
    ['a private key', join('-----BEGIN ', 'RSA PRIVATE KEY-----')],
    ['a hex key', '0f'.repeat(20)],
    ['a claude.ai id', join('session', '_01', 'aB3dE5gH7jK9mN1pQ3rS5t')],
    ['an address', join('somebody', '@', 'gmail.com')],
    ['an account on Windows', join('C:', '\\Users\\', 'jsmith\\work')],
    ['the same inside a string', join('C:', '\\\\Users\\\\', 'jsmith\\\\work')],
    ['an account on a Mac', join('/', 'Users/', 'jsmith/work')],
    ['an account on Linux', join('/', 'home/', 'jsmith/work')],
    ['an account in Git Bash', join('/c/', 'Users/', 'jsmith/work')],
    ['an account in WSL', join('/mnt/c/', 'Users/', 'jsmith/work')],
    ['an account in a project folder of Claude Code', join('C-', '-Users-', 'jsmith-work')],
    ['the same on a Mac', join('-Users', '-jsmith-work')],
    ['an account in a file address', join('file:///c%3A/', 'Users/', 'jsmith/work')],
    ['one with its separators escaped', join('C%3A%5C', 'Users%5C', 'jsmith%5Cwork')],
    ['an account on a share', join('\\\\wsl$\\Ubuntu\\', 'home\\', 'jsmith')],
    ['an escaped address', join('somebody', '%40', 'gmail.com')],
    ['an account right after a terminal colour', join('\\u001b[90m/', 'Users/', 'jsmith/work\\u001b[39m')],
    ['the same with the escape itself', join('\u001b[90m/', 'home/', 'jsmith/work')],
    ['an escaped path beside a lone %', join('100% C%3A%5C', 'Users%5C', 'jsmith%5Cx')],
    ['a hex key right after an escaped line break', join('done\\n', '0F'.repeat(20))],
    ['a value that says what it is', join('OVSX_', 'TOKEN=', 'a1b2c3d4-e5f6-a1b2-c3d4-e5f6')],
    ['the id of a recorded request', join('req', '_01', 'aB3dE5gH7jK9mN1pQ3rS5t')],
  ])('stops on %s', (_what, line) => {
    expect(scanFile('src/a.ts', `one\n${line}`)).toHaveLength(1);
    expect(scanFile('src/a.ts', `one\n${line}`)[0]).toMatch(/^src\/a\.ts:2 /);
  });

  it.each([
    'someone@example.com',
    'Co-Authored-By: Claude <noreply@anthropic.com>',
    'C:\\Users\\someone\\repo',
    '/home/user/repo',
    'https://example.com/home/page',
    'import x from "@anthropic-ai/claude-agent-sdk"',
    'commit f205d08',
  ])('lets through %s', (line) => {
    expect(scanFile('src/a.ts', line)).toEqual([]);
  });

  it('reads the name of a file too', () => {
    expect(scanFile(join('test/fixtures/', 'somebody', '@', 'gmail.com/a.ts'), '')).toHaveLength(1);
  });

  it('reads a picture too, and refuses what is neither text nor a picture', () => {
    const hidden = Buffer.from(join('\u0000tEXtAuthor\u0000', 'somebody', '@', 'gmail.com\u0000'), 'latin1');
    expect(scanFile('public/a.png', readable('public/a.png', hidden))).toHaveLength(1);
    expect(() => readable('test/fixtures/a.bin', hidden)).toThrow('cannot be scanned');
  });

  it('knows the commit a workflow pins from a key', () => {
    const commit = '3d3c42e5aac5ba80'.repeat(3).slice(0, 40);
    expect(scanFile('.github/workflows/a.yml', `- uses: actions/checkout@${commit} # v7`)).toEqual([]);
    expect(scanFile('.github/workflows/a.yml', `key: ${commit}`)).toHaveLength(1);
    expect(scanFile('src/a.ts', `uses: actions/checkout@${commit}`)).toHaveLength(1);
  });

  it('reads the words of a GIF and not its pictures', () => {
    const address = join('somebody', '@', 'gmail.com');
    const block = (text: string) => `${String.fromCharCode(text.length)}${text}\u0000`;
    const gif = (comment: string, picture: string, after = '') =>
      Buffer.from(`GIF89a\u0001\u0000\u0001\u0000\u0000\u0000\u0000!\u00fe${block(comment)},\u0000\u0000\u0000\u0000\u0001\u0000\u0001\u0000\u0000\u0002${block(picture)};${after}`, 'latin1');
    const found = (bytes: Buffer) => scanFile('public/a.gif', readable('public/a.gif', bytes));
    expect(found(gif('made here', address))).toEqual([]);
    expect(found(gif(address, 'x'))).toHaveLength(1);
    expect(found(gif('made here', 'x', address))).toHaveLength(1);
    expect(found(Buffer.concat([gif('', 'x').subarray(0, 16), Buffer.from(address)])), 'one that is broken off').toHaveLength(1);
  });

  it('finds a picture the README shows and the copy does not have', () => {
    const at = (name: string) => `https://raw.githubusercontent.com/m00nreport/chatty/main/public/${name}`;
    const files = new Map([['README.md', `![one](${at('one.gif')}) ![two](${at('two.gif')}) <img src="${at('three.png')}">`], ['public/one.gif', '']]);
    expect(brokenLinks(files)).toEqual(['two.gif', 'three.png'].map((name) => `README.md links to ${at(name)}, which the copy does not have`));
  });

  it('finds a link to a file that stays private', () => {
    const files = new Map([
      ['README.md', 'See [the notes](docs/TODO.md), [how](DEVELOPING.md#run-it), [a site](https://example.com) and [below](#here).'],
      ['DEVELOPING.md', ''],
    ]);
    expect(brokenLinks(files)).toEqual(['README.md links to docs/TODO.md, which the copy does not have']);
  });

  // Caught here, on the day it is written, rather than at the next release. A
  // copy with no git in it, such as a downloaded archive, has nothing to list.
  it.skipIf(!existsSync(path.join(root, '.git')))('finds nothing in what would go today', () => {
    const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' })
      .split('\0')
      .filter((file) => file !== '' && goesPublic(file) && existsSync(path.join(root, file)));
    const texts = new Map<string, string>(files.map((file) => [file, readable(file, readFileSync(path.join(root, file)))]));
    expect(texts.size).toBeGreaterThan(400);
    expect([...texts].flatMap(([file, text]) => scanFile(file, text))).toEqual([]);
    expect(brokenLinks(texts)).toEqual([]);
  });
});
