import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';

/**
 * The terminals switch had to be true before it was safe.
 *
 * `settings.terminals` gated the prompt and the two tools and nothing else, so
 * every command line and every byte of output was recorded into the extension
 * host whatever the switch said. It was reachable rather than theoretical: the
 * watcher is one per WINDOW and the switch is per TAB, so a second tab with it
 * on - or the same tab after turning it back on - read buffers filled while it
 * was off. The composer's own words for the switch are "Switch it off if a
 * terminal here prints something you would rather not share", which promises
 * that nothing is kept, not that one session will not look.
 *
 * **This is the first test in the repository to stand `vscode` up rather than
 * work around it.** Everything else keeps the decidable half in a pure module
 * for exactly that reason - `terminalReport.ts` says so in its header, and
 * that split still holds for the wording. What cannot move out of
 * `terminalWatch.ts` is the sequence: subscribe, record, throw away, refuse.
 * A fake window driven by hand is the only way to assert that sequence, and
 * `vi.mock('vscode', ...)` supplies one - there is no runtime `vscode` package
 * here, only `@types/vscode`, so nothing is being shadowed.
 */
const editor = vi.hoisted(() => {
  type Listener = (arg: never) => void;
  const listeners = {
    open: [] as Listener[],
    close: [] as Listener[],
    start: [] as Listener[],
    end: [] as Listener[],
  };
  const terminals: unknown[] = [];
  const register = (bucket: Listener[]) => (listener: Listener) => {
    bucket.push(listener);
    return { dispose() {} };
  };
  return {
    listeners,
    terminals,
    reset() {
      for (const bucket of Object.values(listeners)) {
        bucket.length = 0;
      }
      terminals.length = 0;
    },
    fire(bucket: keyof typeof listeners, event: unknown) {
      for (const listener of [...listeners[bucket]]) {
        (listener as (arg: unknown) => void)(event);
      }
    },
    module: {
      window: {
        get terminals() {
          return terminals;
        },
        onDidOpenTerminal: register(listeners.open),
        onDidCloseTerminal: register(listeners.close),
        onDidStartTerminalShellExecution: register(listeners.start),
        onDidEndTerminalShellExecution: register(listeners.end),
      },
    },
  };
});

vi.mock('vscode', () => editor.module);

import { TerminalWatch } from '../src/terminalWatch';

const root = path.join(__dirname, '..');

/** A terminal as the watcher reads one: a name, and a cwd behind shell integration. */
function terminal(name: string) {
  return { name, shellIntegration: { cwd: { fsPath: '/repo' } } };
}

/**
 * The stream `read()` hands back, driven a chunk at a time.
 *
 * Written rather than an array so a chunk can arrive AFTER the switch has been
 * flipped, which is the case that matters: a dev server is one execution that
 * never ends, so a switch consulted only when it started would go on filling
 * its buffer for the rest of the day.
 */
function pipe() {
  const queued: string[] = [];
  let wake: (() => void) | undefined;
  let closed = false;
  return {
    write(text: string) {
      queued.push(text);
      wake?.();
      wake = undefined;
    },
    close() {
      closed = true;
      wake?.();
      wake = undefined;
    },
    stream(): AsyncIterable<string> {
      return {
        async *[Symbol.asyncIterator]() {
          for (;;) {
            const next = queued.shift();
            if (next !== undefined) {
              yield next;
              continue;
            }
            if (closed) {
              return;
            }
            await new Promise<void>((resolve) => {
              wake = resolve;
            });
          }
        },
      };
    },
  };
}

/** Let the watcher's own async loop run before anything is asserted. */
function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** A terminal opened while we are watching, so `preexisting` is out of the way. */
function openTerminal(name: string) {
  const opened = terminal(name);
  editor.fire('open', opened);
  return opened;
}

