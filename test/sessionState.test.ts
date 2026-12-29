import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import {
  chooseDropTarget,
  PendingUntilListening,
  priorityFor,
  rememberable,
  titleFromMessage,
  TITLE_MAX_LENGTH,
  TabTitle,
  TurnTracker,
  effortSlot,
  legacyModels,
  modelNameFor,
  modelRowFor,
  reconcileModel,
  shouldRefreshLimits,
  LIMITS_ON_OPEN_QUIET_MS,
  reusablePlanLimits,
  withKnownCredits,
  LIMITS_REUSE_MS,
  startsTurn,
  withinRoots,
  safeImages,
  preTurnReading,
  sameContextUsage,
  sameLimits,
} from '../src/sessionState';
import { SEND_MODES } from '../src/types';

describe('titleFromMessage', () => {
  it('names the tab after the first line', () => {
    expect(titleFromMessage('fix the ingest path\nand the tests')).toBe('fix the ingest path');
  });

  it('cuts a long line rather than stretching the tab', () => {
    const title = titleFromMessage('a'.repeat(80));
    expect(title).toBe(`${'a'.repeat(TITLE_MAX_LENGTH)}...`);
  });

  it('does not leave a space before the ellipsis', () => {
    // The cut lands mid-sentence far more often than not.
    const title = titleFromMessage(`${'a'.repeat(TITLE_MAX_LENGTH - 1)} word`);
    expect(title?.endsWith(' ...')).toBe(false);
  });

  it('keeps a line of exactly the limit whole', () => {
    const exact = 'b'.repeat(TITLE_MAX_LENGTH);
    expect(titleFromMessage(exact)).toBe(exact);
  });

  it('leaves the title alone when there is nothing to name it with', () => {
    // An attachment with no words still sends a turn, and the paths line is
    // not a name anyone would want on a tab.
    expect(titleFromMessage('')).toBeUndefined();
    expect(titleFromMessage('   ')).toBeUndefined();
    expect(titleFromMessage('\n\n')).toBeUndefined();
  });

  it('skips the leading blank lines a paste leaves behind', () => {
    expect(titleFromMessage('\n\n  look at this  \nmore')).toBe('look at this');
  });
});

/**
 * The tab title race, as a table.
 *
 * A tab is named twice: by the line the user typed, and a moment later by the
 * title Claude Code writes for the session, which the panel waits for and
 * reads off the transcript. In between, anything can name the tab - a rename
 * typed by hand, a rename over the bridge, a resumed session putting its own
 * stored name back, a `/clear` - and the title being waited for was written
 * for the conversation the tab was showing when the wait began.
 *
 * So there are two questions, and `TabTitle` answers both: may this title
 * still be worn, and which session may a title be read from at all.
 *
 * Until 2026-11-21 the second name was a model call of the panel's own and
 * was written to the transcript, so this table also had a column for what
 * reached the disk and when. The CLI writes its own title now; nothing is
 * written, and that column went with the stash that fed it.
 *
 * The events below are what the panel does to a tab, and each is one call
 * into `TabTitle`. Every script has to be a sequence the panel can really
 * produce: a `wait` is always preceded by a `name`, because the wait starts
 * straight after the typed line goes on the tab. `locked` decides whether any
 * of this begins at all and has its own cases below the table.
 */
describe('TabTitle', () => {
  /** One thing that can happen to a tab, in the order it happens. */
  type Event =
    /** Anything that names the tab: the typed first line, a rename, a resumed name. */
    | { do: 'name'; title: string }
    /** The wait for the CLI's title begins. The panel does this straight after the typed line. */
    | { do: 'wait' }
    /** The CLI's title was read and is offered to the tab. */
    | { do: 'title'; title: string }
    /** The CLI's init frame brings the session id. It starts every turn, not the first. */
    | { do: 'init'; sessionId: string }
    /** The tab is handed an existing conversation from the history list. */
    | { do: 'resume'; sessionId: string }
    /** `/clear`: the CLI's `conversation_reset`. The panel wears its new-tab title. */
    | { do: 'clear' };

  const NEW_TAB = '(new tab)';

  /** What the tab ends up wearing, and which session a title would be read from. */
  function play(events: Event[]): { tab: string; readsFrom: string | undefined } {
    const title = new TabTitle();
    let tab = '';
    let since = 0;
    for (const event of events) {
      switch (event.do) {
        case 'name':
          tab = title.set(event.title);
          break;
        case 'wait':
          since = title.begin();
          break;
        case 'title':
          tab = title.propose(event.title, since) ?? tab;
          break;
        case 'init':
          title.claimId(event.sessionId);
          break;
        case 'resume':
          title.adopt(event.sessionId);
          break;
        case 'clear':
          title.reset();
          tab = NEW_TAB;
          break;
      }
    }
    return { tab, readsFrom: title.sessionId };
  }

  const cases: Array<{
    what: string;
    events: Event[];
    tab: string;
    readsFrom: string | undefined;
  }> = [
    {
      what: 'the title replaces the typed line once the session has an id',
      events: [
        { do: 'name', title: 'fix the ingest path' },
        { do: 'wait' },
        { do: 'init', sessionId: 's1' },
        { do: 'title', title: 'Ingest path fix' },
      ],
      tab: 'Ingest path fix',
      readsFrom: 's1',
    },
    {
      what: 'there is no session to read a title from before the init frame',
      events: [
        { do: 'name', title: 'fix the ingest path' },
        { do: 'wait' },
      ],
      tab: 'fix the ingest path',
      readsFrom: undefined,
    },
    {
      what: 'a rename while the title is awaited drops it',
      events: [
        { do: 'name', title: 'fix the ingest path' },
        { do: 'wait' },
        { do: 'init', sessionId: 's1' },
        { do: 'name', title: 'Tuesday' },
        { do: 'title', title: 'Ingest path fix' },
      ],
      tab: 'Tuesday',
      readsFrom: 's1',
    },
    {
      what: 'a title awaited when the tab moved to another conversation lands nowhere',
      // With the generation unmoved the title would not be stale: written
      // for the conversation the tab just left, it would land on the tab
      // under the resumed session's own name. `resume()` calls `adopt` before
      // it awaits anything, so a title read during the lookup loses too.
      events: [
        { do: 'name', title: 'fix the ingest path' },
        { do: 'wait' },
        { do: 'resume', sessionId: 's2' },
        { do: 'title', title: 'Ingest path fix' },
      ],
      tab: 'fix the ingest path',
      readsFrom: 's2',
    },
    {
      what: 'the init frame of a later turn changes nothing',
      events: [
        { do: 'name', title: 'fix the ingest path' },
        { do: 'wait' },
        { do: 'init', sessionId: 's1' },
        { do: 'title', title: 'Ingest path fix' },
        { do: 'init', sessionId: 's1' },
      ],
      tab: 'Ingest path fix',
      readsFrom: 's1',
    },
    {
      what: 'the tab elides a long title',
      events: [
        { do: 'name', title: 'fix the ingest path' },
        { do: 'wait' },
        { do: 'init', sessionId: 's1' },
        { do: 'title', title: 'Ingest path fix, readers first and last' },
      ],
      tab: 'Ingest path fix, readers first...',
      readsFrom: 's1',
    },
    {
      what: 'after /clear the next conversation is named from its own session',
      // The CLI starts a NEW session id on /clear (measured 2026-10-03,
      // `scripts/probe-conversation-reset.mjs`), and its init frame follows
      // the reset before anything else is typed.
      events: [
        { do: 'name', title: 'fix the ingest path' },
        { do: 'wait' },
        { do: 'init', sessionId: 's1' },
        { do: 'title', title: 'Ingest path fix' },
        { do: 'clear' },
        { do: 'init', sessionId: 's2' },
        { do: 'name', title: 'the parser next' },
        { do: 'wait' },
        { do: 'title', title: 'Parser work' },
      ],
      tab: 'Parser work',
      readsFrom: 's2',
    },
    {
      what: 'a title awaited at /clear lands nowhere',
      events: [
        { do: 'name', title: 'fix the ingest path' },
        { do: 'wait' },
        { do: 'init', sessionId: 's1' },
        { do: 'clear' },
        { do: 'title', title: 'Ingest path fix' },
      ],
      tab: NEW_TAB,
      readsFrom: undefined,
    },
    {
      what: 'between /clear and the next init frame there is nothing to read a title from',
      // The gap the getter exists for. The panel's own last-known id is still
      // the conversation being left, and a title read by it would name the
      // new conversation after the old one.
      events: [
        { do: 'name', title: 'fix the ingest path' },
        { do: 'wait' },
        { do: 'init', sessionId: 's1' },
        { do: 'title', title: 'Ingest path fix' },
        { do: 'clear' },
        { do: 'name', title: 'the parser next' },
        { do: 'wait' },
      ],
      tab: 'the parser next',
      readsFrom: undefined,
    },
  ];

  for (const { what, events, tab, readsFrom } of cases) {
    it(what, () => {
      const played = play(events);
      expect(played.tab).toBe(tab);
      expect(played.readsFrom).toBe(readsFrom);
    });
  }

  /**
   * A name the USER typed. Unlike the CLI's title it has to be written
   * somewhere, and it can be typed before there is a session to write it to:
   * the rename prompt says the session is named once it has started, and
   * until 2026-11-21 a name typed into a new tab was simply gone at the next
   * reload.
   */
  it('says which session to write a rename to when the tab has one', () => {
    const title = new TabTitle();
    title.set('fix the ingest path');
    title.claimId('s1');
    expect(title.rename('Tuesday')).toEqual({ tab: 'Tuesday', sessionId: 's1' });
    // Written already, so the next init frame has nothing to hand back.
    expect(title.claimId('s1')).toBeUndefined();
  });

  it('holds a name typed before the session exists and hands it back with the id, once', () => {
    const title = new TabTitle();
    expect(title.rename('Tuesday')).toEqual({ tab: 'Tuesday', sessionId: undefined });
    expect(title.locked).toBe(true);
    expect(title.claimId('s1')).toBe('Tuesday');
    // The init frame starts every turn; the name is written once.
    expect(title.claimId('s1')).toBeUndefined();
  });

  it('keeps the last of two names typed before the session exists', () => {
    const title = new TabTitle();
    title.rename('Tuesday');
    title.rename('Wednesday');
    expect(title.claimId('s1')).toBe('Wednesday');
  });

  it('drops a held name when the tab is pointed at another conversation', () => {
    // The name was for a conversation that never began. Written to the
    // resumed one, it would rename somebody else's session.
    const title = new TabTitle();
    title.rename('Tuesday');
    title.adopt('s2');
    expect(title.claimId('s2')).toBeUndefined();
  });

  it('drops a held name at /clear, and holds the next one for the session after it', () => {
    const title = new TabTitle();
    title.rename('Tuesday');
    title.reset();
    expect(title.claimId('s2')).toBeUndefined();
    title.reset();
    // Between a /clear and the next init frame there is no session, so a
    // name typed there waits for the new one rather than landing on the old.
    expect(title.rename('The parser')).toEqual({ tab: 'The parser', sessionId: undefined });
    expect(title.claimId('s3')).toBe('The parser');
  });

  it('makes a title that was being waited for stale', () => {
    const title = new TabTitle();
    title.set('fix the ingest path');
    const since = title.begin();
    title.rename('Tuesday');
    expect(title.propose('Ingest path fix', since)).toBeUndefined();
  });

  it('lets the first message name a tab nobody has named', () => {
    expect(new TabTitle().locked).toBe(false);
  });

  it('stands down once anything has named the tab', () => {
    const title = new TabTitle();
    title.set('fix the ingest path');
    expect(title.locked).toBe(true);
  });

  it('stands down on a resumed conversation even when its name is not found', () => {
    // `resume()` looks the session up on disk AFTER this, and the lookup can
    // miss. Locking on the answer instead would leave the door open for the
    // next message typed into the tab to rename an existing conversation to
    // its own first line.
    const title = new TabTitle();
    title.adopt('s2');
    expect(title.locked).toBe(true);
  });

  it('lets the next message name the tab again after a /clear', () => {
    const title = new TabTitle();
    title.adopt('s1');
    title.reset();
    expect(title.locked).toBe(false);
  });
});

