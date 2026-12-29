/**
 * What is running in the editor's terminals, kept up to date as it happens.
 *
 * The point of the feature, in the owner's words: Claude keeps trying to
 * start a service that is already up in a terminal beside the panel, and the
 * logs it needs are already on that screen.
 *
 * ## What this can and cannot know, measured rather than assumed
 *
 * Measured 2026-08-29 in a live extension host, VS Code 1.135.0:
 *
 * - **A command's output is only readable by whoever caught its start.**
 *   `TerminalShellIntegration` has exactly three members - `cwd` and two
 *   `executeCommand` overloads - so there is no way to reach the execution
 *   object of something already running. `read()` then only yields data
 *   written after its first call, which is why it is called inside the start
 *   handler here and nowhere else.
 * - **A window reload erases all of it.** Twenty seconds after
 *   `Developer: Reload Window`, with a process printing a line every 700ms:
 *   zero start events, zero bytes. The terminal is still there with the same
 *   pid and `exitStatus=running`; what is lost is our knowledge of it, not the
 *   process. Hence the `opaque` flag below - saying "nothing is running"
 *   when three live shells are on screen is the exact failure this feature
 *   exists to prevent.
 * - **A terminal is blank at activation.** `name` is `""` and
 *   `shellIntegration` is `undefined` for the first 200-600ms, filling in
 *   through `onDidChangeTerminalShellIntegration`. So nothing here reads a
 *   name at registration time; names are read when a report is drawn.
 *
 * Subscribing early is what makes this worth anything, so the extension
 * activates on `onStartupFinished` and this is registered before the panel
 * exists. The buffers therefore live in the extension host rather than in a
 * tab: output collected before the first session was opened is still there
 * when it is.
 *
 * ## The switch decides what is COLLECTED, not only what is offered
 *
 * `settings.terminals` used to gate the prompt and the two tools only
 * (`sessionOptions.ts`, `watchingTerminals`), while this file recorded every
 * command line and every byte whatever the switch said. That is not what the
 * switch promises: the composer's own words for it are "Switch it off if a
 * terminal here prints something you would rather not share", which is a
 * promise about collecting rather than about one session's tools.
 *
 * And the gap was reachable, because the two things have different scopes.
 * This watcher is one per WINDOW and the switch is per TAB, so a second tab
 * with it on - or the same tab after turning it back on - read buffers that
 * had been filled while it was off, and put them in a conversation.
 *
 * So the watcher takes the switch as a predicate and polls it at every point
 * that records or hands back output. Polled rather than subscribed to because
 * the answer lives in `globalState` and a Memento has no change event to
 * subscribe to. A "no" does two things: nothing further is read, and whatever
 * a previous "yes" collected is thrown away, because output already sitting in
 * memory is exactly what the user is asking us not to have.
 *
 * Throwing it away leaves a hole that must not be reported as quiet. A
 * terminal we stopped following is `unseen`, which reports as `opaque` for the
 * same reason a terminal open before the window does: saying "nothing has run
 * in it" about a terminal running a dev server is the failure this whole
 * feature exists to prevent.
 */

import * as vscode from 'vscode';
import {
  DEFAULT_TAIL_LINES,
  NOTIFY_TAIL_LINES,
  createBuffer,
  releaseText,
  rowCount,
  tail,
  wasTrimmed,
  write,
} from './terminalOutput';
import type { TerminalBuffer } from './terminalOutput';
import type { TerminalOutput, TerminalReport, TerminalSource } from './terminalReport';
import { RUN_WAIT_MS } from './terminalRun';
import type { LateEndRunner, RunFinished, RunOutcome } from './terminalRun';

/**
 * Commands remembered per terminal. Older ones fall off with their output.
 *
 * Their TEXT goes sooner than they do. Only the newest command's output can be
 * read back - see `outputOf` - so `onStart` releases the previous one's rows
 * the moment this one supersedes it, and what the older four keep is the
 * metadata their report rows are built from. Five commands each holding a
 * 500-row ring, four of them unreachable, per terminal, for the life of the
 * window, was what that cost before.
 */