function startCommand(target: ReturnType<typeof terminal>, commandLine: string) {
  const output = pipe();
  const reads = { count: 0 };
  editor.fire('start', {
    terminal: target,
    execution: {
      commandLine: { value: commandLine },
      cwd: { fsPath: '/repo' },
      read: () => {
        reads.count += 1;
        return output.stream();
      },
    },
  });
  return { output, reads };
}

describe('what the terminals switch stops', () => {
  beforeEach(() => {
    editor.reset();
  });

  it('records nothing at all while it is off', async () => {
    const watch = new TerminalWatch([], () => false);
    watch.start();
    const bash = openTerminal('bash');
    const { reads } = startCommand(bash, 'curl -H "Authorization: Bearer sk-live-42" api');
    await settle();

    // Not one byte, and not the command line either: `read()` is never called,
    // so the output never enters this process at all.
    expect(reads.count).toBe(0);
    const [report] = watch.reports();
    expect(report.commands).toEqual([]);
    expect(watch.outputOf(report.id, 10)).toBeUndefined();
  });

  it('says the terminal cannot be read rather than that it is idle', async () => {
    const watch = new TerminalWatch([], () => false);
    watch.start();
    const bash = openTerminal('bash');
    startCommand(bash, 'npm run dev');
    await settle();

    // The failure this whole feature exists to prevent, arriving by a new
    // route: a dev server IS running in that terminal, and a report with no
    // commands and `opaque: false` is read as "nothing is running here, the
    // port is free". Turning collection off may cost the answer; it may not
    // turn the answer into a wrong one.
    expect(watch.reports()[0].opaque).toBe(true);
  });

  it('keeps the output while it is on', async () => {
    const watch = new TerminalWatch([], () => true);
    watch.start();
    const bash = openTerminal('bash');
    const { output, reads } = startCommand(bash, 'npm run dev');
    output.write('listening on 5173\r\n');
    await settle();

    expect(reads.count).toBe(1);
    const [report] = watch.reports();
    expect(report.opaque).toBe(false);
    expect(report.commands.map((command) => command.commandLine)).toEqual(['npm run dev']);
    expect(watch.outputOf(report.id, 10)?.text).toBe('listening on 5173');
  });

  /**
   * The 2026-09-04 fix, at the only level that can see it. `outputOf` marked a
   * tail trimmed from `wasTrimmed` alone, which reports the RING dropping rows
   * - so a count smaller than what is held cut rows and said nothing. Latent
   * while everything asked for 80 out of 500, and the normal case the moment
   * the completion message started asking for 20.
   */
  it('marks a tail trimmed when the count cuts, not only when the ring drops', async () => {
    const watch = new TerminalWatch([], () => true);
    watch.start();
    const bash = openTerminal('bash');
    const { output } = startCommand(bash, 'npm test');
    for (let i = 0; i < 40; i += 1) {
      output.write(`row ${i}\r\n`);
    }
    await settle();

    const [report] = watch.reports();
    // Forty rows held, well inside a 500-row ring, so nothing was dropped -
    // which is exactly the case the old flag called untrimmed at any count.
    expect(report.commands[0].trimmed).toBe(false);

    const cut = watch.outputOf(report.id, 20);
    expect(cut?.text.split('\n')).toHaveLength(20);
    expect(cut?.trimmed).toBe(true);

    const whole = watch.outputOf(report.id, 80);
    expect(whole?.text.split('\n')).toHaveLength(40);
    expect(whole?.trimmed).toBe(false);
  });

  /**
   * The recovery for an execution VS Code lost, watched happening on
   * 2026-09-04: capture stopped a second in, no end event ever came, and the
   * terminal reported a long-dead process as RUNNING while its slot stayed
   * busy for the life of the window.
   *
   * A start in the same terminal is the proof the previous command ended, and
   * the only proof available - so it is used, and nothing about HOW it ended
   * is invented.
   */
  it('reaps a command that never reported its end when the next one starts', async () => {
    const watch = new TerminalWatch([], () => true);
    watch.start();
    const bash = openTerminal('bash');
    const lost = startCommand(bash, 'npm run dev');
    lost.output.write('listening on 5173\r\n');
    await settle();
    expect(watch.reports()[0].commands[0].running).toBe(true);

    // No end event for the first command - that is the whole scenario.
    startCommand(bash, 'npm test');
    await settle();

    const [{ commands }] = watch.reports();
    const [reaped, current] = commands;
    expect(reaped.commandLine).toBe('npm run dev');
    expect(reaped.running).toBe(false);
    // Ended, but NOT passed: a zero here would be a result nobody reported.
    expect(reaped.exitCode).toBeUndefined();
    expect(current.commandLine).toBe('npm test');
    expect(current.running).toBe(true);
  });

  it('throws away what it collected when the switch is turned off', async () => {
    let on = true;
    const watch = new TerminalWatch([], () => on);
    watch.start();
    const bash = openTerminal('bash');
    const { output } = startCommand(bash, 'npm run dev');
    output.write('DATABASE_URL=postgres://user:hunter2@localhost/app\r\n');
    await settle();
    expect(watch.outputOf(watch.reports()[0].id, 10)?.text).toContain('hunter2');

    // The half of the promise that only a discard can keep. The switch is per
    // tab and this object is per window, so leaving the buffers in place would
    // hand them to whichever other tab still has the tool.
    on = false;
    const [report] = watch.reports();
    expect(report.commands).toEqual([]);
    expect(report.opaque).toBe(true);
    expect(watch.outputOf(report.id, 10)).toBeUndefined();
  });

  it('stops following a command that was already running', async () => {
    let on = true;
    const watch = new TerminalWatch([], () => on);
    watch.start();
    const bash = openTerminal('bash');
    const { output } = startCommand(bash, 'npm run dev');
    output.write('before\r\n');
    await settle();

    on = false;
    output.write('after the switch went off\r\n');
    await settle();

    // Back on, and the abandoned stream must stay abandoned: the buffer it was
    // filling is gone, and a chunk arriving now belongs to a command whose
    // start we no longer have any record of.
    on = true;
    output.write('later still\r\n');
    await settle();

    const [report] = watch.reports();
    expect(report.commands).toEqual([]);
    expect(report.opaque).toBe(true);
    expect(watch.outputOf(report.id, 10)).toBeUndefined();
  });

  it('goes on listing the terminals themselves', async () => {
    const watch = new TerminalWatch([], () => false);
    watch.start();
    openTerminal('bash');
    openTerminal('pwsh');
    await settle();

    // Off is not blind. Three terminals with nothing readable in them is a
    // true and useful answer; zero terminals would be a false one.
    expect(watch.reports().map((report) => report.name)).toEqual(['bash', 'pwsh']);
  });
});

/**
 * The gate is only worth anything if the one caller actually passes it. That
 * is a source fact rather than behaviour, because `extension.ts` runs nowhere
 * but in a real extension host.
 *
 * A second case sat here until 2026-08-29, checking that the key
 * `extension.ts` reads is the one the panel writes. It ran a regex over the
 * panel's SOURCE for its private `const SETTINGS_KEY`, so a rename of that
 * const failed the suite while the code was perfectly correct - it asserted a
 * name rather than a behaviour. Both files now import
 * `REMEMBERED_SETTINGS_KEY` from `src/sessionState.ts`: one literal, and
 * nothing left for the case to catch.
 */
describe('where the switch is read from', () => {
  const extensionSource = readFileSync(path.join(root, 'src', 'extension.ts'), 'utf8');

  it('hands the watcher a switch to consult', () => {
    // The regression this guards is silent by construction: collection works,
    // the tools work, and the only symptom is a switch that stops nothing.
    expect(extensionSource).toMatch(/startTerminalWatch\(\s*context\.subscriptions\s*,/);
  });
});