describe('rememberable', () => {
  const settings = {
    model: 'claude-opus-5',
    effort: 'high' as const,
    permissionMode: 'bypassPermissions' as const,
    sendMode: 'interrupt' as const,
    liveView: 'one' as const,
  };

  it('remembers everything the composer offers', () => {
    expect(rememberable(settings)).toEqual({
      model: 'claude-opus-5',
      effort: 'high',
      sendMode: 'interrupt',
      permissionMode: 'bypassPermissions',
      liveView: 'one',
    });
  });

  it('remembers the permission mode like the model and the effort', () => {
    // The choice is the user's and holds for every new tab. Pinned so that
    // dropping it is a decision rather than a slip.
    expect(rememberable(settings).permissionMode).toBe('bypassPermissions');
  });

  it('carries nothing beyond what the panel offers', () => {
    expect(Object.keys(rememberable(settings)).sort()).toEqual([
      'agentTeams',
      'codeMode',
      // A choice about what a session costs, remembered like the effort.
      'compactWindow',
      'effort',
      'expandTools',
      // Stored per conversation like the rest; a NEW tab is handed it off by
      // `forNewTabs`, not by leaving it out of here.
      'fastMode',
      'filePreviews',
      'liveView',
      'microphone',
      'model',
      // Remembered like the model and the effort, and for the same reason: it
      // is a choice about how Claude answers, not about this conversation.
      'outputStyle',
      'permissionMode',
      'planFirst',
      'planning',
      'promptSuggestions',
      'sendMode',
      'showActivity',
      'showContext',
      'showCost',
      'showPlace',
      'showPlanLimits',
      'showRemote',
      'showTokens',
      'subagentProgress',
      'terminals',
      'workWindow',
    ]);
  });
});

describe('a turn the panel did not start itself', () => {
  it('keeps the session working when the stream says another turn began', () => {
    // The reported bug, and its exact sequence. Queue a message during a turn
    // and the CLI holds it until that turn is over: its result lands FIRST,
    // and the queued message becomes a turn nobody here sent. Measured
    // 2026-08-25 by scripts/probe-turnstart.mjs - result/success at 25.1s,
    // system/init at 25.8s, the answer at 27.2s. For those two seconds the
    // panel showed no activity strip and the tab showed no spinner.
    const turns = new TurnTracker();
    turns.send('later');
    expect(turns.isWorking).toBe(true);

    turns.finish();
    expect(turns.isWorking).toBe(false);

    turns.started();
    expect(turns.isWorking).toBe(true);
  });

  it('reports whether the tab needs redrawing, like the others do', () => {
    const turns = new TurnTracker();
    expect(turns.started()).toBe(true);
    // Already working: the init frame of a turn this panel DID send arrives
    // after the send, and must not be announced a second time.
    expect(turns.started()).toBe(false);
  });

  it('leaves the dropped-turn bookkeeping alone', () => {
    // Interrupting starts a new turn whose init arrives BEFORE the abandoned
    // turn's result. If starting cleared that expectation, the stale result
    // would stop the spinner on the turn that is actually running.
    const turns = new TurnTracker();
    turns.send();
    turns.send('now');
    turns.started();
    expect(turns.finish()).toBe(false);
    expect(turns.isWorking, 'the replaced turn must not stop the new one').toBe(true);
    turns.finish();
    expect(turns.isWorking).toBe(false);
  });
});