const MAX_COMMANDS_PER_TERMINAL = 5;

/**
 * How long a freshly created terminal is given to report shell integration.
 *
 * `TerminalShellIntegration` is undefined for the first few hundred
 * milliseconds of a terminal's life and arrives on
 * `onDidChangeTerminalShellIntegration` - the measurement is at the top of
 * this file. Five seconds is that with room for a cold shell profile; the API
 * docs' own fallback example uses three.
 *
 * Here rather than in `terminalRun.ts` because it is a fact about the editor's
 * lifecycle, like `MAX_COMMANDS_PER_TERMINAL` above, and nothing on the pure
 * side reads it. `RUN_WAIT_MS` is the other way round: the wording depends on
 * it, so it lives with the wording.
 */
const INTEGRATION_WAIT_MS = 5_000;

/** The name our terminals carry, so the user can see whose they are. */
const OWN_TERMINAL_NAME = 'Claude';

export type TrackedCommand = {
  commandLine: string;
  cwd?: string;
  startedAt: number;
  endedAt?: number;
  exitCode?: number;
  /**
   * The rows this command printed - while it is the newest one, and no longer.
   *
   * `releaseText` empties it when the next command starts, so on any command
   * but the last in the list this holds its counters and no text. That is not
   * a loss: nothing could reach the text of an older command anyway.
   */
  buffer: TerminalBuffer;
};

type Tracked = {
  id: number;
  terminal: vscode.Terminal;
  commands: TrackedCommand[];
  /**
   * Open before we subscribed, so we never saw it start.
   *
   * An immutable fact about how we met this terminal, and deliberately NOT
   * "has nothing to show": it used to be flipped to false the moment anything
   * ran, which made one field carry two different claims. The second claim is
   * `commands.length` and is asked for separately below, and the difference
   * started to matter once `forget()` could empty that list again - a flipped
   * flag plus an emptied list reads as "opened just now, has been quiet ever
   * since", which is the one sentence this file must never produce.
   */
  preexisting: boolean;
  /**
   * Something ran in it that we did not keep - the switch was off when it
   * started, or was turned off while it was running.
   *
   * Tracked because it is not the same as nothing having run, and only this
   * flag remembers the difference: the buffers are gone by then.
   */
  unseen: boolean;
};

/**
 * A terminal this extension created, and whether something we started is still
 * going in it.
 *
 * `busy` is kept here rather than read off `Tracked.commands`, and the reason
 * is the switch. A terminal running a dev server we started looks COMMANDLESS
 * to `reports()` the moment the user turns terminal awareness off, because
 * `forget()` empties the list by design - and a free-looking terminal is one
 * `run` would send the next command into, which is a ^C into our own dev
 * server. What we started is our own bookkeeping and survives the switch; what
 * it PRINTED is the user's and does not.
 *
 * `'starting'` is the window between choosing this slot and holding an
 * execution object for it, which spans two awaits. Without it two `run` calls
 * arriving together both see the slot free, both send a command into it, and
 * the second interrupts the first - the exact damage the choice exists to
 * avoid, arrived at from the other side.
 */
type Own = {
  terminal: vscode.Terminal;
  busy: vscode.TerminalShellExecution | 'starting' | undefined;
};

export class TerminalWatch implements TerminalSource, LateEndRunner {
  private readonly tracked = new Map<vscode.Terminal, Tracked>();
  private readonly own: Own[] = [];
  /**
   * Runs waiting for their execution to end, resolved from `onEnd`.
   *
   * Two kinds of waiter, one map, and never both for the same execution at
   * once: the promise `run` is awaiting, which lasts at most `RUN_WAIT_MS`,
   * and the late one `followToTheEnd` puts in its place afterwards, which
   * lasts until the command ends.
   *
   * **The terminal is kept beside the callback so an entry can be dropped
   * without waiting for an end that is not coming.** `onEnd` matches on
   * execution identity, and this file already knows twice over that identity
   * does not always survive - `run` prunes slots whose shell died because
   * `onDidCloseTerminal` fires for the TAB and not for the process, and an
   * empty command comes back with an execution we never saw. A missed end was
   * free while every entry expired on a 20-second timer; the late waiter has
   * no timer, so a missed end used to mean an entry, and the closure behind
   * it, living as long as this window does.
   */
  private readonly waiters = new Map<
    vscode.TerminalShellExecution,
    {
      terminal: vscode.Terminal;
      resolve: (result: { exitCode: number | undefined }) => void;
    }
  >();
  private nextId = 1;

