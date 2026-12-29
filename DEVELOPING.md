# Developing

How to build, run and test the extension. How to send a change is in
[CONTRIBUTING.md](CONTRIBUTING.md).

## What you need

- Node.js 22.12 or newer.
- VS Code, with its `code` command on your PATH. On a Mac, run
  `Shell Command: Install 'code' command in PATH` from the command palette.
- Claude Code: either Anthropic's own VS Code extension or the `claude`
  program, signed in. The tests do not need it.

## Build and test

```
npm ci
npm run build
npm test
```

`build` is three steps: the icons, the extension host through esbuild into
`dist/`, and the panel through vite into `webview-dist/`. Build before the
tests: some of them load both bundles, and they fail when a bundle is older
than the sources it was made from. `npm run typecheck` checks the types.

## Run it

```
npm run dev
```

This builds the extension and opens a second VS Code window, the Extension
Development Host, which loads it straight from this folder. The published copy
is switched off in that window only, so the two do not get in each other's way.
Open a session with Ctrl+Alt+C, or Cmd+Alt+C on a Mac.

After a change, run `npm run build` and then **Developer: Reload Window** in
that window. A change is invisible until it is built.

If the window comes up with no folder, use **File > Add Folder to Workspace**.
**Open Folder** closes a development window. Close every
`[Extension Development Host]` window before you run `npm run dev` again.

Do not link this folder into `~/.vscode/extensions`. The extension is
published, so VS Code replaces the link with the downloaded copy, and your edits
stop arriving with no error.

## The three lanes

| | command | sees |
|---|---|---|
| Unit | `npm test` | pure logic: the reducers, the SDK options, the session manager, the host modules |
| Webview | `npm run verify` | the real components, the real CSS, both VS Code themes, screenshots in `.verify/` |
| VS Code | `npm run dev` or F5 | the extension host: panels, the tree, drops, the CSP, the microphone |

`npm run preview` serves the panel with a seeded conversation and a set of
states to post at it by hand (`scripts/demo.mjs`), which is the quickest way to
look at a rendering change without a session.

The webview lane drives a real browser. Install it once with
`npx playwright install chromium`.

Comments name `scripts/probe-*` files and `docs/`. Those stay in our own
repository: the probes run against a signed-in account, and the docs are working
notes. The comment beside the name says what was found.

## Where things are

- `src/` - the extension host. `sessionPanel/` owns one tab and all webview
  traffic; `sessionManager/` owns the CLI session; `types.ts` is the whole
  protocol between the two halves and is the place to start reading. In both
  directories the bulk is still `index.ts`.
- `webview-ui/src/` - the panel. `App.tsx` holds session state, `main.css` is
  all of the styling, and the reducer is `session/reducer/` - `index.ts` is the
  entry, `reducer/fold/*` holds one fold per message type. `session/panelState.ts`
  handles every arm that is not a transcript message.
- Everything is painted from `--vscode-*` tokens plus a few the panel defines
  itself. A literal colour is a bug in one of the two themes by construction,
  and two tests enforce the halves of that: `themeTokens` that the verify
  harness declares every `--vscode-*` name the CSS reads, and `cssTokens` that
  the panel defines every token of its own that it reads.

## Dependencies

After you add, remove or update one, run `npm run notices`. It writes
`THIRD-PARTY-NOTICES.txt`, the licences of everything built into the extension.