describe('what in the stream says a turn has begun', () => {
  it('is the init frame, and only that', () => {
    // Measured 2026-08-25: init arrives at the start of every turn, including
    // one the CLI begins by itself.
    expect(startsTurn({ type: 'system', subtype: 'init' })).toBe(true);
  });

  it('is not a hook frame, which arrives before any turn exists', () => {
    // The same probe, run against a session never sent to: hook_started,
    // hook_response and hook_progress all arrive at pre-warm and nothing else
    // does. Treating one of those as a turn would leave every idle tab
    // claiming to be working.
    expect(startsTurn({ type: 'system', subtype: 'hook_started' })).toBe(false);
    expect(startsTurn({ type: 'system', subtype: 'hook_response' })).toBe(false);
    expect(startsTurn({ type: 'system', subtype: 'hook_progress' })).toBe(false);
  });

  it('is not anything else in the stream', () => {
    expect(startsTurn({ type: 'assistant' })).toBe(false);
    expect(startsTurn({ type: 'result', subtype: 'success' })).toBe(false);
    expect(startsTurn({ type: 'system', subtype: 'compact_boundary' })).toBe(false);
    expect(startsTurn({})).toBe(false);
    // The right subtype on the wrong frame type is not an init.
    expect(startsTurn({ type: 'user', subtype: 'init' })).toBe(false);
  });
});

describe('PendingUntilListening', () => {
  it('holds what is posted before the webview is listening', () => {
    // The first case rather than an edge one: with no session open, a right
    // click creates the tab and asks it a question in the same breath.
    const gate = new PendingUntilListening();
    expect(gate.offer({ type: 'prefill', text: 'Explain a.ts:1-4' })).toBe(false);
    expect(gate.open()).toEqual([{ type: 'prefill', text: 'Explain a.ts:1-4' }]);
  });

  it('drops a tab going hidden before the webview listens, rather than settle the opening later', () => {
    const gate = new PendingUntilListening();
    expect(gate.offer({ type: 'hidden' })).toBe(false);
    expect(gate.open()).toEqual([]);
    expect(gate.offer({ type: 'hidden' }), 'and passes it once it does').toBe(true);
  });

  it('passes everything straight through once it is', () => {
    const gate = new PendingUntilListening();
    gate.open();
    expect(gate.offer({ type: 'prefill', text: 'Explain a.ts:1-4' })).toBe(true);
    expect(gate.offer({ type: 'focus' })).toBe(true);
    // Nothing was stored, so a second `ready` has nothing to replay.
    expect(gate.open()).toEqual([]);
  });

  it('delivers the backlog in the order it was said', () => {
    const gate = new PendingUntilListening();
    gate.offer({ type: 'focus' });
    gate.offer({ type: 'attachPaths', paths: ['a.ts'] });
    gate.offer({ type: 'sessionEnded' });
    expect(gate.open()).toEqual([
      { type: 'focus' },
      { type: 'attachPaths', paths: ['a.ts'] },
      { type: 'sessionEnded' },
    ]);
  });

  it('delivers what was waiting exactly once', () => {
    const gate = new PendingUntilListening();
    gate.offer({ type: 'attachPaths', paths: ['a.ts'] });
    expect(gate.open()).toEqual([{ type: 'attachPaths', paths: ['a.ts'] }]);
    // A second `ready` - a reload, a re-mount - must not re-attach the file.
    expect(gate.open()).toEqual([]);
  });

  it('has nothing to deliver when nothing was posted', () => {
    expect(new PendingUntilListening().open()).toEqual([]);
  });

  it('joins two early asks, in the order they were made', () => {
    // One message rather than two, because two frames landing in the same task
    // are one render on the other side: the composer appends the latest
    // `prefill` it can see, and the earlier text would be gone.
    const gate = new PendingUntilListening();
    gate.offer({ type: 'prefill', text: 'Explain a.ts:1-4' });
    gate.offer({ type: 'prefill', text: 'b.ts:9' });
    expect(gate.open()).toEqual([{ type: 'prefill', text: 'Explain a.ts:1-4 b.ts:9' }]);
  });

  it('appends to a first ask that was empty without a leading space', () => {
    // `draftWithAppended`'s rule, which is the one the panel would have used.
    const gate = new PendingUntilListening();
    gate.offer({ type: 'prefill', text: '' });
    gate.offer({ type: 'prefill', text: 'b.ts:9' });
    expect(gate.open()).toEqual([{ type: 'prefill', text: 'b.ts:9' }]);
  });

  it('merges two early drops into one delivery', () => {
    // Which is what dropping both at once would have done anyway.
    const gate = new PendingUntilListening();
    gate.offer({ type: 'attachPaths', paths: ['a.ts'] });
    gate.offer({ type: 'attachPaths', paths: ['b.ts', 'c.ts'] });
    expect(gate.open()).toEqual([{ type: 'attachPaths', paths: ['a.ts', 'b.ts', 'c.ts'] }]);
  });

  it('joins a second ask to the first across a drop that came between them', () => {
    // The tail is not the target: two asks with a drop between them must join
    // the same way two asks with nothing between them do.
    const gate = new PendingUntilListening();
    gate.offer({ type: 'prefill', text: 'Explain a.ts:1-4' });
    gate.offer({ type: 'attachPaths', paths: ['a.ts'] });
    gate.offer({ type: 'prefill', text: 'b.ts:9' });
    expect(gate.open()).toEqual([
      { type: 'prefill', text: 'Explain a.ts:1-4 b.ts:9' },
      { type: 'attachPaths', paths: ['a.ts'] },
    ]);
  });

  it('keeps only the newest active file, however many the editor watch made', () => {
    // The one unbounded producer: one frame per selection change for as long
    // as nothing is listening. The panel replaces on this type and the `ready`
    // arm posts it again straight after the flush, so the older ones say
    // nothing.
    const gate = new PendingUntilListening();
    gate.offer({ type: 'activeFile', file: { path: 'a.ts', startLine: 1, endLine: 4 } });
    gate.offer({ type: 'activeFile', file: { path: 'a.ts', startLine: 9, endLine: 9 } });
    gate.offer({ type: 'activeFile', file: undefined });
    expect(gate.open()).toEqual([{ type: 'activeFile', file: undefined }]);
  });

  it('keeps both of a type the panel replaces rather than appends', () => {
    // A status, a settings frame, an error: the newest is the whole answer, so
    // merging them would be inventing one. Delivered as they were said.
    const gate = new PendingUntilListening();
    gate.offer({ type: 'attachError', message: 'first' });
    gate.offer({ type: 'attachError', message: 'second' });
    expect(gate.open()).toEqual([
      { type: 'attachError', message: 'first' },
      { type: 'attachError', message: 'second' },
    ]);
  });
});

describe('chooseDropTarget', () => {
  it('takes the row the file was dropped on', () => {
    expect(chooseDropTarget('b', ['a', 'b', 'c'])).toBe('b');
  });

  it('falls back to the first session for a drop below the rows', () => {
    // It is the one just revealed by clicking, so it is the one being looked at.
    expect(chooseDropTarget(undefined, ['a', 'b'])).toBe('a');
  });

  it('has nowhere to put it when no session is open', () => {
    expect(chooseDropTarget(undefined, [])).toBeUndefined();
  });
});

describe('priorityFor', () => {
  it('sends nothing for steering, which is what the CLI does by default', () => {
    // Measured 2026-08-24: absent and 'next' behave identically, both folding
    // the message into the running turn at its next tool boundary. The absent
    // one is the value that cannot drift away from the default later.
    expect(priorityFor('steer')).toBeUndefined();
  });

  it("sends 'now' to drop the turn in flight", () => {
    expect(priorityFor('interrupt')).toBe('now');
  });

  it("sends 'later' to wait the whole turn out", () => {
    expect(priorityFor('queue')).toBe('later');
  });

  it('covers every mode the picker offers', () => {
    // A fourth mode added to SEND_MODES without a case here would fall through
    // to steering, which is a silently wrong answer rather than an error.
    for (const mode of SEND_MODES) {
      expect(['now', 'later', undefined]).toContain(priorityFor(mode));
    }
    expect(new Set(SEND_MODES.map(priorityFor)).size).toBe(SEND_MODES.length);
  });
});

