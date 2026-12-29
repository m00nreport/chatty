import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as path from 'node:path';

// VS Code silently ignores a relative --extensionDevelopmentPath and opens a
// plain window instead, so always hand it an absolute one.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// The published copy is installed too, and a development host loads every
// installed extension alongside the one being developed - so both appear, both
// register the same commands, and which one answers Ctrl+Alt+C is a coin toss.
// Disabling it by id leaves every other extension (themes, git, the official
// Claude Code) working, which --disable-extensions would not.
const PUBLISHED_ID = 'm00nreport.claude-code-companion-vscode';

const child = spawn(
  'code',
  [
    // Quoted: a shell reads this line, and a checkout can sit under "My Projects".
    `--extensionDevelopmentPath="${root}"`,
    `--disable-extension=${PUBLISHED_ID}`,
    // Both flags, and each fixes what the other cannot. --folder-uri is the one
    // form VS Code does not drop: a positional path is ignored outright once
    // --extensionDevelopmentPath is present. --new-window forces a fresh host
    // rather than focusing one that is already up, which is what silently
    // discarded the folder on every run after the first.
    //
    // It cannot be fixed by hand afterwards: opening a folder in a development
    // host closes it, because the window is tied to the launch that created it.
    // So the folder has to be right at startup or not at all - and a session
    // runs the CLI in whatever folder is open, so an empty window is a panel
    // with nothing to work on.
    '--new-window',
    `--folder-uri=${pathToFileURL(root).href}`,
  ],
  { stdio: 'inherit', shell: true }
);

child.on('exit', (code) => {
  if (code === 0) {
    console.log('\nExtension Development Host launching. Press Ctrl+Alt+C in it to open a session.');
  }
  process.exit(code ?? 0);
});