  /**
   * `collecting` is the user's terminals switch, read live rather than
   * captured: it is answered from `globalState`, it changes while this object
   * lives, and every call site below asks again rather than remembering.
   */
  constructor(
    private readonly disposables: vscode.Disposable[],
    private readonly collecting: () => boolean
  ) {}

  /**
   * Start watching. Call once, as early in activation as possible.
   *
   * Every terminal already open is registered as `preexisting`: we can see
   * that it is there and where it is, and we will never see what it is doing
   * unless it starts something new.
   */
  start(): void {
    for (const terminal of vscode.window.terminals) {
      this.register(terminal, true);
    }

    this.disposables.push(
      vscode.window.onDidOpenTerminal((terminal) => {
        // Opened while we are watching, so anything it runs we will catch.
        this.register(terminal, false);
      }),
      vscode.window.onDidCloseTerminal((terminal) => {
        this.tracked.delete(terminal);
        // A waiter on a terminal that is gone is waiting for an end that will
        // never be delivered: this event fires for the TAB, and the shell dies
        // with it without an `onDidEndTerminalShellExecution` we can match. It
        // cost nothing while every waiter expired on a 20-second timer, and
        // became a permanent entry - holding its callback, and through it a
        // whole session - the moment the late waiter dropped the timer.
        for (const [execution, waiting] of this.waiters) {
          if (waiting.terminal === terminal) {
            this.waiters.delete(execution);
          }
        }
        // A terminal of ours the user closed is not ours any more, and leaving
        // it in the list would have `run` reach for a disposed object rather
        // than make a new one.
        const mine = this.own.findIndex((each) => each.terminal === terminal);
        if (mine !== -1) {
          this.own.splice(mine, 1);
        }
      }),
      vscode.window.onDidStartTerminalShellExecution((event) => {
        this.onStart(event);
      }),
      vscode.window.onDidEndTerminalShellExecution((event) => {
        this.onEnd(event);
      })
    );
  }

  private register(terminal: vscode.Terminal, preexisting: boolean): Tracked {
    const existing = this.tracked.get(terminal);
    if (existing) {
      return existing;
    }
    const entry: Tracked = {
      id: this.nextId,
      terminal,
      commands: [],
      preexisting,
      unseen: false,
    };
    this.nextId += 1;
    this.tracked.set(terminal, entry);
    return entry;
  }

  /**
   * Ask the switch, and act on a "no" before anything else happens.
   *
   * The discard belongs here rather than at the moment the user flips it,
   * because nothing tells us about that moment - the switch is a stored
   * setting, and a Memento has no change event to subscribe to. So every
   * entry point that records or returns output asks first, which makes the
   * next event or the next tool call the moment the answer takes effect.
   */
  private mayCollect(): boolean {
    if (this.collecting()) {
      return true;
    }
    this.forget();
    return false;
  }

  /**
   * Drop every command and its output, and remember that we did.
   *
   * The flag is the whole point of doing this here rather than clearing the
   * map: a terminal whose output we have just thrown away is one we cannot
   * account for, and `opaque` has to say so. Dropping the entries and leaving
   * the terminal looking freshly opened would turn a privacy fix into the
   * "nothing is running, the port is free" answer.
   */
  private forget(): void {
    for (const entry of this.tracked.values()) {
      if (entry.commands.length === 0) {
        continue;
      }
      entry.commands = [];
      entry.unseen = true;
    }
  }