describe('TurnTracker', () => {
  it('is idle until something is sent', () => {
    expect(new TurnTracker().isWorking).toBe(false);
  });

  it('works while a turn runs and stops when it finishes', () => {
    // The Sessions list spinner reads this. Clearing it only when the whole
    // session ends left every idle session spinning until its tab was closed.
    const turns = new TurnTracker();
    turns.send();
    expect(turns.isWorking).toBe(true);
    turns.finish();
    expect(turns.isWorking).toBe(false);
  });

  it('reports whether the state actually changed', () => {
    // The list redraws on every announcement, so a repeat must be silent.
    const turns = new TurnTracker();
    expect(turns.send()).toBe(true);
    expect(turns.send()).toBe(false);
    expect(turns.finish()).toBe(true);
    expect(turns.finish()).toBe(false);
  });

  it('keeps working through the result of a turn it dropped', () => {
    // Sending with Interrupt aborts the running turn, and that abort's result
    // lands after the new turn has started. Taken at face value it stops the
    // spinner while work is running.
    const turns = new TurnTracker();
    turns.send();
    turns.send('now');
    expect(turns.finish()).toBe(false);
    expect(turns.isWorking).toBe(true);
    turns.finish();
    expect(turns.isWorking).toBe(false);
  });

  it('does not expect a dropped turn when nothing was running', () => {
    // Interrupt chosen in the picker with an idle session sends 'now' anyway;
    // there is no turn to abandon, so the next result is a real one.
    const turns = new TurnTracker();
    turns.send('now');
    expect(turns.finish()).toBe(true);
    expect(turns.isWorking).toBe(false);
  });

  it('forgets a pending drop when the session ends', () => {
    // Otherwise the expectation outlives the session and swallows the first
    // result of the next one.
    const turns = new TurnTracker();
    turns.send();
    turns.send('now');
    turns.stop();
    expect(turns.isWorking).toBe(false);
    turns.send();
    expect(turns.finish()).toBe(true);
  });

  it('treats queue and steer as ordinary sends', () => {
    for (const priority of [undefined, 'later'] as const) {
      const turns = new TurnTracker();
      turns.send();
      turns.send(priority);
      expect(turns.finish()).toBe(true);
    }
  });

  it('keeps working through the result of a turn Stop dropped, when the receipt says a message survived it', () => {
    // docs/TODO.md: "A queued message must survive the Stop that came before
    // it". Stop is not Interrupt-and-send - it goes through interrupted(),
    // not send('now') - but a message the CLI still has queued when the abort
    // lands means the same bookkeeping applies: the abort's result is not the
    // last word. Measured, `probe-stop-during-tool.mjs 20000 tool`: still_queued
    // carried our uuid and a turn began 1.6s after the abort.
    const turns = new TurnTracker();
    turns.send();
    turns.send();
    expect(turns.interrupted(true)).toBe(false);
    expect(turns.finish()).toBe(false);
    expect(turns.isWorking).toBe(true);
    turns.finish();
    expect(turns.isWorking).toBe(false);
  });

  it('stops when the receipt says the mid-turn message was folded into the turn being aborted', () => {
    // The reported hang, 2026-08-26, and the reason `interrupted` is answered
    // by the CLI rather than worked out here. The CLI takes a steering message
    // off the queue at the running turn's next TOOL BOUNDARY and folds it in,
    // so a flag armed at send time and cleared only by a result is a lie for
    // most of its life. Measured, `probe-stop-during-tool.mjs 20000 fold`: the
    // message went in at 8.0s, the model acknowledged it at 15.4s, and the
    // interrupt at 28.0s answered `still_queued: []` with no turn after it.
    // The old code read that as "the queued turn is still coming" and the tab
    // spun for as long as it was left open.
    const turns = new TurnTracker();
    turns.send();
    turns.send();
    expect(turns.interrupted(false), 'the tab has to be redrawn').toBe(true);
    expect(turns.isWorking).toBe(false);
    // The abort's own result, arriving after. Nothing left to change.
    expect(turns.finish()).toBe(false);
    expect(turns.isWorking).toBe(false);
  });

  it('does nothing when the aborted turn’s result got there before the receipt did', () => {
    // The SDK documents this order as possible: a turn that crashes while
    // being interrupted writes its error result on a path that can overtake
    // the receipt. The spinner is already down, and a message that did survive
    // raises it again through its own init frame.
    const turns = new TurnTracker();
    turns.send();
    turns.finish();
    expect(turns.interrupted(true)).toBe(false);
    expect(turns.isWorking).toBe(false);
    expect(turns.started()).toBe(true);
  });

  it('does not expect a dropped turn from Stop when nothing was queued', () => {
    const turns = new TurnTracker();
    turns.send();
    expect(turns.interrupted(false)).toBe(true);
    expect(turns.finish()).toBe(false);
    expect(turns.isWorking).toBe(false);
  });
});

// The first rows of `supportedModels()` as the CLI answered on 2026-10-03,
// order kept: it lists `default` FIRST, resolving to a model it also lists.
const CATALOGUE = [
  { value: 'default', resolvedModel: 'claude-opus-5-5', displayName: 'Default (recommended)' },
  { value: 'opus', resolvedModel: 'claude-opus-5-5', displayName: 'Opus 5.5' },
  { value: 'sonnet', resolvedModel: 'claude-sonnet-5-5', displayName: 'Sonnet 5.5' },
  { value: 'haiku', resolvedModel: 'claude-haiku-4-5-20251001', displayName: 'Haiku 4.5' },
  { value: 'claude-sonnet-5', resolvedModel: 'claude-sonnet-5', displayName: 'Sonnet 5' },
];

describe('the name a model goes by', () => {
  it('is the real row, not "Default (recommended)", for the model the default runs', () => {
    // Every workflow agent on the default model said "Default (recommended)".
    expect(modelRowFor(CATALOGUE, 'claude-opus-5-5')?.displayName).toBe('Opus 5.5');
  });

  it('names a wire id and an alias alike', () => {
    expect(modelRowFor(CATALOGUE, 'claude-sonnet-5-5')?.displayName).toBe('Sonnet 5.5');
    expect(modelRowFor(CATALOGUE, 'sonnet')?.displayName).toBe('Sonnet 5.5');
    expect(modelRowFor(CATALOGUE, 'claude-haiku-4-5-20251001')?.displayName).toBe('Haiku 4.5');
    expect(modelRowFor(CATALOGUE, 'claude-sonnet-5')?.displayName).toBe('Sonnet 5');
  });

  it('still names the default row when that is what was asked for', () => {
    expect(modelRowFor(CATALOGUE, 'default')?.displayName).toBe('Default (recommended)');
  });

  it('knows nothing it was not told', () => {
    expect(modelRowFor(CATALOGUE, 'claude-nightly-9')).toBeUndefined();
    expect(modelRowFor([], 'claude-opus-5-5')).toBeUndefined();
  });

  it('never CALLS a model "Default (recommended)"', () => {
    // A name is for a model; the default row is a choice. With nothing else
    // naming it, the caller shows the wire id instead.
    expect(modelNameFor(CATALOGUE, 'claude-opus-5-5')).toBe('Opus 5.5');
    const onlyDefault = [
      { value: 'default', resolvedModel: 'claude-x', displayName: 'Default (recommended)' },
    ];
    expect(modelNameFor(onlyDefault, 'claude-x')).toBeUndefined();
    expect(modelNameFor(CATALOGUE, 'claude-nightly-9')).toBeUndefined();
  });

  it('falls back on the default row for a model no other row lists', () => {
    // A name the menu offers, rather than a bare id that matches nothing in it.
    const onlyDefault = [
      { value: 'default', resolvedModel: 'claude-x', displayName: 'Default (recommended)' },
      { value: 'sonnet', resolvedModel: 'claude-sonnet-5-5', displayName: 'Sonnet 5.5' },
    ];
    expect(modelRowFor(onlyDefault, 'claude-x')?.value).toBe('default');
    expect(reconcileModel('sonnet', 'claude-x', onlyDefault)).toBe('default');
  });
});

