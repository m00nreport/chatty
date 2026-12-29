import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';

/**
 * Every message the protocol declares is handled at the end that receives it,
 * and nothing else is.
 *
 * `src/types.ts` is the whole contract between the two halves. The host's
 * dispatcher is not checked against it by the compiler at all - its switch
 * ends in `default: return` - so a new arm added to `WebviewToHostMessage`,
 * or a handler left behind by a rename, costs nothing at build time and
 * nothing in the suite either. The symptom is a message that vanishes, which
 * looks exactly like the feature never firing.
 *
 * This reads source text on purpose, and HALF of it no longer has to.
 *
 * The webview end became a pure function - `reducePanelState` in
 * `session/panelState.ts` - so its arms are now executed by
 * `test/panelState.test.ts` and an unhandled one is a tsc error at the
 * reducer's `never` arm rather than a message that silently vanishes. What is
 * still worth checking here, and what neither of those does, is the count
 * against `src/types.ts` itself: the reducer's own test hardcodes how many
 * types there are, so a new arm added to the union and to nothing else would
 * leave both green. That is the gap this fills.
 *
 * The host end is still text. `handleWebviewMessage` is a method on a panel
 * that needs a real VS Code window, so nothing can run it; when it becomes a
 * pure function, replace its half here too. Reading source text is the
 * fallback, not the goal.
 */
const root = path.join(__dirname, '..');
const TYPES = readFileSync(path.join(root, 'src', 'types.ts'), 'utf8');
const PANEL = readFileSync(path.join(root, 'src', 'sessionPanel', 'index.ts'), 'utf8');
const REDUCER = readFileSync(
  path.join(root, 'webview-ui', 'src', 'session', 'panelState.ts'),
  'utf8'
);

/**
 * One union's own text: from its `export type` line to the next `export` at
 * column 0. The arms carry doc comments between them and one of them spans
 * several lines, so the slice is what keeps the match off the neighbouring
 * types - `SDKMessage` has a `type` field of its own.
 */
function unionText(name: string): string {
  const start = TYPES.indexOf(`export type ${name} =`);
  const body = TYPES.slice(start + `export type `.length);
  const end = body.search(/\nexport /);
  return end === -1 ? body : body.slice(0, end);
}

/** `\b` keeps `mediaType:` and `subtype:` out; they are fields, not discriminants. */
function declaredTypes(name: string): string[] {
  return [
    ...new Set([...unionText(name).matchAll(/\btype: '([a-zA-Z0-9_]+)'/g)].map((m) => m[1])),
  ].sort();
}

const H2W = declaredTypes('HostToWebviewMessage');
const W2H = declaredTypes('WebviewToHostMessage');

/** The panel's switch, bounded at the method's closing brace at column 2. */
function panelCases(): string[] {
  const method = PANEL.slice(PANEL.indexOf('private handleWebviewMessage'));
  const body = method.slice(0, method.indexOf('\n  }'));
  return [...new Set([...body.matchAll(/case '([a-zA-Z0-9_]+)':/g)].map((m) => m[1]))].sort();
}

const PANEL_CASES = panelCases();

/**
 * The reducer's switch over the host message.
 *
 * Bounded, because the file has a SECOND switch after it - over the action
 * kind - and an unbounded match would sweep those in and report them as
 * protocol messages nobody declared. The two markers are what the slice runs
 * between, and it throws rather than silently returning nothing if either
 * moves.
 */
function reducerCases(): string[] {
  const from = REDUCER.indexOf('switch (message.type)');
  const to = REDUCER.indexOf('switch (action.kind)');
  if (from === -1 || to === -1 || to < from) {
    throw new Error(
      'panelState.ts no longer has a switch over message.type followed by one over ' +
        'action.kind. This slice is what keeps the two apart - an action kind counted as a ' +
        'protocol message would report a type nobody declared.'
    );
  }
  const host = REDUCER.slice(from, to);
  return [...new Set([...host.matchAll(/case '([a-zA-Z0-9_]+)':/g)].map((m) => m[1]))].sort();
}

const REDUCER_CASES = reducerCases();

describe('the protocol as declared', () => {
  it('is found at all - a rename must fail here, not go quiet', () => {
    // Every assertion below compares two sets. Both arriving empty would agree
    // perfectly and prove nothing, which is exactly what a moved union or a
    // reshaped dispatcher would produce.
    expect(H2W.length).toBeGreaterThan(20);
    expect(W2H.length).toBeGreaterThan(20);
    expect(PANEL_CASES.length).toBeGreaterThan(20);
    expect(REDUCER_CASES.length).toBeGreaterThan(20);
  });
});

describe('what the webview sends the host', () => {
  it('is handled, every declared type of it', () => {
    // Unhandled it falls through `default: return` in silence - the click did
    // nothing and said nothing.
    expect(W2H.filter((type) => !PANEL_CASES.includes(type))).toEqual([]);
  });

  it('is declared, every type the host handles', () => {
    // A case nobody can send is dead code, and after a rename it is the half
    // of the rename that was missed.
    expect(PANEL_CASES.filter((type) => !W2H.includes(type))).toEqual([]);
  });
});

describe('what the host sends the webview', () => {
  it('is handled, every declared type of it', () => {
    // tsc catches this too, at the reducer's `never` arm. This catches the
    // case tsc cannot: a type added to the union while the reducer's own test
    // still asserts the old count, which leaves both of those green.
    expect(H2W.filter((type) => !REDUCER_CASES.includes(type))).toEqual([]);
  });

  it('is declared, every type the reducer has an arm for', () => {
    expect(REDUCER_CASES.filter((type) => !H2W.includes(type))).toEqual([]);
  });

  it('is counted, so the reducer test above cannot go stale quietly', () => {
    // panelState.test.ts hardcodes the same number rather than deriving it.
    // Pinning it here too means adding a message type fails in one obvious
    // place instead of leaving a suite that passes while a type goes
    // unexercised.
    expect(H2W.length).toBe(60);
  });
});
