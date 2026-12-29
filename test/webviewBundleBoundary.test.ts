import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import * as path from 'node:path';

/**
 * The panel is one vite bundle and it reaches into the extension host's `src/`
 * for ten modules - the protocol types and the pure helpers either half needs.
 * Those are the shared ones by accident of where they live, not by any marker
 * in the file, so nothing stops a later edit adding `import * as vscode` to one
 * of them and taking the bundle with it.
 *
 * That break lands in the lane the unit suite never runs: `vite build` fails,
 * `npm test` stays green, and the panel is only missing for whoever builds
 * next. So the graph is walked here instead - from `main.tsx` outward, across
 * both trees, by hand rather than by a bundler, because a bundler would need
 * the very build this is standing in for.
 *
 * `import type` is erased before it reaches the bundle and cannot break it,
 * which is not a nicety: `types.ts` type-imports `remoteControl`, and that one
 * pulls in `node:events` and `ws`. Strip those statements and scan the rest -
 * `import { type X, y }` still emits, so only the whole-statement form goes.
 */
const root = path.join(__dirname, '..');
const ENTRY = path.join(root, 'webview-ui', 'src', 'main.tsx');

/** What a browser has no answer for. `src/` writes the `node:` spelling today;
 *  the bare ones are here so that switching spelling is not a way around. */
const BARE_BUILTINS = new Set(['fs', 'path', 'os', 'child_process', 'crypto', 'events']);

function isHostOnly(specifier: string): boolean {
  return specifier === 'vscode'
    || specifier.startsWith('node:')
    || BARE_BUILTINS.has(specifier);
}

/** Comments quote import lines in this repo, and a type import is not one. */
function scannable(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1')
    .replace(/^\s*import\s+type\s[\s\S]*?from\s*'[^']*';?/gm, '');
}

function specifiers(source: string): string[] {
  const text = scannable(source);
  return [
    ...[...text.matchAll(/from\s*'([^']+)'/g)].map((m) => m[1]),
    ...[...text.matchAll(/^\s*import\s*'([^']+)'/gm)].map((m) => m[1]),
  ];
}

/** No bundler, so the extension guessing is ours: what tsc would land on. */
function resolve(from: string, specifier: string): string | undefined {
  if (!specifier.startsWith('.')) {
    return undefined;
  }
  const base = path.resolve(path.dirname(from), specifier);
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    path.join(base, 'index.ts'),
    path.join(base, 'index.tsx'),
  ];
  return candidates.find((file) => /\.tsx?$/.test(file) && existsSync(file));
}

/** Every file the bundle pulls in, and every host-only specifier it hit. */
function walk(entry: string): { reached: Set<string>; violations: string[] } {
  const reached = new Set<string>();
  const violations: string[] = [];
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop() as string;
    if (reached.has(file)) {
      continue;
    }
    reached.add(file);
    for (const specifier of specifiers(readFileSync(file, 'utf8'))) {
      if (isHostOnly(specifier)) {
        violations.push(`${path.relative(root, file).split(path.sep).join('/')} imports '${specifier}'`);
        continue;
      }
      const next = resolve(file, specifier);
      if (next) {
        queue.push(next);
      }
    }
  }
  return { reached, violations };
}

const graph = walk(ENTRY);

const SRC = path.join(root, 'src');

/**
 * The `src/` half of what was reached, named the way an IMPORT names it.
 *
 * Which is not the same as the filename, and that difference is the whole of
 * this function. A host module split into a directory - `src/filePaths.ts`
 * becoming `src/filePaths/index.ts` - is still borrowed under the same name,
 * because that is the point of the shape: every `from '../../src/filePaths'`
 * keeps resolving and no caller changes. Naming it after the file would report
 * `index`, and naming it after the directory only for an index file is what
 * keeps the list below stable across a split. A named file one level down is
 * an internal file of that module when the module's index is in the bundle
 * too - `filePaths/normalise.ts` under `filePaths` - and is borrowed under its
 * own path when it is not: `sessionManager/settingsStore.ts` sits beside host
 * code the panel never reaches, and naming only indexes let such a file into
 * the bundle with no entry here to review. Deeper than that is internal.
 */