describe('what the model picker should say', () => {
  const MODELS = [
    { value: 'default', resolvedModel: 'claude-opus-5' },
    { value: 'sonnet', resolvedModel: 'claude-sonnet-5' },
    { value: 'claude-haiku-4-5-20251001' },
  ];

  it('changes nothing when the panel and the CLI agree', () => {
    expect(reconcileModel('sonnet', 'claude-sonnet-5', MODELS)).toBeUndefined();
    expect(
      reconcileModel('claude-haiku-4-5-20251001', 'claude-haiku-4-5-20251001', MODELS)
    ).toBeUndefined();
  });

  it('leaves "default" alone, because it is an instruction and not a claim', () => {
    // Rewriting it to whatever the account resolved to would throw the
    // instruction away on the first turn, and the menu already names the
    // resolved model underneath that row.
    expect(reconcileModel('default', 'claude-opus-5', MODELS)).toBeUndefined();
    expect(reconcileModel('default', 'claude-haiku-4-5-20251001', MODELS)).toBeUndefined();
  });

  it('follows the CLI when the panel is stating something untrue', () => {
    // A /model command in the conversation, or a resumed session carrying its
    // own choice: the panel never saw either, and its bar was a lie after.
    expect(reconcileModel('sonnet', 'claude-haiku-4-5-20251001', MODELS)).toBe(
      'claude-haiku-4-5-20251001'
    );
  });

  it('answers with the row a user could have picked, not the wire id', () => {
    expect(reconcileModel('claude-haiku-4-5-20251001', 'claude-sonnet-5', MODELS)).toBe('sonnet');
  });

  it('says nothing when the frame carries no model', () => {
    expect(reconcileModel('sonnet', undefined, MODELS)).toBeUndefined();
    expect(reconcileModel('sonnet', '', MODELS)).toBeUndefined();
  });

  it('never answers "default" for the model the default row duplicates', () => {
    // The real catalogue's shape (measured 2026-10-03): `default` first, with
    // the resolvedModel of the `opus` row after it. After a /model opus the
    // picker went to `default`, which is never reconciled again.
    expect(reconcileModel('sonnet', 'claude-opus-5-5', CATALOGUE)).toBe('opus');
  });

  it('does not flap while the model list is still empty', () => {
    // With no list an alias cannot be told from a real disagreement, and
    // guessing wrong rewrites the picker on every single turn.
    expect(reconcileModel('sonnet', 'claude-sonnet-5', [])).toBeUndefined();
    expect(reconcileModel('sonnet', 'claude-haiku-4-5-20251001', [])).toBeUndefined();
  });

  it('falls back to the reported id when no row matches it', () => {
    expect(reconcileModel('sonnet', 'claude-something-unlisted', MODELS)).toBe(
      'claude-something-unlisted'
    );
  });
});

describe('whether the effort picker belongs on the bar', () => {
  const MODELS = [
    { value: 'opus', supportsEffort: true },
    { value: 'haiku' },
    { value: 'sonnet', supportsEffort: true },
  ];

  it('knows nothing until the catalogue has arrived', () => {
    // The whole reason this has three states. Answering "yes" while unknown is
    // what drew the picker on every reload and then took it away again once
    // the list said the model has no effort levels.
    expect(effortSlot([], 'haiku', false)).toBe('unknown');
    expect(effortSlot(MODELS, 'opus', false)).toBe('unknown');
  });

  it('shows it for a model that reports levels', () => {
    expect(effortSlot(MODELS, 'opus', true)).toBe('shown');
    expect(effortSlot(MODELS, 'sonnet', true)).toBe('shown');
  });

  it('hides it for a model that reports none', () => {
    // Measured 2026-08-24: Haiku reports supportsEffort unset and no levels.
    expect(effortSlot(MODELS, 'haiku', true)).toBe('hidden');
  });

  it('keeps it for a model the catalogue does not list', () => {
    // An older id typed in by hand still runs, and nothing says it has no
    // levels - so the picker stays rather than being taken away on a guess.
    expect(effortSlot(MODELS, 'claude-3-5-sonnet-20241022', true)).toBe('shown');
  });

  it('keeps it when the catalogue arrived empty', () => {
    // "We looked and there is nothing" is not "this model has no levels".
    expect(effortSlot([], 'opus', true)).toBe('shown');
  });

  it('reads supportsEffort strictly, not for truthiness', () => {
    expect(effortSlot([{ value: 'x', supportsEffort: false }], 'x', true)).toBe('hidden');
    expect(effortSlot([{ value: 'x' }], 'x', true)).toBe('hidden');
  });

  it('keeps it for one of OUR older ids, which the catalogue also does not know', () => {
    // The "not listed" case above and this one are the same fact wearing two
    // shapes, and only the first was handled. `modelChoices` appends the
    // configured older ids to the catalogue with `older: true` and no
    // supportsEffort - because the CLI never told us, which is the entire
    // point of that setting. Being in the list is then enough to reach the
    // strict read above and be hidden, so typing a working older model into
    // the setting took its effort picker away.
    const withOlder = [...MODELS, { value: 'claude-opus-4-8', older: true }];
    expect(effortSlot(withOlder, 'claude-opus-4-8', true)).toBe('shown');
  });

  it('still believes the catalogue when it says an older id has no levels', () => {
    // `older` means "we added this, nobody checked it" - not "override".
    expect(
      effortSlot([{ value: 'y', older: true, supportsEffort: false }], 'y', true)
    ).toBe('hidden');
  });
});

describe('the legacy ids offered beside the catalogue', () => {
  const CONFIGURED = ['claude-opus-4-8', 'claude-opus-4-7', 'sonnet'];

  it('offers none at all while there is no catalogue', () => {
    // The bug this exists for. These ids ship a non-empty DEFAULT, so with an
    // empty catalogue the panel posted a list that was not empty and not a
    // catalogue either - and the bar read it as answered, dropped its
    // placeholder, and fell back to a raw id with a stray picker beside it.
    // Measured 2026-08-25 on a reload while an older session was loading.
    expect(legacyModels([], CONFIGURED)).toEqual([]);
  });

  it('offers them once a catalogue is there to sit beside', () => {
    expect(legacyModels([{ value: 'opus' }], ['claude-opus-4-8'])).toEqual(['claude-opus-4-8']);
  });

  it('drops one the catalogue already lists', () => {
    // Offering it twice would put the same model in two rows of one menu.
    expect(legacyModels([{ value: 'sonnet' }], CONFIGURED)).toEqual([
      'claude-opus-4-8',
      'claude-opus-4-7',
    ]);
  });

  it('drops a repeat inside the configured list itself', () => {
    expect(legacyModels([{ value: 'opus' }], ['a', 'a', 'b'])).toEqual(['a', 'b']);
  });

  it('ignores blanks and anything that is not a string', () => {
    // It is user configuration, so it is whatever someone typed.
    const messy = ['', '   ', 42, null, undefined, ' spaced '] as unknown as string[];
    expect(legacyModels([{ value: 'opus' }], messy)).toEqual(['spaced']);
  });

  it('offers nothing when nothing is configured', () => {
    expect(legacyModels([{ value: 'opus' }], [])).toEqual([]);
  });
});

/**
 * When the plan-limits pill is worth re-asking for.
 *
 * The windows are an account fact that moves slowly, and the request reaches
 * the claude.ai usage endpoint and took 2.2s when measured
 * (`scripts/probe-plan-limits-warm.mjs`) - so this is deliberately stingy.
 * Two callers share it and neither is allowed to spam: a tab becoming visible
 * (which fires on every flick between tabs) and a timer that only ticks while
 * the panel is on screen.
 */