  private onStart(event: vscode.TerminalShellExecutionStartEvent): void {
    const entry = this.register(event.terminal, false);
    if (!this.mayCollect()) {
      // Not "ignore it": `read()` is never called, so not one byte of this
      // command enters the extension host, and the terminal is marked as one
      // whose contents are unknown to us rather than left looking idle.
      entry.unseen = true;
      return;
    }

    const command: TrackedCommand = {
      commandLine: event.execution.commandLine.value,
      cwd: event.execution.cwd?.fsPath,
      startedAt: Date.now(),
      buffer: createBuffer(),
    };
    // The command this one supersedes can never be read back again: `outputOf`
    // returns the newest and only the newest, and the row `reports()` builds
    // for an older one is metadata plus `wasTrimmed`, which survives the
    // release. So its rows go here rather than sitting in the extension host
    // until the terminal is closed - four unreachable 500-row rings per
    // terminal was the whole of what this line saves.
    const superseded = entry.commands[entry.commands.length - 1];
    if (superseded) {
      releaseText(superseded.buffer);
    }
    // Before the new command goes in the list, so it cannot be the one reaped.
    this.reapLostExecution(entry, event.terminal, event.execution);
    entry.commands.push(command);
    while (entry.commands.length > MAX_COMMANDS_PER_TERMINAL) {
      entry.commands.shift();
    }

    // Immediately, and in this handler: the stream only carries what was
    // written after the first `read()`, so an await before this line is
    // output nobody gets back.
    const stream = event.execution.read();
    void (async () => {
      try {
        for await (const data of stream) {
          // Asked per chunk, not once per command: a dev server started this
          // morning is a single execution that never ends, so a switch
          // consulted only at the start would keep filling its buffer all day
          // after being turned off. Returning here closes the iterator, and
          // `mayCollect` has already emptied what was collected.
          if (!this.mayCollect()) {
            return;
          }
          write(command.buffer, data);
        }
      } catch {
        // A terminal closing mid-command ends the stream abruptly. What was
        // collected stays readable; there is nothing to report about the end.
      }
    })();
  }

  private onEnd(event: vscode.TerminalShellExecutionEndEvent): void {
    // Before the early return below, and deliberately: a terminal we started
    // something in must stop counting as busy even if it is not tracked -
    // otherwise one untracked end marks that terminal busy for the life of the
    // window and it is never reused again.
    // Matched on the TERMINAL rather than on the execution, unlike `waiters`
    // below, and the difference is deliberate. A terminal runs one command at a
    // time - the loop further down depends on that too - so an execution
    // ending in it means whatever we started there is over, whether or not the
    // object identity survived the round trip. It does not always: an empty
    // command comes back with an execution we never saw, and matching on
    // identity alone left that slot busy forever. Freeing it is safe to get
    // slightly wrong; wedging it is not.
    for (const slot of this.own) {
      if (slot.terminal === event.terminal) {
        slot.busy = undefined;
      }
    }
    this.markEnded(event);
    // The one place an execution ending is handled, which is what makes it
    // safe to say so. `run` used to add a listener of its own for the same
    // event, so "this execution ended" had two handlers coupled only by
    // whichever fired first; now `run` waits on a promise this resolves and
    // owns nothing but its own timeout.
    //
    // **After `markEnded`, and the order is load-bearing.** It used to run
    // first, which was harmless while the only waiter was a promise `run` was
    // awaiting. A late waiter is not: it reads `outputOf` for the command that
    // has just ended, and `outputOf` now reports `endedAt` - so resolving
    // first would have every notification describe the command it is
    // announcing as still running. It stays outside `markEnded`'s own guard
    // for the reason it was above it: an execution can end in a terminal we do
    // not track, and a run waiting on it must still be answered.
    const waiting = this.waiters.get(event.execution);
    if (waiting) {
      this.waiters.delete(event.execution);
      waiting.resolve({ exitCode: event.exitCode });
    }
  }

