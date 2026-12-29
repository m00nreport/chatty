import { describe, it, expect, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { serverSwitches } from './serverSwitches';

vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  createSdkMcpServer: (options: unknown) => ({ type: 'sdk', ...(options as object) }),
  tool: (name: string) => ({ name }),
}));

import {
  buildOptions,
  IN_PROCESS_SERVERS,
  mergeHooks,
} from '../src/sessionManager/sessionOptions';
import { defaultSettings } from '../src/sessionManager/settingsStore';
import {
  TERMINAL_RUN_TOOL,
  TERMINAL_RUN_TOOL_PERMISSION,
  TERMINAL_SERVER,
} from '../src/terminalNames';

/**
 * The registry of in-process MCP servers, and everything about it that a
 * compiler cannot check.
 *
 * `buildOptions` used to name a server in five places: its prompt, its rules,
 * its entry in `mcpServers`, its hooks, and the expression deciding whether it
 * was on at all. Folding those into one entry per server is what this file
 * guards, because the fold moves the failure rather than removing it: what was
 * "you forgot one of five edits" becomes "you filled in an entry wrongly", and
 * an entry that is half filled in still compiles.
 *
 * The first four assertions were watched failing before they were kept,
 * against four mutations of the registry as it stood on 2026-08-29, since a
 * guard nobody has seen break is a guard nobody has tested:
 *
 *   a third entry colliding on `companion`, naming a module that does not
 *   exist and reusing its neighbour's prompt   ->   4 of these fail
 *   an entry whose `tools` disagrees with what its factory registers  ->  3
 *   the allow rules no longer being derived from the registry  ->  1
 *   `mergeHooks` assigning per event instead of concatenating  ->  1
 *
 * Those counts are a record of that run and not a claim about this file today:
 * `preapproved` was added to each tool afterwards, and the two assertions about
 * it were watched failing against their own mutation - `run_in_terminal` marked
 * pre-approved, which is the edit they exist to stop.
 */

const source = {
  reports: () => [],
  outputOf: () => undefined,
  // Never called here: nothing in this file drives a handler, and the run tool
  // is registered from the same factory as its two read-only neighbours. It is
  // present because the type demands it, which is the point - a source that
  // cannot run is not a source the terminals server can be built from.
  run: async () => ({ kind: 'refused', reason: 'switched-off' }) as const,
};

function optionsWithEverythingOn() {
  return buildOptions({
    cwd: '/tmp/project',
    settings: { ...defaultSettings(), ...serverSwitches(true) },
    resumeId: undefined,
    extensionPath: '/tmp/extension',
    configuredExecutable: undefined,
    canUseTool: async () => ({ behavior: 'allow', updatedInput: {} }) as never,
    planItems: () => [],
    terminals: source,
  });
}

/** Every `.ts` file under a directory, however deep. */
function typescriptUnder(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      typescriptUnder(full, out);
    } else if (entry.name.endsWith('.ts')) {
      out.push(full);
    }
  }
  return out;
}