describe('when the plan limits are worth re-asking for', () => {
  const now = Date.UTC(2026, 7, 26, 12, 0, 0);
  const secondsAgo = (seconds: number) => now - seconds * 1000;

  it('asks when nothing has ever been asked', () => {
    expect(shouldRefreshLimits(undefined, now)).toBe(true);
  });

  it('refuses a second ask moments after the first', () => {
    // The case this exists for: flicking between two tabs fires
    // onDidChangeViewState every time, and without this each flick is a
    // request to an external service.
    expect(shouldRefreshLimits(secondsAgo(1), now)).toBe(false);
    expect(shouldRefreshLimits(secondsAgo(30), now)).toBe(false);
  });

  it('allows one again after the quiet minute has passed', () => {
    expect(shouldRefreshLimits(secondsAgo(59), now)).toBe(false);
    expect(shouldRefreshLimits(secondsAgo(60), now)).toBe(true);
    expect(shouldRefreshLimits(secondsAgo(600), now)).toBe(true);
  });

  it('asks again within seconds when the settings menu opens', () => {
    // Asked for 2026-12-18: opening Settings should fetch the figures then,
    // not leave the Fast mode row on a reading up to a minute old.
    expect(shouldRefreshLimits(secondsAgo(4), now, LIMITS_ON_OPEN_QUIET_MS)).toBe(false);
    expect(shouldRefreshLimits(secondsAgo(5), now, LIMITS_ON_OPEN_QUIET_MS)).toBe(true);
  });

  it('asks rather than staying silent when the clock has gone backwards', () => {
    // A machine that slept, or a clock corrected between the two readings.
    // Refusing forever because a stamp sits in the future is the worse
    // failure: the pill would freeze for the life of the tab.
    expect(shouldRefreshLimits(now + 60_000, now)).toBe(true);
  });

  it('asks rather than staying silent when the stamp is not a usable number', () => {
    for (const junk of [Number.NaN, Number.POSITIVE_INFINITY, -1]) {
      expect(shouldRefreshLimits(junk, now)).toBe(true);
    }
  });
});

/**
 * The panel wiring that keeps the plan-limits pill fresh.
 *
 * Read from source rather than exercised: `onDidChangeViewState`, the timer
 * and `onDidDispose` all need a real VS Code window, and this is the same
 * guard shape `settingsSwitches.test.ts` uses for what it cannot render.
 *
 * It lives here beside `shouldRefreshLimits` rather than in
 * `sessionManager.test.ts` on purpose - a second session was editing that
 * file at the time, and a test does not need to sit in a contended file to
 * do its job.
 */
describe('keeping the plan limits pill fresh', () => {
  const panel = readFileSync(
    path.join(__dirname, '..', 'src', 'sessionPanel', 'index.ts'),
    'utf8'
  );

  it('refreshes when a tab comes back into view, and stands down when it leaves', () => {
    // The case a timer alone misses: a tab that sat in the background with
    // its ticker stopped is exactly the one showing the stalest number. Both
    // directions are asserted - starting without stopping is the bare timer
    // this was built to avoid.
    const viewState = panel.slice(panel.indexOf('onDidChangeViewState'));
    const handler = viewState.slice(0, viewState.indexOf('\n    });'));
    expect(handler).toContain('startLimitsWatch()');
    expect(handler).toContain('stopLimitsWatch()');
  });

  it('stops the timer as well as starting it', () => {
    // A ticker that only ever starts polls an external service from every tab
    // ever opened, visible or not - which is the reason a bare timer was not
    // what got built.
    expect(panel).toContain('clearInterval');
  });

  it('clears the timer when the tab closes', () => {
    // Or it outlives the panel it belongs to, and keeps asking on a session
    // that is gone.
    const disposed = panel.slice(panel.indexOf('this.panel.onDidDispose('));
    expect(disposed.slice(0, disposed.indexOf('\n    });'))).toContain('stopLimitsWatch');
  });

  it('goes through the throttle rather than asking on every event', () => {
    expect(panel).toContain('shouldRefreshLimits(');
  });
});

/**
 * The reading a NEW tab shows while its own is still on the way.
 *
 * A tab's own reading is 2.4s away when it opens
 * (`scripts/probe-warmup-order.mjs`), which is long enough that the pill read
 * as click-triggered rather than late. The account's windows are the same in
 * every tab, so the previous reading is the obvious thing to draw until the
 * real one lands - provided it is still about the period we are in.
 */
describe('reusing a stored plan-limits reading', () => {
  const now = Date.UTC(2026, 7, 26, 12, 0, 0);
  const minutesAgo = (minutes: number) => now - minutes * 60_000;
  const inHours = (hours: number) => new Date(now + hours * 3_600_000).toISOString();
  const hoursAgo = (hours: number) => new Date(now - hours * 3_600_000).toISOString();

  const reading = (readAt: number) => ({
    readAt,
    limits: {
      available: true,
      fiveHour: { utilization: 20, resetsAt: inHours(3) },
      sevenDay: { utilization: 73, resetsAt: inHours(72) },
    },
  });

  it('keeps the usage credits it was given, for the Fast mode row', () => {
    // Reported 2026-12-18: the row stayed empty in a new tab until its own
    // reading landed, because the reused one came back without credits.
    const credits = { enabled: true, monthlyLimit: 10000, used: 9800, currency: 'USD', balance: null };
    const stored = { ...reading(minutesAgo(5)), limits: { ...reading(minutesAgo(5)).limits, extraUsage: credits } };
    expect(reusablePlanLimits(stored, now)?.extraUsage).toEqual(credits);
    const off = { ...reading(minutesAgo(5)), limits: { ...reading(minutesAgo(5)).limits, extraUsage: null } };
    expect(reusablePlanLimits(off, now)?.extraUsage).toBeNull();
  });

  it('drops credits an older build stored in another shape, and keeps the windows', () => {
    const odd = { ...reading(minutesAgo(5)), limits: { ...reading(minutesAgo(5)).limits, extraUsage: { enabled: 'yes' } } };
    const limits = reusablePlanLimits(odd, now);
    expect(limits?.sevenDay?.utilization).toBe(73);
    expect(limits && 'extraUsage' in limits).toBe(false);
  });

  it('shows a reading taken minutes ago', () => {
    const limits = reusablePlanLimits(reading(minutesAgo(5)), now);
    expect(limits?.fiveHour?.utilization).toBe(20);
    expect(limits?.sevenDay?.utilization).toBe(73);
  });

  it('drops one that has aged out', () => {
    // Yesterday's window reopened this morning: the numbers moved on another
    // machine, or on this one before the window closed.
    expect(reusablePlanLimits(reading(now - LIMITS_REUSE_MS - 1), now)).toBeUndefined();
  });

  it('drops a stamp from the future', () => {
    // A clock correction, not a reading. Trusting it pins a wrong number for
    // as long as the clock stays ahead.
    expect(reusablePlanLimits(reading(now + 60_000), now)).toBeUndefined();
  });

  it('drops a window that has reset since, and keeps the one that has not', () => {
    // The case age cannot see: a 5-hour window that rolled over reads 0% now,
    // so 20% would be a wrong number rather than an old one - while the weekly
    // window beside it is still running and still worth showing.
    const limits = reusablePlanLimits(
      {
        readAt: minutesAgo(2),
        limits: {
          available: true,
          fiveHour: { utilization: 20, resetsAt: hoursAgo(1) },
          sevenDay: { utilization: 73, resetsAt: inHours(72) },
        },
      },
      now
    );
    expect(limits?.fiveHour).toBeNull();
    expect(limits?.sevenDay?.utilization).toBe(73);
  });

  it('shows nothing when every window has reset', () => {
    expect(
      reusablePlanLimits(
        {
          readAt: minutesAgo(2),
          limits: {
            available: true,
            fiveHour: { utilization: 20, resetsAt: hoursAgo(1) },
            sevenDay: { utilization: 73, resetsAt: hoursAgo(2) },
          },
        },
        now
      )
    ).toBeUndefined();
  });

  it('drops a window with no reset time, because there is no way to date it', () => {
    expect(
      reusablePlanLimits(
        {
          readAt: minutesAgo(2),
          limits: { available: true, fiveHour: { utilization: 20, resetsAt: null }, sevenDay: null },
        },
        now
      )
    ).toBeUndefined();
  });

  it('drops a reading the account cannot answer for', () => {
    expect(
      reusablePlanLimits(
        {
          readAt: minutesAgo(2),
          limits: { available: false, fiveHour: null, sevenDay: null },
        },
        now
      )
    ).toBeUndefined();
  });

  it('survives whatever an older build left in global state', () => {
    // It reads what a previous version wrote, which is not a promise about
    // the shape - and a throw here happens on `ready`, before anything draws.
    for (const stored of [undefined, null, 42, 'limits', {}, { limits: null, readAt: now }]) {
      expect(reusablePlanLimits(stored, now)).toBeUndefined();
    }
  });
});

/**
 * The wiring the pure rule above cannot see, in the same source-text shape as
 * the freshness guard: a panel needs a real window, so the only checkable
 * thing here is that the two ends are connected.
 */