  /**
   * A command started here, so whatever was running in this terminal is over -
   * even though no end event ever said so.
   *
   * **Written after watching it happen, 2026-09-04.** A run was started in a
   * freshly created terminal and, a second into it, the user closed five other
   * terminals. All three things this extension knows about an execution
   * stopped at once: `read()` delivered no further chunks, no
   * `onDidEndTerminalShellExecution` arrived, and the late waiter never fired.
   * Two minutes later `Get-CimInstance` showed no such process, while
   * `list_terminals` still reported `RUNNING ... (started 2m 41s ago)` and the
   * slot stayed busy for the life of the window. It did not reproduce in a
   * quiet window - the same command ran to completion and reported `exit 42` -
   * so the trigger is VS Code losing the execution, which this file already
   * knew could happen and had no recovery from.
   *
   * The recovery uses the fact the rest of the file already leans on: a
   * terminal runs ONE command at a time, so a start here proves the previous
   * one ended. What it cannot know is how it ended, and it does not guess -
   * `exitCode` stays undefined, which reads as "exit code unknown". Inventing
   * a zero there is the one thing this feature may never do.
   *
   * Three things are reaped, and the exclusions matter. The command is stamped
   * so `list_terminals` stops reporting a dead process as running. Any late
   * waiter still holding out is answered, so the model that was promised a
   * completion gets an honest one rather than silence. And our slot is freed,
   * so the terminal can be used again - skipping `'starting'`, which is a run
   * that has chosen this slot and not yet received its execution object, and
   * whose claim exists precisely to stop a second run from taking it.
   */
  private reapLostExecution(
    entry: Tracked,
    terminal: vscode.Terminal,
    starting: vscode.TerminalShellExecution
  ): void {
    for (let index = entry.commands.length - 1; index >= 0; index -= 1) {
      const command = entry.commands[index];
      if (command.endedAt === undefined) {
        command.endedAt = Date.now();
        break;
      }
    }
    for (const slot of this.own) {
      if (slot.terminal === terminal && slot.busy !== 'starting' && slot.busy !== starting) {
        slot.busy = undefined;
      }
    }
    for (const [execution, waiting] of this.waiters) {
      if (waiting.terminal === terminal && execution !== starting) {
        this.waiters.delete(execution);
        waiting.resolve({ exitCode: undefined });
      }
    }
  }

  /**
   * Stamp the end time and exit code on the command that has just ended.
   *
   * The newest command with no end time is the one ending. Matching on the
   * execution object would be exact, but a terminal runs one command at a
   * time, so the newest unfinished one is the same answer with nothing to hold
   * on to between two events.
   */
  private markEnded(event: vscode.TerminalShellExecutionEndEvent): void {
    const entry = this.tracked.get(event.terminal);
    if (!entry) {
      return;
    }
    for (let index = entry.commands.length - 1; index >= 0; index -= 1) {
      const command = entry.commands[index];
      if (command.endedAt === undefined) {
        command.endedAt = Date.now();
        command.exitCode = event.exitCode;
        return;
      }
    }
  }

  /**
   * Everything worth telling a model, as plain data.
   *
   * Names and cwd are read HERE rather than when a terminal was registered,
   * because both are empty for the first few hundred milliseconds of a
   * terminal's life and a value cached then would be blank forever.
   */
  reports(): TerminalReport[] {
    // A read is also a poll. The tools are built per session while this
    // watcher is per window, so the session asking is not necessarily the one
    // whose switch was last flipped - and handing back output the user has
    // just forbidden, to whichever tab still has the tool, is the defect.
    this.mayCollect();
    const reports: TerminalReport[] = [];
    for (const entry of this.tracked.values()) {
      reports.push({
        id: entry.id,
        name: entry.terminal.name,
        cwd: entry.terminal.shellIntegration?.cwd?.fsPath,
        // Two ways to be unreadable and one flag for both: open before we
        // subscribed, or watched but not kept. The `commands.length` clause
        // is the existing rule and stays - a terminal with commands we CAN
        // show is filed under what is known, and the commands we cannot show
        // are simply not in the list. That is the known limit of a two-state
        // report, shared by both flags; widening it means a third state in
        // `terminalReport.ts` rather than a change here.
        opaque: (entry.preexisting || entry.unseen) && entry.commands.length === 0,
        commands: entry.commands.map((command) => ({
          commandLine: command.commandLine,
          cwd: command.cwd,
          startedAt: command.startedAt,
          endedAt: command.endedAt,
          exitCode: command.exitCode,
          running: command.endedAt === undefined,
          trimmed: wasTrimmed(command.buffer),
        })),
      });
    }
    return reports;
  }

