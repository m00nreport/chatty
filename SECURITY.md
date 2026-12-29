# Security

## Report a problem

Please report it in private: [Report a vulnerability](https://github.com/m00nreport/chatty/security/advisories/new).
You will get an answer there, and your name in the changelog when it is fixed,
unless you would rather not. Please do not open an issue for it.

The newest version is the one that gets fixes.

## What Chatty can reach

It runs Claude Code on your computer, so it can do what Claude Code can do, and
Claude Code asks before it does it. The
[README](README.md#your-claude-account-and-what-this-does-with-it) lists every
connection Chatty makes by itself and everything it stores. It has no telemetry
and never reads your Claude sign-in.

## How to check that

- **The package in the store is this source.** For every version, and again each
  week, [GitHub builds it from here](https://github.com/m00nreport/chatty/actions/workflows/package.yml)
  and compares each file with what the Marketplace and Open VSX hand out. The
  programs have to match byte for byte. To do it yourself:

  ```
  git checkout v<version>
  npm ci --ignore-scripts
  npm run package
  git checkout main -- scripts/compare-package.mjs
  node scripts/compare-package.mjs claude-code-companion-vscode-<version>.vsix
  ```

- **The code is scanned.** [CodeQL](https://codeql.github.com) reads every
  change for known kinds of mistakes, and GitHub refuses a push that carries a
  key or a password.
- **The packages it is made of are watched.** Dependabot reports a known hole in
  any of them. [The checks](https://github.com/m00nreport/chatty/actions/workflows/check.yml)
  verify the registry's signature on each one, and install them without letting
  any run a script. Their licences are in `THIRD-PARTY-NOTICES.txt`.
- **The rules hold by test.** Among the tests is one that fails when any code
  starts to read Claude's credentials: `test/credentialReaders.test.ts`.
- **Nobody can slip something in.** One person can write to this repository.
  Everybody else proposes a change, and its checks run only after we have looked
  at it. The history of `main` cannot be rewritten, and a version's tag cannot
  be moved.