describe('filling the plan limits pill before the tab has its own reading', () => {
  const panel = readFileSync(
    path.join(__dirname, '..', 'src', 'sessionPanel', 'index.ts'),
    'utf8'
  );

  it('sends the stored reading as soon as the webview is listening', () => {
    // Not in the constructor: anything posted before `ready` lands on a
    // webview that is not listening yet and simply vanishes.
    const ready = panel.slice(panel.indexOf("case 'ready':"));
    expect(ready.slice(0, ready.indexOf("case '", 1))).toContain('publishStoredPlanLimits()');
  });

  it('keeps every live reading for the next tab', () => {
    // Through `recordLimits` since 2026-08-28: the live tick reads the windows
    // too, inside an answer it wanted for the cost, so the four things a fresh
    // reading implies moved into one place rather than being written twice.
    const publish = panel.slice(panel.indexOf('private async publishPlanLimits('));
    expect(publish.slice(0, publish.indexOf('\n  }'))).toContain('recordLimits(');
    const record = panel.slice(panel.indexOf('private recordLimits('));
    expect(record.slice(0, record.indexOf('\n  }'))).toContain('globalState.update(LIMITS_KEY');
  });

  it('does NOT keep re-writing it while a turn is running', () => {
    // The tick asks every four seconds for windows that move in hours, and
    // that write is disk-backed: without this guard a five-minute turn made
    // seventy-odd of them, and posted seventy-odd re-renders with them.
    const record = panel.slice(panel.indexOf('private recordLimits('));
    expect(record.slice(0, record.indexOf('\n  }'))).toContain('sameLimits(');
    const context = panel.slice(panel.indexOf('private async publishContextUsage('));
    expect(context.slice(0, context.indexOf('\n  }'))).toContain('sameContextUsage(');
  });

  it('puts the stored reading through the age and reset rules', () => {
    // Straight out of global state it could be yesterday's, or about a window
    // that has since rolled over to 0%.
    expect(panel).toContain('reusablePlanLimits(');
  });

  it('prefers this panel own live reading over the stored one', () => {
    // A cold window can mount the webview more slowly than the 2.4s warm-up
    // read, so `ready` can arrive after the real number has already gone out.
    // Through `shownLimits`, which `recordLimits` reads too, so the credits a
    // new tab shows from the stored reading survive its first live reply.
    const stored = panel.slice(panel.indexOf('private publishStoredPlanLimits('));
    expect(stored.slice(0, stored.indexOf('\n  }'))).toContain('this.shownLimits()');
    const shown = panel.slice(panel.indexOf('private shownLimits('));
    expect(shown.slice(0, shown.indexOf('\n  }'))).toContain('this.lastLimits ??');
    const record = panel.slice(panel.indexOf('private recordLimits('));
    expect(record.slice(0, record.indexOf('\n  }'))).toContain('withKnownCredits(reading, this.shownLimits())');
  });
});

describe('whether a path the stream named is one we may read', () => {
  // `readMemoryFile` reads whatever absolute path a memory_recall frame names,
  // with no user gesture in the loop, and posts the contents into the panel -
  // which, with remote control on, is also a channel back off the machine.
  // Memory files really do live outside the workspace (`~/.claude/...`), so
  // the answer is not "refuse absolute paths" but "these two roots and no
  // others".
  const roots = ['/home/me/proj', '/home/me/.claude'];

  it('allows a file under an allowed root', () => {
    expect(withinRoots('/home/me/proj/src/a.ts', roots)).toBe(true);
    expect(withinRoots('/home/me/.claude/CLAUDE.md', roots)).toBe(true);
  });

  it('refuses anything outside them', () => {
    expect(withinRoots('/etc/passwd', roots)).toBe(false);
    expect(withinRoots('/home/me/.ssh/id_rsa', roots)).toBe(false);
    expect(withinRoots('/home/me/.claude.bak/notes.md', roots)).toBe(false);
  });

  it('is not fooled by a root that is a string prefix of another folder', () => {
    // The bug a naive startsWith would have: `proj` also prefixes
    // `proj-secrets`, and that is a different directory entirely.
    expect(withinRoots('/home/me/proj-secrets/keys.txt', roots)).toBe(false);
  });

  it('resolves .. before deciding, rather than after', () => {
    expect(withinRoots('/home/me/.claude/../.ssh/id_rsa', roots)).toBe(false);
    expect(withinRoots('/home/me/proj/src/../a.ts', roots)).toBe(true);
    // Climbing out and back in is fine: it lands inside.
    expect(withinRoots('/home/me/proj/../proj/a.ts', roots)).toBe(true);
  });

  it('reads a backslash path as the same path', () => {
    // String.raw so the separators are separators. Written as ordinary
    // literals these collapse into escapes - '\r' is a carriage return and
    // '\s' is just an s - which makes the test pass or fail for reasons that
    // have nothing to do with paths.
    expect(withinRoots(String.raw`C:\repo\src\a.ts`, ['C:/repo'])).toBe(true);
    expect(withinRoots(String.raw`C:\other\a.ts`, ['C:/repo'])).toBe(false);
    // Mixed, which is what a Windows path pasted into a posix-ish tool looks
    // like.
    expect(withinRoots(String.raw`C:\repo/src\a.ts`, ['C:/repo'])).toBe(true);
  });

  it('ignores case on a Windows root, and only there', () => {
    // A drive letter means a case-insensitive filesystem. A posix root does
    // not, and being permissive there would be a hole rather than a kindness.
    expect(withinRoots('c:/Repo/src/a.ts', ['C:/repo'])).toBe(true);
    expect(withinRoots('/home/me/PROJ/a.ts', roots)).toBe(false);
  });

  it('refuses a root nobody supplied', () => {
    expect(withinRoots('/home/me/proj/a.ts', [])).toBe(false);
    expect(withinRoots('', roots)).toBe(false);
  });

  it('does not let a root of / allow everything by accident', () => {
    // A trailing separator on the root used to be the difference between
    // "/home/me/proj" and "/home/me/proj/", and one of the two would not match.
    expect(withinRoots('/home/me/proj/a.ts', ['/home/me/proj/'])).toBe(true);
  });
});

describe('images arriving from the webview', () => {
  // They go straight to the Messages API, and the media type is sent as stated
  // rather than sniffed, so each is checked on arrival.
  const png = { mediaType: 'image/png', data: 'aGVsbG8=' };

  it('keeps a well-formed one', () => {
    expect(safeImages([png])).toEqual([png]);
  });

  it('drops a media type the API does not take', () => {
    expect(safeImages([{ mediaType: 'image/svg+xml', data: 'aGk=' }])).toEqual([]);
    expect(safeImages([{ mediaType: 'text/html', data: 'aGk=' }])).toEqual([]);
  });

  it('drops anything that is not a base64 string', () => {
    expect(safeImages([{ mediaType: 'image/png', data: 123 }])).toEqual([]);
    expect(safeImages([{ mediaType: 'image/png' }])).toEqual([]);
    // A data-url prefix means the sender did not strip it, and passing it on
    // sends the model the letters "data:image/png;base64," as image bytes.
    expect(safeImages([{ mediaType: 'image/png', data: 'data:image/png;base64,aGk=' }])).toEqual([]);
  });

  it('drops one over the size ceiling rather than sending it', () => {
    const huge = { mediaType: 'image/png', data: 'A'.repeat(40 * 1024 * 1024) };
    expect(safeImages([huge])).toEqual([]);
  });

  it('keeps the good ones when only some are bad', () => {
    // A malformed entry must not take a real attachment down with it.
    expect(safeImages([png, { mediaType: 'image/tiff', data: 'aGk=' }, png])).toEqual([png, png]);
  });

  it('answers with an empty list for anything that is not a list', () => {
    expect(safeImages(undefined)).toEqual([]);
    expect(safeImages(null)).toEqual([]);
    expect(safeImages('aGk=')).toEqual([]);
    expect(safeImages({ mediaType: 'image/png', data: 'aGk=' })).toEqual([]);
  });
});