  /**
   * The tail of a terminal's most recent command, or undefined if there is none.
   *
   * Most recent, and it has to stay that way. `onStart` releases a command's
   * rows once the next one supersedes it, so an older command's buffer holds
   * its counters and no text - widening this to reach one of them means
   * keeping four more rings per terminal alive to make it true again, which is
   * the trade that was made here rather than an oversight.
   */
  outputOf(id: number, lines: number): TerminalOutput | undefined {
    // Same poll as `reports()`, and it is what makes the answer `undefined`
    // once the switch is off: there is nothing left to return by the time the
    // loop below runs. `describeOutput` then says the output cannot be read,
    // which is true, rather than that the terminal printed nothing.
    this.mayCollect();
    for (const entry of this.tracked.values()) {
      if (entry.id !== id) {
        continue;
      }
      const command = entry.commands[entry.commands.length - 1];
      if (!command) {
        return undefined;
      }
      return {
        commandLine: command.commandLine,
        text: tail(command.buffer, lines),
        // Two ways for this text not to be the whole output, and one flag for
        // both because the sentence it draws is true of both: the ring dropped
        // rows, or the count asked for is smaller than what is held. Only the
        // first was checked here, so a short `lines` presented a fraction as
        // the whole - reachable through `read_terminal` all along, and the
        // normal case once the completion message started asking for twenty.
        trimmed: wasTrimmed(command.buffer) || rowCount(command.buffer) > lines,
        // The three that `reports()` has always passed through and this did
        // not, which is what left `read_terminal` unable to say a command had
        // ended. Same fields, same source, one command instead of the list.
        startedAt: command.startedAt,
        endedAt: command.endedAt,
        exitCode: command.exitCode,
      };
    }
    return undefined;
  }