describe('the in-process server registry', () => {
  /**
   * The failure the fold exists to make loud: a server file written, and wired
   * into nothing.
   *
   * Swept rather than listed, the way `survivesReload.ts` sweeps for state the
   * panel decides for itself. A list of servers to check against a list of
   * servers guards nothing.
   */
  it('names every file in src/ that builds a server', () => {
    const root = path.join(__dirname, '..');
    const building = new Set(
      typescriptUnder(path.join(root, 'src'))
        .filter((file) => /createSdkMcpServer\(/.test(fs.readFileSync(file, 'utf8')))
        .map((file) => path.relative(root, file).split(path.sep).join('/'))
    );
    // The sweep found nothing, so it is testing nothing. Stated before the
    // comparison because an empty set equals an empty set.
    expect(building.size).toBeGreaterThan(1);
    expect([...building].sort()).toEqual([...IN_PROCESS_SERVERS.map((e) => e.module)].sort());
  });

  /**
   * A third entry starts life as a copy of one of these two, and the prompt is
   * the field a copy is most likely to keep. A prompt naming a tool the model
   * has not been given is worse than no prompt at all.
   */
  it('appends a prompt that names only tools its own server registers', () => {
    for (const entry of IN_PROCESS_SERVERS) {
      const own = entry.tools.map((tool) => `mcp__${entry.name}__${tool.name}`);
      const named = entry.append.match(/mcp__[a-z_]+__[a-z_]+/g) ?? [];
      expect(named.length).toBeGreaterThan(0);
      expect([...new Set(named)].sort()).toEqual([...own].sort());
    }
  });

  /**
   * Two entries with the same name is last-write-wins, with nothing logged and
   * nothing on screen: one feature's tools simply are not there.
   *
   * `terminalNames.ts` records that hanging the terminal tools off `companion`
   * was considered and rejected, so a collision here would undo a decision
   * rather than invent a bug.
   */
  it('gives every server a distinct name', () => {
    const names = IN_PROCESS_SERVERS.map((entry) => entry.name);
    expect(new Set(names).size).toBe(names.length);
  });

  /**
   * The registry's tool list and the `tool()` calls inside the factory are two
   * spellings of the same thing, and only one of them decides the permission
   * rules. The compiler cannot compare them: the names reach `tool()` as
   * runtime values.
   */
  it('lists the tools its factory actually registers', () => {
    const servers = optionsWithEverythingOn().mcpServers as Record<
      string,
      { tools: { name: string }[] }
    >;
    for (const entry of IN_PROCESS_SERVERS) {
      expect(servers[entry.name].tools.map((tool) => tool.name)).toEqual(
        entry.tools.map((tool) => tool.name)
      );
    }
  });

  /**
   * The allow list is the pre-approved tools, exactly, and nothing else.
   *
   * It used to be every tool in the registry, which was safe only because they
   * all happened to be read-only. `run_in_terminal` ended that: an
   * unconditional `mcp__terminals__run_in_terminal` short-circuits
   * `canUseTool` in EVERY permission mode, so the model would start processes
   * in the user's editor with no card drawn and nothing on screen to consent
   * to. This is the assertion that fails if the filter is ever dropped.
   */
  it('pre-approves exactly what the registry marks, and nothing else', () => {
    const options = optionsWithEverythingOn();
    const allowed = (options.settings?.permissions?.allow ?? []).filter((rule) =>
      rule.startsWith('mcp__')
    );
    expect(allowed).toEqual(
      IN_PROCESS_SERVERS.flatMap((entry) =>
        entry.tools
          .filter((tool) => tool.preapproved)
          .map((tool) => `mcp__${entry.name}__${tool.name}`)
      )
    );
  });

  /**
   * The tool that runs commands must be reachable and must NOT be silent.
   *
   * Named rather than swept, deliberately, and it is the one place in this
   * file where a literal is right: the sweep above says "whatever is marked is
   * allowed", which stays true after somebody flips this tool's flag. This says
   * which tool it is, so that edit fails here with the reason attached.
   */
  it('leaves run_in_terminal out, so it draws a permission card', () => {
    const terminals = IN_PROCESS_SERVERS.find((entry) => entry.name === TERMINAL_SERVER);
    const run = terminals?.tools.find((tool) => tool.name === TERMINAL_RUN_TOOL);
    expect(run).toBeDefined();
    expect(run?.preapproved).toBe(false);
    const allowed = optionsWithEverythingOn().settings?.permissions?.allow ?? [];
    expect(allowed).not.toContain(TERMINAL_RUN_TOOL_PERMISSION);
  });

});

describe('merging one feature hooks with another', () => {
  /**
   * The one place the fold can lose something a spread could not, and the one
   * property testable before a second real producer exists.
   *
   * `Options['hooks']` holds an ARRAY of matchers per event, so `{ ...a, ...b }`
   * keeps only the later array whenever two features name the same event. Both
   * sides are a valid `HookCallbackMatcher[]`, so tsc is silent and the loss is
   * a hook that quietly never fires.
   */
  it('keeps both matchers when two features hook the same event', async () => {
    const first = async () => ({ hookSpecificOutput: { marker: 'first' } }) as never;
    const second = async () => ({ hookSpecificOutput: { marker: 'second' } }) as never;
    const merged = mergeHooks([
      { UserPromptSubmit: [{ hooks: [first] }] },
      { UserPromptSubmit: [{ hooks: [second] }] },
    ]);
    expect(merged?.UserPromptSubmit).toHaveLength(2);
    const markers = await Promise.all(
      (merged?.UserPromptSubmit ?? []).flatMap((matcher) =>
        matcher.hooks.map(async (hook) => {
          const result = (await hook({} as never, undefined, {} as never)) as {
            hookSpecificOutput?: { marker?: string };
          };
          return result.hookSpecificOutput?.marker;
        })
      )
    );
    expect(markers).toEqual(['first', 'second']);
  });

  /** Two features on different events are an ordinary merge, and both survive. */
  it('carries an event only one feature registers', () => {
    const merged = mergeHooks([
      { UserPromptSubmit: [{ hooks: [] }] },
      { Stop: [{ hooks: [] }] },
    ]);
    expect(Object.keys(merged ?? {}).sort()).toEqual(['Stop', 'UserPromptSubmit']);
  });

  /**
   * Nothing rather than `{}`, so the caller leaves the key out and a session
   * with no hook asks for none.
   */
  it('answers with nothing when no feature registered one', () => {
    expect(mergeHooks([])).toBeUndefined();
    expect(mergeHooks([undefined, undefined])).toBeUndefined();
    expect(mergeHooks([{}])).toBeUndefined();
    // An event with no matchers asks for nothing either.
    expect(mergeHooks([{ UserPromptSubmit: [] }])).toBeUndefined();
  });
});

describe('how the servers reach the CLI', () => {
  /**
   * The servers go on the command line, stated rather than left to the SDK's
   * default. That default became `'initialize'` in 0.3.334, which a CLI older
   * than the SDK's own cannot read - and a packaged build runs the official
   * extension's CLI, which lags. The SDK would then end every session at
   * start-up with an error.
   *
   * The price of the command line is that a server's `env` and `headers`
   * are readable there by other users of the machine. Every server the panel
   * passes runs in this process and carries neither, which is what makes it
   * safe; the second assertion holds the two together.
   */
  it('keeps the servers on the command line every CLI can read', () => {
    const options = optionsWithEverythingOn();
    expect(options.mcpServersDelivery).toBe('argv');
    expect(Object.values(options.mcpServers ?? {}).every((server) => server.type === 'sdk')).toBe(true);
  });

  // The same reasoning for the inline `settings`: unset is deprecated since
  // 0.3.345 and is due to flip to `'initialize'`, which an older CLI cannot read.
  it('keeps the inline settings on the command line every CLI can read', () => {
    const options = optionsWithEverythingOn();
    expect(options.settings).toBeTypeOf('object');
    expect(options.settingsDelivery).toBe('argv');
  });

  // Only because a person answers `canUseTool`: the SDK's own condition.
  it('asks the person when auto mode cannot check a call', () => {
    const options = optionsWithEverythingOn();
    expect(options.askWhenAutoModeCannotCheck).toBe(true);
    expect(options.canUseTool).toBeTypeOf('function');
  });
});