/**
 * Two readings compared, so an unchanged one costs nothing.
 *
 * Since the live tick (2026-08-28) both of these are asked several times a
 * minute while a turn runs, and every answer is a fresh object - so posting
 * whatever comes back is a full panel re-render, and for the windows a
 * disk-backed `globalState` write, to redraw a number that has not moved.
 */
describe('whether a fresh reading actually says anything new', () => {
  const window = (utilization: number | null, resetsAt: string | null = '2026-08-29T01:00:00Z') => ({
    utilization,
    resetsAt,
  });
  const limits = (over = {}) => ({
    available: true,
    fiveHour: window(84),
    sevenDay: window(46),
    ...over,
  });

  it('has nothing to compare against the first time', () => {
    expect(sameLimits(undefined, limits())).toBe(false);
    expect(sameContextUsage(undefined, { used: 1, max: 2, percentage: 50, categories: [] })).toBe(false);
  });

  it('sees through a fresh object carrying the same windows', () => {
    expect(sameLimits(limits(), limits())).toBe(true);
    expect(sameLimits(limits({ fiveHour: null }), limits({ fiveHour: null }))).toBe(true);
  });

  it('notices a window that moved, appeared, or reset at a different time', () => {
    expect(sameLimits(limits(), limits({ fiveHour: window(85) }))).toBe(false);
    expect(sameLimits(limits(), limits({ sevenDay: window(46, null) }))).toBe(false);
    expect(sameLimits(limits({ sevenDay: null }), limits())).toBe(false);
    expect(sameLimits(limits(), limits({ available: false }))).toBe(false);
  });

  it('settles the context reading on the two numbers the percentage comes from', () => {
    const usage = { used: 52_001, max: 1_000_000, percentage: 26, categories: [] };
    expect(sameContextUsage(usage, { ...usage, categories: [{ name: 'x', tokens: 1 }] })).toBe(true);
    expect(sameContextUsage(usage, { ...usage, used: 53_062 })).toBe(false);
    expect(sameContextUsage(usage, { ...usage, max: 200_000 })).toBe(false);
    // Same size, different hands: the tooltip says who set it.
    expect(sameContextUsage({ ...usage, source: 'model-default' }, { ...usage, source: 'settings' })).toBe(false);
  });

  it('makes no claim about an Auto window before the first turn settles it', () => {
    // Measured 2026-12-03: a reopened conversation read 1M / Auto, then 400K.
    const usage = { used: 284_000, max: 1_000_000, percentage: 28, categories: [] };
    expect(preTurnReading({ ...usage, source: 'model-default' })).not.toHaveProperty('source');
    expect(preTurnReading({ ...usage, source: 'experiment' })).not.toHaveProperty('source');
    expect(preTurnReading({ ...usage, source: 'settings' }).source).toBe('settings');
    expect(preTurnReading({ ...usage, source: 'env' }).source).toBe('env');
    expect(preTurnReading({ ...usage, source: 'model-default' }).max).toBe(1_000_000);
  });
});

/**
 * The two lines of panel wiring `TabTitle` cannot check for itself.
 *
 * Read from source rather than exercised, the same shape as the plan-limits
 * guard above: `resume()` and `nameFromCli` both need a real VS Code window.
 *
 * This is the coverage the refactor would otherwise have removed. The four
 * assertions it replaced read the panel's source
 * because there was nowhere else to read it from; the table above replaces
 * them for everything `TabTitle` decides, and these two cover what is left -
 * that the panel calls it in the right place and with the right method.
 */
describe('the panel wiring TabTitle cannot see', () => {
  const panel = readFileSync(
    path.join(__dirname, '..', 'src', 'sessionPanel', 'index.ts'),
    'utf8'
  );

  it('hands a resumed tab over before it looks the session up', () => {
    // Both halves matter. Not calling `adopt` at all leaves the tab unlocked,
    // so the next message renames an existing conversation to its own first
    // line; calling it after the `await` leaves a window in which a name
    // generated for the conversation the tab just left is written to the one
    // it was handed. That window is the bug this class was extracted for.
    const resume = panel.slice(panel.indexOf('async resume(sessionId: string)'));
    const body = resume.slice(0, resume.indexOf('const known = await getSessionInfo'));
    expect(body).toContain('this.tabTitle.adopt(sessionId);');
  });

  it('wears a proposed title rather than naming the tab a second time', () => {
    // `propose()` has already named the tab and moved the generation;
    // passing its answer to `setTitle` would do both again.
    const naming = panel.slice(panel.indexOf('const tab = this.tabTitle.propose('));
    const body = naming.slice(0, naming.indexOf('\n  }'));
    expect(body).toContain('this.wearTitle(tab);');
    expect(body, 'a proposed title went back through setTitle').not.toContain(
      'this.setTitle('
    );
  });

  it("reads the title by the tab's own session, not the panel's last-known id", () => {
    // After a /clear the panel's id is still the conversation being left
    // until the next init frame, and a title read by it would name the new
    // conversation after the old one. `TabTitle` drops its id on a reset.
    const naming = panel.slice(panel.indexOf('private async nameFromCli()'));
    const body = naming.slice(0, naming.indexOf('\n  }'));
    expect(body).toContain('const id = this.tabTitle.sessionId;');
    expect(body).not.toContain('getSessionInfo(this.sessionId');
  });

  it('offers a name to the live CLI before it writes the transcript', () => {
    // The transcript alone does not hold for a live session: the CLI goes on
    // appending its own title after the name, and the next read of the
    // session returns the CLI's (`scripts/probe-rename-shadow.mjs`).
    const naming = panel.slice(panel.indexOf('private async nameSession('));
    const body = naming.slice(0, naming.indexOf('\n  }'));
    const live = body.indexOf('this.sessionManager.renameLive(title, sessionId)');
    const written = body.indexOf('await renameSession(sessionId, title');
    expect(live).toBeGreaterThan(-1);
    expect(written).toBeGreaterThan(live);
  });

  it('writes a name typed before the session started once the init frame brings its id', () => {
    const claim = panel.slice(panel.indexOf('const typed = this.tabTitle.claimId(id);'));
    expect(claim.slice(0, 120)).toContain('void this.nameSession(id, typed);');
  });

  it('sends every rename through the one path', () => {
    // Three places used to call the SDK's `renameSession` themselves. One
    // does now, so a rename cannot go round the live CLI again.
    expect(panel.split('await renameSession(').length - 1).toBe(1);
    const fromList = panel.slice(panel.indexOf('private async renameSessionById('));
    const body = fromList.slice(0, fromList.indexOf('\n  }'));
    expect(body).toContain('await open.renameTo(trimmed);');
    expect(body).toContain('await this.nameSession(sessionId, trimmed);');
  });
});

describe('a usage reading that leaves the credits out', () => {
  // Measured 2026-12-18 (scripts/probe-rate-limit-frame.mjs): a usage reply
  // after a turn can come back with only the windows, answered from the CLI's
  // own cache, and the Fast mode row went blank on it.
  const credits = { enabled: false, monthlyLimit: null, used: null, currency: null, balance: null };
  const before = { available: true, fiveHour: null, sevenDay: { utilization: 64, resetsAt: null }, extraUsage: credits };

  it('keeps the credits the last reading had', () => {
    const sparse = { available: true, fiveHour: null, sevenDay: { utilization: 65, resetsAt: null } };
    expect(withKnownCredits(sparse, before)).toEqual({ ...sparse, extraUsage: credits });
  });

  it('takes the new reading whole when it says anything about credits, null included', () => {
    const none = { ...before, extraUsage: null };
    expect(withKnownCredits(none, before)).toBe(none);
  });

  it('keeps nothing for a reading plan limits do not apply to', () => {
    // An API key or Bedrock after a subscription in the same tab: the old
    // account's money is not this session's.
    const unavailable = { available: false, fiveHour: null, sevenDay: null };
    expect(withKnownCredits(unavailable, before)).toBe(unavailable);
  });

  it('has nothing to keep without an earlier reading', () => {
    const sparse = { available: true, fiveHour: null, sevenDay: null };
    expect(withKnownCredits(sparse, undefined)).toBe(sparse);
  });
});