function borrowedName(file: string): string | undefined {
  const inside = path.relative(SRC, file);
  if (inside.startsWith('..') || path.isAbsolute(inside)) {
    return undefined;
  }
  const parts = inside.split(path.sep);
  if (parts.length === 1) {
    return parts[0].replace(/\.tsx?$/, '');
  }
  if (parts.length !== 2) {
    return undefined;
  }
  if (/^index\.tsx?$/.test(parts[1])) {
    return parts[0];
  }
  const indexReached = [...graph.reached].some((reached) =>
    /^index\.tsx?$/.test(path.basename(reached)) && path.dirname(reached) === path.dirname(file)
  );
  return indexReached ? undefined : `${parts[0]}/${parts[1].replace(/\.tsx?$/, '')}`;
}

const hostModules = [...new Set([...graph.reached].map(borrowedName).filter(Boolean))]
  .sort() as string[];

describe('the webview bundle', () => {
  it('is walked at all - a moved entry point must fail here, not go quiet', () => {
    expect(existsSync(ENTRY)).toBe(true);
    expect(graph.reached.size).toBeGreaterThan(30);
  });

  it('reaches nothing that needs VS Code or Node', () => {
    expect(graph.violations.sort()).toEqual([]);
  });
});

describe('what the panel borrows from the extension host', () => {
  /**
   * Seeded from the walk on 2026-08-26. It is a list so that widening it is an
   * edit somebody has to make on purpose: a new host module in the bundle is a
   * new way for `vite build` to start depending on `vscode`, and the check
   * above only catches that after the fact.
   */
  it('is exactly the modules that were shared deliberately', () => {
    expect(hostModules).toEqual([
      'activeSelection',
      // Which frame is the CLI's "Failed to authenticate". The host raises
      // the Sign in button on it and the panel takes the row out again once
      // the sign-in works; two readings of the tag would let one half act on
      // a row the other does not recognise. Pure, no imports.
      'authFailure',
      // What a bookmarked reply is called: the panel names it from its words
      // and the host files it under that name. Pure, no imports.
      'bookmarks',
      // A size, said the way a person says it - for the reason `duration`
      // below is here: the host now says one to the model (`show_file`'s
      // answer) and the panel on a card, and a copy on each side would round
      // the same file two ways. Pure, no imports.
      'byteSize',
      // How long, said the way a person says it. Borrowed rather than copied
      // for the reason the whole list exists: it used to be copied, and the
      // list and the turn note ended up calling the same ninety seconds "2m"
      // and "1m 30s".
      'duration',
      'editReverse',
      // An MCP server's form: what its schema turns into, and whether an
      // answer fits it. Shared because the host builds the card from the
      // schema and the panel checks the answer against the same fields - two
      // readings of one schema would let the card accept what the host never
      // drew. Pure; its one import is `links`, already here.
      'elicitation',
      'filePaths',
      // What a previewed file IS - image, video, Markdown or other - and the
      // caps on each. The host decides how much to read by it and the panel
      // which card to draw before any bytes arrive; two readings of one
      // extension would draw a player for a file the host sent as text.
      // Pure; its one import is `byteSize`, already here.
      'filePreview',
      // The field on a compaction the panel started because the session sat
      // idle. The host sets it and the panel reads it to say "while idle"; a
      // second spelling would quietly put "by hand" back. One constant, no
      // imports - kept apart from `idleCompaction` so its restore helpers
      // stay out of the bundle.
      'idleMark',
      // The field on a plan-limit warning the host already said
      // (`LIMIT_REPEAT`): the host decides across tabs and the panel updates
      // the line in place or draws nothing; a second spelling would put the
      // warning back under every message. No imports.
      'limitNotice',
      'links',
      'liveTokens',
      // `rememberedName`, so the transcript can tell a memory the model saved
      // from an ordinary file change. Shared rather than copied for the reason
      // the whole list exists: the host already decides which directory that
      // is, and a second spelling of the rule in the panel would drift from it
      // silently - the row would simply stop saying "Remembered" one day.
      //
      // Safe to borrow because the module is pure: every path in it is a
      // string, the backslash it compares against is built with
      // `String.fromCharCode`, and the filesystem half lives in `memoryStore`.
      'memoryFiles',
      // `peerKey`: what identifies one message from another session. Shared
      // for the reason the whole list exists - the host uses it to decide
      // which peer rows it has already posted, the panel uses it to decide
      // which card it has already drawn, and the two disagreeing means either
      // a message shown twice or one silently swallowed. Pure: the module has
      // no imports at all.
      'peerMessages',
      // The mapping between the permission picker and the two settings behind
      // it (`planFirst` and `permissionMode`). Shared for the same reason as
      // the two named below: the host already had this fact as
      // `effectiveMode`, and the panel had it as a switch plus a picker that
      // could disagree with each other.
      'permissionChoice',
      // `describeInput`: which field of a call is the telling one - a Bash's
      // command, a Grep's pattern. The host puts it on the permission card and
      // the panel on the tool row and its fold; the row had its own key order
      // and showed a Grep's folder where the card showed its pattern. Pure; its
      // one import is `toolNames`, already here.
      'permissions',
      'planNames',
      'planStats',
      // `isTaskNotification`: which stored rows are a background task's end
      // rather than something the person said. The fold draws them as a note
      // and `rewind.ts` leaves them out of the picker, and the two readings
      // had already drifted - a notification with a reminder after it was a
      // turn to one and not to the other. Pure; its one import is
      // `terminalNames`, already here.
      'plumbingTurns',
      // `show_file`'s address, which the panel matches to draw a card. Shared
      // for the reason `planNames` and `terminalNames` are. No imports.
      'previewNames',
      // A reply's quote: `withReply` writes it ahead of a sent message and
      // `splitReply` takes it back off. The panel does both, and the host
      // reads the rest for a Rewind label and a tab title - two readings of
      // where the quote ends would name a turn by the passage it quoted. No
      // imports.
      'replyQuote',
      // Which group a past session is in. The host keeps the groups and the
      // opening screen draws them. Pure, no imports.
      'sessionGroups',
      // A session's defaults before anything is chosen. The panel starts from
      // them until the first settings frame arrives, and used to keep a copy
      // that every new switch had to be written into. Its one import is
      // `types`.
      'sessionManager/settingsStore',
      // `consumedUuids`: which of the panel's sends a frame says the CLI has
      // taken, by the uuid stamped on them. The send queue and the host have to
      // read a frame the same way. Its one import is a type from the SDK.
      'sessionManager/turnStamp',
      'sessionState',
      // `TERMINAL_LATE_END_TAG`, the wrapper the host puts around "the command
      // you started has finished". Shared for the reason `planNames` and
      // `toolNames` are: the host writes the tag and the panel matches it to
      // draw a note instead of a bubble the user appears to have typed, so a
      // second spelling would simply stop matching one day and the transcript
      // would fill with raw tags. Pure - the module has no imports at all.
      'terminalNames',
      // Both added on purpose, and both for the same reason: they hold a fact
      // the HOST and the panel have to agree on, and each of them used to be
      // declared once on either side. `toolNames` is which calls are edits,
      // which start a subagent, and what a tool is CALLED on screen - the host
      // draws that name on a permission card and the panel on a tool row;
      // `usageCounts` is what counts as a usable token
      // count. A disagreement in the second one has already shipped, reporting
      // 5.1M tokens for a turn that used 6,418.
      'toolNames',
      'types',
      // The characters nobody sees: `replyQuote` drops them, the host's card
      // writes them out, from one list.
      'unseen',
      'usageCounts',
      // Added on purpose, 2026-11-21: what a `Write` over an existing file
      // changed is distilled from a tool result's sidecar on BOTH sides - by
      // the panel from a live frame, by the host from the stored rows on
      // reopen, since the replay has no sidecar - and the two must read it
      // the same way. Pure: no `vscode`, no SDK. `workflowCounts` likewise:
      // a workflow agent's totals held steady by the panel's fold and by the
      // host's stored snapshot alike.
      'workflowCounts',
      'writePatch',
    ]);
  });
});