  /**
   * Run a command in a terminal of OUR own, where the user can watch it.
   *
   * Everything above this line reads; this is the only thing in the file that
   * writes, and the three rules it follows are all about not damaging what is
   * already on screen:
   *
   * - **Never one of the user's terminals.** `executeCommand` is documented as
   *   "sending ^C as necessary to interrupt any running command", so borrowing
   *   his terminal to run the tests would interrupt whatever he had going in
   *   it. Ours are named, created by us, and are the only candidates.
   * - **Never a busy one of ours either**, for the same reason one step later:
   *   a dev server we started is exactly what the next `npm test` would ^C.
   * - **Refuse rather than send blind.** Without shell integration a command
   *   can still be typed in with `sendText`, and nothing at all comes back -
   *   no output, no exit code. That is the hidden execution this feature
   *   exists to replace, so it is not the fallback; it is the thing being
   *   fixed. The model is told to use its own shell tool instead.
   */
  async run(
    commandLine: string,
    onLateEnd: (finished: RunFinished) => void
  ): Promise<RunOutcome> {
    // The same poll every read does. It has to be here as well: the tool is
    // built once per session and the switch is one click, so the answer at the
    // moment of running is the only one that counts.
    if (!this.mayCollect()) {
      return { kind: 'refused', reason: 'switched-off' };
    }
    // Before a terminal is touched. A blank line is not a command: the shell
    // draws a prompt, and the end event that follows does not carry the
    // execution object we are holding - so the wait times out and the slot is
    // never freed. Measured, and written up on the `empty` refusal.
    if (!commandLine.trim()) {
      return { kind: 'refused', reason: 'empty' };
    }

    // A terminal whose shell has exited is not a terminal we can run in, and
    // nothing else drops it: `onDidCloseTerminal` fires when the USER closes
    // the tab, not when the shell inside it dies. Left in, each dead one is a
    // slot that reads free once and then fails, or reads busy forever.
    const usable = this.own.filter((slot) => slot.terminal.exitStatus === undefined);
    this.own.length = 0;
    this.own.push(...usable);

    // Reusing a terminal is not as free as it looks. `executeCommand` is
    // documented as "sending ^C as necessary to interrupt any running command"
    // - so sending the tests into the terminal where a dev server was started
    // five minutes ago kills the dev server, silently, as a side effect of
    // running something unrelated. That is the exact shape of damage this
    // whole feature exists to remove, so a busy one is never chosen and a
    // second is made instead. Only OUR terminals are candidates: one of the
    // user's is never a candidate at all, busy or idle, because it is his and
    // the ^C would be ours.
    const slot = this.own.find((each) => each.busy === undefined) ?? this.createOwn();
    // Claimed HERE, before the first await. Two runs dispatched together would
    // otherwise both find this slot free and the second would ^C the first.
    slot.busy = 'starting';
    // `show(true)` - preserveFocus. The point is that he SEES it; taking his
    // cursor out of the message box while he is typing is not part of that.
    slot.terminal.show(true);

    const integration = await this.integrationOf(slot.terminal);
    if (!integration) {
      slot.busy = undefined;
      return { kind: 'refused', reason: 'no-shell-integration' };
    }

    let execution: vscode.TerminalShellExecution;
    try {
      execution = integration.executeCommand(commandLine);
    } catch (error) {
      slot.busy = undefined;
      return { kind: 'refused', reason: 'threw', detail: String(error) };
    }
    slot.busy = execution;

    // After the command is away, so the id names a terminal that is already
    // doing something. `register` returns the existing entry when there is
    // one, which there will be - the terminal was registered when we opened it.
    const id = this.register(slot.terminal, false).id;
    const ended = await this.waitForEnd(slot.terminal, execution);

    // `undefined` when the switch went off while this ran, and that difference
    // is carried through rather than flattened to an empty string: one is "it
    // printed nothing", the other is "we are no longer allowed to look".
    const output = this.outputOf(id, DEFAULT_TAIL_LINES);
    const text = output?.text;
    const trimmed = output?.trimmed ?? false;

    if (ended) {
      return { kind: 'finished', id, commandLine, exitCode: ended.exitCode, text, trimmed };
    }
    // Registered AFTER the await and not before it, which is safe for one
    // reason worth writing down: `waitForEnd` deletes its own entry from the
    // timer, and only microtasks run between that timer firing and this line,
    // so no `onEnd` can slip through the gap. Registering both up front would
    // need `waiters` to hold a list instead of one callback, for a race that
    // the event loop rules out.
    this.followToTheEnd(slot.terminal, execution, id, commandLine, onLateEnd);
    return { kind: 'running', id, commandLine, text, trimmed };
  }

  /**
   * Keep listening for one execution after `run` has already answered.
   *
   * Nothing here resolves a promise: the tool result is long gone and the only
   * way back into the conversation is the callback, which `SessionManager`
   * fills with a message into the session.
   *
   * **No time limit, and that is a correction rather than an omission.** This
   * had a half-hour cap, on the argument that a dev server ^C'd three hours
   * later should not wake a turn to say so. The cap made `describeRun` lie:
   * that sentence promises the end will be reported and names no bound, so a
   * forty-five minute suite left a model waiting for a message that had
   * already been cancelled - having been told in the same breath not to poll.
   *
   * What bounds this instead is the session itself. `SessionManager` compares
   * the input queue it captured against the current one and drops the message
   * if they differ, so a waiter outlives its usefulness only while the very
   * session that started the command is still open - and in that case the user
   * is still working in it, and their dev server exiting is worth a line.
   */
  private followToTheEnd(
    terminal: vscode.Terminal,
    execution: vscode.TerminalShellExecution,
    id: number,
    commandLine: string,
    notify: (finished: RunFinished) => void
  ): void {
    this.waiters.set(execution, {
      terminal,
      resolve: ({ exitCode }) => {
        // Read here rather than captured when the wait gave up: the whole
        // value of the message is the output the command produced in the
        // minutes since. The switch is polled again inside `outputOf`, so a
        // user who turned it off while the tests ran gets the same `undefined`
        // the wait itself honours.
        //
        // `NOTIFY_TAIL_LINES` rather than the default the two answers use -
        // see the constant. `outputOf` marks the shortfall, so the message
        // says it is showing the end rather than implying it is showing
        // everything.
        const output = this.outputOf(id, NOTIFY_TAIL_LINES);
        notify({
          kind: 'finished',
          id,
          commandLine,
          exitCode,
          text: output?.text,
          trimmed: output?.trimmed ?? false,
        });
      },
    });
  }

  /** A terminal of ours, opened now. Named so the user can tell whose it is. */
  private createOwn(): Own {
    const terminal = vscode.window.createTerminal({
      name: OWN_TERMINAL_NAME,
      iconPath: new vscode.ThemeIcon('sparkle'),
    });
    const slot: Own = { terminal, busy: undefined };
    this.own.push(slot);
    return slot;
  }

  /**
   * Shell integration for a terminal, waiting for it if it has not arrived.
   *
   * A terminal is blank for its first few hundred milliseconds - the number is
   * at the top of this file - so a freshly created one never has it yet. It
   * arrives on
   * `onDidChangeTerminalShellIntegration`, and if it does not arrive at all
   * (a shell without integration, a profile that disables it) the wait ends and
   * the caller refuses rather than typing the command in blind.
   */
  private integrationOf(
    terminal: vscode.Terminal
  ): Promise<vscode.TerminalShellIntegration | undefined> {
    if (terminal.shellIntegration) {
      return Promise.resolve(terminal.shellIntegration);
    }
    return new Promise((resolve) => {
      const subscription = vscode.window.onDidChangeTerminalShellIntegration((event) => {
        if (event.terminal !== terminal) {
          return;
        }
        clearTimeout(timer);
        subscription.dispose();
        resolve(event.shellIntegration);
      });
      const timer = setTimeout(() => {
        subscription.dispose();
        resolve(undefined);
      }, INTEGRATION_WAIT_MS);
    });
  }

  /**
   * Wait for one execution to end, or give up after `RUN_WAIT_MS`.
   *
   * Giving up is a normal outcome rather than a failure - `undefined` here,
   * with no flag beside it, because the two answers are "it ended, with this
   * exit code" and "it did not". A dev server never ends, and holding the turn
   * open until it does is the behaviour this feature is replacing; the caller
   * says so in as many words and hands the model the terminal id to read from.
   *
   * The end event itself is not subscribed to here. `onEnd` is the class's one
   * handler for it and resolves this through `waiters`, keyed on the execution
   * object because two of our terminals can be in flight at once.
   */
  private waitForEnd(
    terminal: vscode.Terminal,
    execution: vscode.TerminalShellExecution
  ): Promise<{ exitCode: number | undefined } | undefined> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiters.delete(execution);
        resolve(undefined);
      }, RUN_WAIT_MS);
      this.waiters.set(execution, {
        terminal,
        resolve: (result) => {
          clearTimeout(timer);
          resolve(result);
        },
      });
    });
  }
}

/**
 * One watcher for the extension host, created at activation.
 *
 * A singleton because terminals belong to the WINDOW rather than to a session:
 * every tab asks the same question and a second registry would read the same
 * streams twice. It also has to exist before any panel does - the whole value
 * is in having subscribed early - so it cannot be owned by a tab.
 *
 * `undefined` until `startTerminalWatch` runs, which is what a host with no
 * window (the unit suite) sees.
 */
let shared: TerminalWatch | undefined;

/**
 * `collecting` has no default on purpose.
 *
 * A gate that could be left out is a gate that gets left out, and the shape of
 * the bug it guards against is a silent one: everything works, output is
 * collected, and the only symptom is that a switch labelled as stopping it
 * did not. Making the caller name its answer costs one closure at the single
 * call site in `extension.ts`.
 */
export function startTerminalWatch(
  disposables: vscode.Disposable[],
  collecting: () => boolean
): void {
  if (shared) {
    return;
  }
  shared = new TerminalWatch(disposables, collecting);
  shared.start();
}

export function terminalWatch(): TerminalWatch | undefined {
  return shared;
}
