/**
 * What the panel is checked to look like and do. One entry per state worth
 * seeing; each gets a screenshot in both themes and whatever assertions the
 * state can carry.
 *
 * Add a scenario in the same change that adds a feature. A screenshot nobody
 * generated is a state nobody has ever looked at.
 *
 * Each scenario is given a small toolkit, not the raw page:
 *   post(message)   - a HostToWebviewMessage, exactly as the host sends it
 *   stream(...msgs) - SDK messages, the way they arrive over the session
 *   type(text)      - put text in the composer
 *   pasteImages(..) - paste generated PNGs, through the real paste event
 *   click(text)     - click the button with that label
 *   sent()          - everything the webview has posted back to the host
 *   $$(selector)    - matching elements' text, for assertions
 *   count(selector)
 */

/** The panel's defaults, for scenarios that need to change one of them. */
const SETTINGS = {
  model: 'default',
  effort: 'high',
  permissionMode: 'acceptEdits',
  sendMode: 'steer',
  liveView: 'lines',
  planFirst: false,
  showActivity: true,
  planning: true,
  showCost: true,
  showTokens: true,
  expandTools: false,
};

/** An assistant message, the shape the SDK actually emits. */
const assistant = (...content) => ({
  type: 'assistant',
  parent_tool_use_id: null,
  message: { content },
});

const fromAgent = (id, ...content) => ({
  type: 'assistant',
  parent_tool_use_id: id,
  message: { content },
});

/**
 * Open the Settings drop-up.
 *
 * The four pickers stopped being four triggers in 91ace4e and became rows
 * inside this one menu, and the three scenarios that reached for them by
 * `getByTitle('Model')` and `getByTitle('Sending while Claude is working')`
 * went on doing so. A row in the menu is a div with no `title` attribute, so
 * those matched nothing and the scenarios had been failing ever since. The
 * only `title` left on this side of the composer is the trigger's own.
 */
const openSettings = async (page) => {
  await page.getByTitle('Settings').click();
  await page.waitForTimeout(120);
};

/**
 * Open the list a Settings row owns.
 *
 * By its label and exactly - a substring match would take "Model" from the
 * submenu it is about to open, and the point of clicking is to get there.
 */
const openRow = async (page, label) => {
  await page.getByText(label, { exact: true }).click();
  await page.waitForTimeout(120);
};

export const scenarios = [
  {
    name: 'empty',
    note: 'A tab that has just opened.',
    async run({ count, expect }) {
      expect(await count('.empty'), 1, 'the empty state is shown');
      expect(await count('.composer textarea'), 1, 'the composer is ready');
    },
  },

  {
    name: 'session-history',
    note: 'Past sessions offered where a blank tab asks the question.',
    async run({ post, expect, count, $$ }) {
      const hour = 3600000;
      await post({
        type: 'sessions',
        sessions: [
          { sessionId: 's1', summary: 'why is the ingest CPU spiking?', lastModified: Date.now() - 4 * 60000 },
          { sessionId: 's2', summary: 'audit the six client packages', lastModified: Date.now() - 3 * hour },
          { sessionId: 's3', summary: 'move attachments to a presigned PUT', lastModified: Date.now() - 30 * hour },
        ],
      });
      expect(await count('.history-row'), 3, 'the recent sessions are offered');
      expect(
        await $$('.history-when'),
        ['4m ago', '3h ago', '1d ago'],
        'roughly when, which is the question being asked'
      );

    },
  },

  {
    name: 'session-restoring',
    note: 'What a tab shows while its conversation is read off disk.',
    async run({ post, expect, count, $$ }) {
      await post({ type: 'restoring' });
      expect(await count('.restoring'), 1, 'it says what it is doing');
      const [text] = await $$('.restoring');
      expect(text, 'Reopening the session', 'plainly');
      expect(await count('.empty-title'), 0, 'and not the greeting for a new tab');
    },
  },

  {
    name: 'session-resume',
    note: 'Reopening one puts its conversation back on screen.',
    async run({ post, page, sent, expect, count }) {
      await post({
        type: 'sessions',
        sessions: [
          { sessionId: 's1', summary: 'why is the ingest CPU spiking?', lastModified: Date.now() },
        ],
      });
      await page.locator('.history-row').first().click();
      const [asked] = await sent();
      expect(asked.type, 'resumeSession', 'clicking one asks the host to reopen it');
      expect(asked.sessionId, 's1', 'the one that was clicked');

      // Reading a session off disk takes a moment, and an empty panel means
      // the history list - so picking one flashed the list it came from.
      await post({ type: 'restoring' });
      expect(await count('.restoring'), 1, 'the tab says it is reopening');
      expect(await count('.history'), 0, 'instead of the list it was picked from');

      // The stored messages fold through the same reducer as the live stream:
      // SessionMessage carries the fields it already reads, so nothing
      // translates them.
      await post({
        type: 'history',
        messages: [
          { type: 'user', parent_tool_use_id: null, message: { content: 'why is the ingest CPU spiking?' } },
          {
            type: 'assistant',
            parent_tool_use_id: null,
            message: { content: [{ type: 'text', text: 'It was one large file, not traffic.' }] },
          },
        ],
      });
      // The host says which session this tab now shows, without waiting for a
      // turn: the init frame carrying the id arrives only when one starts, so
      // a session reopened and not written to would leave the next reload
      // nothing to restore, and it would come back to this list.
      await post({ type: 'sessionId', sessionId: 's1' });
      expect(
        await page.evaluate(() => window.__state?.sessionId),
        's1',
        'and the tab remembers which session it is showing'
      );

      expect(await count('.restoring'), 0, 'the wait ends when the conversation arrives');
      expect(await count('.history'), 0, 'the list goes once a session is open');
      expect(await count('.turn-user'), 1, 'and the stored conversation is on screen');
      expect(await count('.turn-text'), 1, 'both sides of it');
    },
  },

  {
    name: 'attachments',
    note: 'Three dropped files and two pasted images waiting to be sent.',
    async run({ post, pasteImages, expect, count, $$, page }) {
      await post({ type: 'workspace', root: 'c:/m00nsolutions' });
      await post({
        type: 'attachPaths',
        paths: [
          'webview-ui/src/components/Composer.tsx',
          'src/filePaths.ts',
          'src/a-file-with-a-really-long-name-that-should-be-clipped.ts',
        ],
      });
      await pasteImages(['#d97757', '#4a6fa5']);

      expect(await count('.chip'), 5, 'five chips');
      expect(await count('.chip-file'), 3, 'three of them are files');
      expect(await count('.chip-image'), 2, 'two of them are images');
      expect(
        await $$('.chip-file .chip-name'),
        ['Composer.tsx', 'filePaths.ts', 'a-file-with-a-really-long-name-that-should-be-clipped.ts'],
        'a file chip is labelled with the file name'
      );
      // The path is what the model gets, so it must still be reachable.
      expect(
        await page.locator('.chip-file').first().getAttribute('title'),
        'webview-ui/src/components/Composer.tsx',
        'the full path is the tooltip'
      );
      // A long name has to be cut rather than stretch the chip across the panel.
      const clipped = await page.locator('.chip-file .chip-name').last().evaluate((el) => ({
        overflowing: el.scrollWidth > el.clientWidth,
        chipWidth: el.closest('.chip').getBoundingClientRect().width,
      }));
      expect(clipped.overflowing, true, 'the long name is clipped');
      expect(clipped.chipWidth <= 260, true, 'the chip stays chip-sized');
      // Both kinds are the same pill, so the row has one height. A flex row
      // makes every item as tall as the tallest unless told not to, which is
      // how a thumbnail once inflated every pill beside it into an oval.
      const heights = await page.evaluate(() => [
        ...new Set(
          [...document.querySelectorAll('.chip')].map((el) =>
            Math.round(el.getBoundingClientRect().height)
          )
        ),
      ]);
      expect(heights.length, 1, `every chip is the same height (saw ${heights.join(', ')})`);
      expect(heights[0] < 32, true, `and it is pill-height (was ${heights[0]})`);
      // An image says its own size: two screenshots of one window share a name
      // and, at 16px, a thumbnail. The harness draws them 240x120.
      expect(await $$('.chip-meta'), ['240×120', '240×120'], 'each image states its size');

      // 16px tells two screenshots apart and does not show what either is.
      await page.locator('.chip-open').first().click();
      expect(await count('.lightbox'), 1, 'clicking the thumbnail opens it');
      await page.locator('.lightbox').click();
      expect(await count('.lightbox'), 0, 'and clicking away closes it');
      // The x is a separate target: one is "look at this", the other is "get
      // rid of it", and a chip that does both from one surface does the wrong.
      await page.locator('.chip-image .chip-remove').first().click();
      expect(await count('.chip-image'), 1, 'the x still removes rather than opens');
    },
  },

  {
    name: 'attachments-send',
    note: 'What a message with attachments actually asks the host to send.',
    async run({ post, pasteImages, type, click, sent, expect }) {
      await post({ type: 'workspace', root: 'c:/m00nsolutions' });
      await post({ type: 'attachPaths', paths: ['src/a.ts', 'my docs/b.ts'] });
      await pasteImages(['#d97757']);
      await type('what is wrong here?');
      await click('Send');

      const [message] = await sent();
      expect(message.type, 'sendUserMessage', 'one send was asked for');
      // Paths lead, on their own line: the model reads what it is looking at
      // before it reads the question. A path with a space stays one path.
      expect(
        message.text,
        'src/a.ts "my docs/b.ts"\nwhat is wrong here?',
        'paths lead, then the question'
      );
      expect(message.images.length, 1, 'the image travels as a block');
      expect(message.images[0].mediaType, 'image/png', 'with its media type stated');
    },
  },

  {
    name: 'attachment-removal',
    note: 'Taking one attachment back out, and clearing the lot.',
    async run({ post, page, expect, count }) {
      // The third is a repeat of the first, in the SAME drop: selecting a file
      // twice in the explorer is a slip, not a request for two chips.
      await post({ type: 'attachPaths', paths: ['src/a.ts', 'src/b.ts', 'src/a.ts'] });
      expect(await count('.chip'), 2, 'a repeat inside one drop is not attached twice');
      await post({ type: 'attachPaths', paths: ['src/a.ts'] });
      expect(await count('.chip'), 2, 'nor is a repeat across two drops');

      await page.locator('.chip-file .chip-remove').first().click();
      expect(await count('.chip'), 1, 'removing one removes exactly one');

      // With one left there is nothing worth a Clear: its own x is nearer.
      expect(await count('.chips-clear'), 0, 'Clear is not offered for one chip');

      await post({ type: 'attachPaths', paths: ['src/c.ts', 'src/d.ts'] });
      expect(await count('.chip'), 3, 'more can be added afterwards');
      expect(await count('.chips-clear'), 1, 'and now Clear earns its place');
      // Not a raised grey box: an unstyled button is what the browser draws
      // when a rule goes missing, and it looks like a mistake beside the chips.
      const clear = await page.locator('.chips-clear').evaluate((el) => {
        const style = getComputedStyle(el);
        return { border: style.borderTopStyle, background: style.backgroundColor };
      });
      expect(clear.border, 'none', 'Clear carries no border');
      expect(clear.background, 'rgba(0, 0, 0, 0)', 'and no fill');
      await page.locator('.chips-clear').click();
      expect(await count('.chips'), 0, 'Clear takes the whole block away');

      // Left with an empty block the screenshot shows nothing, and the point
      // of this one is the row and its Clear.
      await post({ type: 'attachPaths', paths: ['src/a.ts', 'src/b.ts', 'src/c.ts'] });
      expect(await count('.chip'), 3, 'and it starts again from empty');
    },
  },

  {
    name: 'mentions',
    note: 'Typing @ to reach a file without leaving the keyboard.',
    async run({ post, page, type, sent, expect, count, $$ }) {
      await post({ type: 'workspace', root: '/repo' });
      await type('look at @Comp');

      const [request] = await sent();
      expect(request.type, 'findFiles', 'the host is asked as the name is typed');
      expect(request.query, 'Comp', 'with what has been typed so far');

      await post({
        type: 'fileMatches',
        token: request.token,
        paths: [
          'docs/composer-notes.md',
          'src/components/Composer.tsx',
          'src/components/deep/Composer.helpers.ts',
        ],
        recent: [],
      });
      expect(await count('.mention'), 3, 'the matches are offered');
      // A hit on the file name outranks one buried in a path; among equals the
      // tighter name wins, and "composer-notes.md" is a shorter name than
      // "Composer.helpers.ts" even though it is the less useful file.
      expect(
        await $$('.mention-name'),
        ['Composer.tsx', 'composer-notes.md', 'Composer.helpers.ts'],
        'ranked'
      );
      expect(await count('.mention.active'), 1, 'one is highlighted to start');

      // The list owns these keys while it is open.
      await page.locator('.composer textarea').press('ArrowDown');
      expect(await $$('.mention.active .mention-name'), ['composer-notes.md'], 'arrows move it');
      await page.locator('.composer textarea').press('ArrowUp');
      expect(await $$('.mention.active .mention-name'), ['Composer.tsx'], 'and wrap back');

      await page.locator('.composer textarea').press('Enter');
      // Enter chose a file rather than sending a message that names none.
      expect((await sent()).filter((m) => m.type === 'sendUserMessage'), [], 'nothing was sent');
      expect(await count('.mentions'), 0, 'the list closed');
      expect(await $$('.chip-file .chip-name'), ['Composer.tsx'], 'it became a chip');
      // The path is not left in the text as well, which would send it twice.
      expect(
        await page.locator('.composer textarea').inputValue(),
        'look at ',
        'and the @Comp is gone from the draft'
      );

      // The screenshot's whole point is the list, and by now it is closed.
      await type('and @Compo');
      const [, second] = (await sent()).filter((message) => message.type === 'findFiles');
      await post({
        type: 'fileMatches',
        token: second.token,
        paths: ['src/components/Composer.tsx', 'src/components/Composer.module.css'],
        recent: [],
      });
      expect(await count('.mention'), 2, 'the list is open for the picture');
    },
  },

  {
    name: 'mentions-recent',
    note: 'A bare @ answers with what was recently looked at.',
    async run({ post, type, sent, expect, count, $$ }) {
      await post({ type: 'workspace', root: '/repo' });
      await type('@');

      const [request] = await sent();
      expect(request.query, '', 'the host is asked with an empty query');

      // Recency, not the alphabet: a bare @ in a fresh workspace once listed
      // eight readmes out of node_modules, which is the least useful list it
      // is possible to build.
      const recent = [
        'api/ingest/attachments.mjs',
        'src/constants/limits.mjs',
        'docs/ROADMAP.md',
      ];
      await post({ type: 'fileMatches', token: request.token, paths: recent, recent });
      expect(await count('.mention'), 3, 'the recent files are offered');
      expect(
        await $$('.mention-path'),
        recent,
        'in the order they were last looked at, not sorted'
      );
    },
  },

  {
    name: 'slash-commands',
    note: 'The CLI hands over 84 flat names; the panel sorts them into piles.',
    async run({ post, page, type, expect, count, $$ }) {
      await post({
        type: 'commands',
        commands: [
          {
            name: 'Explore',
            // The init frame names agents and says nothing else about them.
            description: '',
            group: 'Agents',
            insert: 'Use the Explore agent to ',
          },
          { name: 'clear', description: 'Clear the conversation', group: 'Commands' },
          { name: 'verify-ui', description: 'Visual QA gate for a UI change', group: 'Skills' },
          {
            name: 'superpowers:brainstorming',
            description: 'Explore intent before building',
            group: 'Skills',
          },
          {
            name: 'mcp__tracker__explain_failure',
            description: 'Work out why a test failed',
            group: 'Prompts',
          },
        ],
      });

      await type('/');
      expect(await count('.mention'), 5, 'a bare slash offers everything');
      // Skills first: they are what someone wrote or installed. The built-ins
      // are mostly things this panel already has a control for.
      // Read from textContent, so the source case - the uppercase is CSS.
      expect(
        await $$('.mention-group'),
        ['Agents', 'Skills', 'Skills', 'Prompts', 'Commands'],
        'sorted into piles: agents, then skills, then prompts, then built-ins'
      );

      await type('/brain');
      expect(await count('.mention'), 1, 'typing narrows it');
      // People type the command half, not the plugin that ships it.
      expect(
        await $$('.mention-name'),
        ['/superpowers:brainstorming'],
        'and matches the command half of a plugin command'
      );

      await page.locator('.composer textarea').press('Enter');
      expect(
        await page.locator('.composer textarea').inputValue(),
        '/superpowers:brainstorming ',
        'Enter chooses it and leaves room for arguments'
      );
      expect(await count('.mentions'), 0, 'and the list closes');

      // An agent is not a command: nothing here can run one, so picking it
      // writes the ask rather than pretending to invoke something.
      await type('/Expl');
      await page.locator('.composer textarea').press('Enter');
      expect(
        await page.locator('.composer textarea').inputValue(),
        'Use the Explore agent to ',
        'picking an agent writes the ask instead'
      );

      // Reopened for the picture: a closed list is not what this is about.
      await type('/');
      expect(await count('.mention'), 5, 'and the full list is in the screenshot');

      // Floating above the composer, not inside it: in the flow a long list
      // pushed the input down and turned the composer into a panel.
      const layout = await page.evaluate(() => {
        const list = document.querySelector('.mentions').getBoundingClientRect();
        const composer = document.querySelector('.composer').getBoundingClientRect();
        const input = document.querySelector('.composer textarea').getBoundingClientRect();
        return {
          above: Math.round(list.bottom) <= Math.round(composer.top) + 1,
          composerHeight: Math.round(composer.height),
          inputTop: Math.round(input.top),
          // In ROWS, not pixels: the cap is a fraction of the panel, so a
          // pixel figure only describes the window the check happened to run in.
          rows: Math.floor(
            Number.parseFloat(getComputedStyle(document.querySelector('.mentions')).maxHeight) /
              document.querySelector('.mention').getBoundingClientRect().height
          ),
        };
      });
      expect(layout.above, true, 'it sits above the composer');
      expect(layout.composerHeight < 140, true, `and the composer keeps its size (${layout.composerHeight}px)`);
      // Enough rows that the grouping is still visible rather than scrolled
      // past - the point of grouping is seeing which pile a thing is in.
      expect(layout.rows >= 12, true, `with room for a real list (${layout.rows} rows)`);

      // A rule where one pile ends. The label on every row says which pile a
      // row is in; only the line says where the boundary falls.
      expect(await count('.mention-first'), 3, 'each new group starts with a rule');
      expect(
        await page.evaluate(() =>
          [...document.querySelectorAll('.mention')].map((el) =>
            el.classList.contains('mention-first')
          )
        ),
        [false, true, false, true, true],
        'and never above the first row'
      );
      // An agent has no description to give, so it is not given a fake one.
      expect(await count('.mention .mention-path'), 4, 'only the rows that have something to say');
    },
  },

  {
    name: 'active-file',
    note: 'What the editor is showing, offered without being asked for.',
    async run({ post, type, click, sent, expect, count, $$, page }) {
      await post({ type: 'workspace', root: 'c:/m00nsolutions' });
      await post({
        type: 'activeFile',
        file: { path: 'my-app/api/orders.mjs', startLine: 42, endLine: 51 },
      });
      expect(await count('.chip-active'), 1, 'the editor selection is offered');
      expect(await $$('.chip-active .chip-name'), ['orders.mjs'], 'named by the file');
      expect(await $$('.chip-active .chip-meta'), ['42-51'], 'with the selected lines');
      expect(
        await page.locator('.chip-active').getAttribute('title'),
        'Showing Claude your current file selection (my-app/api/orders.mjs:42-51)',
        'and says where it came from'
      );
      // Nothing labels the block: the chips say what they are, and what this
      // one is comes from its tooltip rather than a line of prose above it.
      expect(await count('.chips-head'), 0, 'no header');
      expect(await count('.chips-clear'), 0, 'and nothing to clear with one chip');

      await type('what is this doing?');
      await click('Send');
      const [message] = await sent();
      expect(
        message.text,
        'my-app/api/orders.mjs:42-51 (selected in the editor)\nwhat is this doing?',
        'it travels labelled, so ambient context is not read as a request'
      );
    },
  },

  {
    name: 'active-file-dismissed',
    note: 'Waving the editor context away, and it coming back on the next file.',
    async run({ post, expect, count, page }) {
      await post({ type: 'activeFile', file: { path: 'src/a.ts', startLine: 3, endLine: 3 } });
      await page.locator('.chip-active .chip-remove').click();
      expect(await count('.chip-active'), 0, 'dismissed');

      await post({ type: 'activeFile', file: { path: 'src/a.ts', startLine: 3, endLine: 3 } });
      expect(await count('.chip-active'), 0, 'and stays dismissed for that same view');

      // Dismissing is about this view, not about the feature.
      await post({ type: 'activeFile', file: { path: 'src/b.ts' } });
      expect(await count('.chip-active'), 1, 'but the next file is offered again');
      expect(await count('.chip-active .chip-meta'), 0, 'with no lines when none are selected');
    },
  },

  {
    name: 'attachment-refused',
    note: 'Only size refuses a paste - type stopped mattering once every type got a disk route.',
    async run({ pasteFile, expect, count, $$, sent }) {
      // 25 MB is the transport's own ceiling (`MAX_ATTACHMENT_BYTES` in
      // `src/types.ts`), not the API's - there is no path to send instead of
      // the bytes, so this is the one paste that is still refused outright.
      await pasteFile({ name: 'huge.png', type: 'image/png', bytes: 25 * 1024 * 1024 + 1 });
      expect(await count('.attach-error'), 1, 'an oversized paste is still refused');
      const [message] = await $$('.attach-error');
      expect(message.includes('huge.png'), true, 'it names the file');
      expect(await count('.chip'), 0, 'and nothing was attached');

      // A type the API cannot inline used to be refused outright - it now
      // takes the disk route like any other file (`routeFor` in
      // `webview-ui/src/attachments.ts`), so nothing on screen complains and
      // the bytes go to the host to write instead.
      await pasteFile({ name: 'diagram.bmp', type: 'image/bmp', bytes: 64 });
      expect(await count('.attach-error'), 0, 'an unsupported type is not refused any more');
      const saved = (await sent()).filter((m) => m.type === 'saveAttachment');
      expect(saved.length, 1, 'it is handed to the host to write to disk instead');
      expect(saved[0].name, 'diagram.bmp', 'under its own name');
    },
  },

  {
    name: 'transcript',
    note: 'A finished turn: question, thinking, a tool call, an answer.',
    async run({ post, stream, expect, count }) {
      await post({ type: 'attachPaths', paths: ['src/passRate.js'] });
      await stream(
        { type: 'user', parent_tool_use_id: null, message: { content: 'how is the pass rate defined?' } },
        assistant({ type: 'thinking', thinking: 'The definition lives in one file; read that.' }),
        assistant({ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'src/passRate.js' } }),
        {
          type: 'user',
          parent_tool_use_id: null,
          message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] },
        },
        assistant({
          type: 'text',
          text: 'It is `(paid + free) / total`, and **total already excludes skipped**.',
        })
      );
      expect(await count('.turn-user'), 1, 'the question is in the transcript');
      expect(await count('.turn-text'), 1, 'so is the answer');
      expect(await count('.fold.thinking'), 1, 'thinking is there, folded away');
      // Markdown is parsed once the block is complete, not left as characters.
      expect(await count('.turn-text code'), 1, 'the answer renders as markdown');
    },
  },

  {
    name: 'code-blocks',
    note: 'Fenced code: coloured, named, and copyable. Untagged stays plain.',
    async run({ stream, click, sent, expect, count, $$ }) {
      const code = [
        'export function passRate(run) {',
        '  // flaky passed on a retry, so the launch is green on it',
        '  return (run.passed + run.flaky) / run.total;',
        '}',
      ].join('\n');

      await stream(
        { type: 'user', parent_tool_use_id: null, message: { content: 'show me the helper' } },
        assistant({
          type: 'text',
          text: [
            'Here it is, and `total` already excludes skipped:',
            '',
            '```ts',
            code,
            '```',
            '',
            'It printed:',
            '',
            '```',
            'pass rate 94.2%',
            '```',
          ].join('\n'),
        })
      );

      expect(await count('.code-block'), 2, 'both fences are blocks');
      expect(await count('.turn-text > .md > code'), 0, 'a fence is not left inline');
      expect((await $$('.code-lang'))[0], 'typescript', 'the tagged one says what it is');
      expect((await $$('.code-lang'))[1], '', 'the untagged one claims nothing');

      // The colouring itself, not merely the frame around it.
      const coloured = await count('.code-block .hljs-keyword');
      expect(coloured > 0, true, `keywords are coloured (${coloured} of them)`);
      expect(await count('.code-block .hljs-comment'), 1, 'so is the comment');

      await click('Copy code');
      const [copy] = await sent();
      expect(copy.type, 'copyText', 'the host is asked to put it on the clipboard');
      // Byte for byte, including the newlines - what is copied is what runs.
      expect(copy.text, code, 'the code as written, without the fence');
      expect((await $$('.code-copy'))[0], 'Copied', 'and the button says so');
    },
  },

  {
    name: 'autoscroll',
    note: 'The newest thing stays in view, including cards that grow late.',
    async run({ post, stream, page, expect }) {
      const atBottom = () =>
        page.evaluate(() => {
          const el = document.querySelector('.stream');
          return el.scrollHeight - el.scrollTop - el.clientHeight < 48;
        });

      await stream(
        { type: 'user', parent_tool_use_id: null, message: { content: 'audit everything' } },
        ...Array.from({ length: 30 }, (_, index) =>
          assistant({ type: 'text', text: `Step ${index + 1}: checked another package.` })
        )
      );
      expect(await atBottom(), true, 'a long conversation stays at its newest end');

      // A subagent card settles AFTER the render that added it. Also a
      // property rather than a proof: the harness posts each message with a
      // pause, so the next post re-scrolls and the old implementation gets
      // away with it. Only the check below actually discriminates.
      await stream(
        assistant({
          type: 'tool_use',
          id: 'a1',
          name: 'Agent',
          input: { subagent_type: 'Explore', description: 'map the ingest upload path' },
        }),
        fromAgent('a1', { type: 'text', text: 'Attachments stream through ingest.' }),
        fromAgent('a1', { type: 'tool_use', id: 't1', name: 'Grep', input: { pattern: 'x' } })
      );
      expect(await atBottom(), true, 'and follows a subagent card that grows late');

      // The pins below the transcript shrink it when they appear, without a
      // single message arriving - something a scroll keyed on the message list
      // cannot see. Held as a property rather than a regression guard: the old
      // implementation passes this one too, because a single pin is smaller
      // than the tolerance below.
      await post({
        type: 'plan',
        items: [
          { title: 'Map the upload path', status: 'in_progress' },
          { title: 'Measure it again', status: 'pending' },
        ],
      });
      expect(await atBottom(), true, 'a pin appearing does not push the newest line out of view');

      // The one that discriminates, verified by putting the old
      // implementation back: scrolled away on purpose, it must stay away.
      // Yanking someone down while they are reading is worse than not
      // following at all.
      await page.evaluate(() => {
        document.querySelector('.stream').scrollTop = 0;
      });
      await page.waitForTimeout(60);
      await stream(assistant({ type: 'text', text: 'One more line while you read.' }));
      expect(await atBottom(), false, 'but it does not drag the reader back');

      // Growth while the reader sits still must not read as scrolling away.
      // This is the case the harness cannot race - the unit tests on
      // nextScrollState cover the ordering - but the property holds here too.
      await page.evaluate(() => {
        const el = document.querySelector('.stream');
        el.scrollTop = el.scrollHeight;
      });
      await page.waitForTimeout(60);
      await stream(
        ...Array.from({ length: 5 }, (_, i) =>
          assistant({ type: 'text', text: `Streaming chunk ${i} arriving under a still scroller.` })
        )
      );
      expect(await atBottom(), true, 'content growing underneath does not unpin it');
      await page.evaluate(() => {
        document.querySelector('.stream').scrollTop = 0;
      });
      await page.waitForTimeout(60);

      // And coming back to the bottom must start it following again.
      await page.evaluate(() => {
        const el = document.querySelector('.stream');
        el.scrollTop = el.scrollHeight;
      });
      await page.waitForTimeout(80);
      await stream(assistant({ type: 'text', text: 'And another once you return.' }));
      expect(await atBottom(), true, 'returning to the bottom resumes following');
    },
  },

  {
    name: 'subagents',
    note: 'Two subagents running, their output in the tree and not the transcript.',
    async run({ stream, expect, count, $$, page }) {
      await stream(
        { type: 'user', parent_tool_use_id: null, message: { content: 'audit the clients' } },
        assistant({
          type: 'tool_use',
          id: 'agent1',
          name: 'Agent',
          input: { subagent_type: 'Explore', description: 'map the client packages' },
        }),
        assistant({
          type: 'tool_use',
          id: 'agent2',
          name: 'Agent',
          input: { subagent_type: 'general-purpose', description: 'check the CI workflows' },
        }),
        fromAgent('agent1', { type: 'text', text: 'Six clients.' }),
        fromAgent('agent2', {
          type: 'tool_use',
          id: 't9',
          name: 'Grep',
          input: { pattern: 'npm audit' },
        })
      );
      // Each subagent shows up twice on purpose: a block where it was
      // dispatched, and a row in the live panel while it runs.
      expect(await count('.stream .agent'), 2, 'both have a block in the transcript');
      expect(await count('.live-agents-body .agent'), 2, 'and a row in the live panel');
      expect((await $$('.agent-label')).length >= 2, true, 'each is named');
      // The rule the whole project exists for: subagent prose is always inside
      // its own agent block, never loose in the conversation.
      const loose = await page.evaluate(() =>
        [...document.querySelectorAll('.stream .turn-text')]
          .filter((el) => !el.closest('.agent'))
          .map((el) => el.textContent)
      );
      expect(
        loose.some((text) => text.includes('Six clients')),
        false,
        'subagent output is never loose in the transcript'
      );
    },
  },

  {
    name: 'plan-progress',
    note: 'The plan pin under a real answer, which is how it is actually seen.',
    async run({ post, stream, page, expect, count, $$ }) {
      // The transcript has to actually overflow, or the gap being measured is
      // whatever `flex: 1` left over rather than the padding under the last
      // line - which is the thing that was too small.
      await stream(
        { type: 'user', parent_tool_use_id: null, message: { content: 'audit the clients' } },
        ...Array.from({ length: 30 }, (_, index) =>
          assistant({
            type: 'text',
            text: `Step ${index + 1}: checked another package and moved on to the next one.`,
          })
        ),
        assistant({
          type: 'text',
          text: 'Both subagents are confirmed running. I will wait for the notification rather than poll.',
        })
      );
      await post({
        type: 'plan',
        items: [
          { title: 'Read the client contract', status: 'completed' },
          { title: 'Write the failing test', status: 'completed' },
          { title: 'Fix the transport', status: 'in_progress' },
          { title: 'Run the conformance suite', status: 'pending' },
          { title: 'Land it', status: 'pending' },
        ],
      });
      expect(await count('.plan.is-visible'), 1, 'the pin is up');
      const [label] = await $$('.plan-label');
      expect(label, 'Plan - Step 3 of 5', 'it numbers the step in flight, not the ones behind it');
      const [current] = await $$('.plan-current');
      expect(current, 'Fix the transport', 'and names the step in flight');

      // The pinned strip is a separate region from the conversation. Too small
      // a gap and the last line of an answer reads as part of the panel below.
      const { gap, overflows } = await page.evaluate(() => {
        const stream = document.querySelector('.stream');
        stream.scrollTop = stream.scrollHeight;
        const items = document.querySelectorAll('.stream .turn-text');
        const last = items[items.length - 1].getBoundingClientRect();
        return {
          gap: Math.round(document.querySelector('.plan').getBoundingClientRect().top - last.bottom),
          // Without this the gap being measured is whatever `flex: 1` left
          // over, not the padding - which is how this check first passed while
          // measuring the wrong thing entirely.
          overflows: stream.scrollHeight > stream.clientHeight + 1,
        };
      });
      expect(overflows, true, 'the transcript is long enough for the measurement to mean anything');
      expect(gap >= 16, true, `the answer is clear of the pin (gap was ${gap}px)`);
      // And not so far that the strip looks detached from the conversation.
      expect(gap <= 40, true, `without a hole under it (gap was ${gap}px)`);
    },
  },

  {
    name: 'plan-finished',
    note: 'A finished plan leaves the pin and lands in the conversation.',
    async run({ post, page, expect, count, $$ }) {
      const steps = [
        'Reproduce the spike',
        'Find where attachments buffer',
        'Move to a presigned PUT',
        'Measure the CPU again',
        'Write the regression test',
      ];
      await post({
        type: 'plan',
        items: steps.map((title) => ({ title, status: 'completed' })),
      });
      expect(await count('.plan.is-visible'), 0, 'nothing is pinned once every step is done');

      // It is not dropped, though: what the work turned out to be is worth
      // keeping, so it lands in the conversation where it finished.
      expect(await count('.stream .plan-done'), 1, 'it moved into the transcript');
      expect(await $$('.plan-done .fold-preview'), ['5 steps, done'], 'folded away by default');

      // The host re-sends the same list whenever anything about it changes.
      await post({
        type: 'plan',
        items: steps.map((title) => ({ title, status: 'completed' })),
      });
      expect(await count('.stream .plan-done'), 1, 'and it lands only once');

      await page.locator('.plan-done summary').click();
      expect(await $$('.plan-done-list li'), steps, 'opening it shows every step');
    },
  },

  {
    name: 'permission-ask',
    note: 'A command waiting on an answer, which is a stopped session.',
    async run({ post, page, expect, count, $$ }) {
      await post({
        type: 'permissionRequest',
        request: {
          requestId: 'r1',
          toolUseId: 't1',
          toolName: 'Bash',
          title: 'Claude wants to run a command',
          detail: 'npm run deploy -- --force',
          reason: 'Commands are not pre-approved in this session',
          canRemember: true,
        },
      });
      expect(await count('.ask'), 1, 'the prompt is up');
      // The command is the whole question, so it must be readable in full -
      // truncating the middle of one is how the wrong thing gets allowed.
      expect(await $$('.ask-detail'), ['npm run deploy -- --force'], 'the command is shown');
      expect(
        await $$('.ask-actions button'),
        ['Deny', 'Allow for session', 'Allow once'],
        'three answers, the affirmative one last and nearest the composer'
      );
      // The affirmative button carries the fill. `.ask-actions button` is the
      // more specific selector, so a bare `.ask-allow` silently loses to its
      // `background: none` and the button comes out looking like the others.
      const filled = await page.locator('.ask-allow').evaluate((el) => {
        const style = getComputedStyle(el);
        return { background: style.backgroundColor, colour: style.color };
      });
      expect(filled.background !== 'rgba(0, 0, 0, 0)', true, 'Allow once is filled');
      expect(filled.colour, 'rgb(255, 255, 255)', 'and its label reads on that fill');

      // The answer is the only thing that moves the session on.
      expect(
        await page.evaluate(() => document.activeElement?.className),
        'ask-allow',
        'and the keyboard is already on it'
      );
      // Above the composer, not in the transcript: the transcript may be
      // scrolled anywhere and this has to be seen.
      const order = await page.evaluate(() => {
        const ask = document.querySelector('.asks').getBoundingClientRect();
        const stream = document.querySelector('.stream').getBoundingClientRect();
        const composer = document.querySelector('.composer').getBoundingClientRect();
        return ask.top >= stream.bottom - 1 && ask.bottom <= composer.top + 1;
      });
      expect(order, true, 'it sits between the transcript and the composer');

      // And keeps the conversation's column. A pinned panel that spans the
      // whole window reads as belonging to the editor, not to the session -
      // which is what this one did until it was added to the shared rule.
      const aligned = await page.evaluate(() => {
        const ask = document.querySelector('.asks').getBoundingClientRect();
        const composer = document.querySelector('.composer').getBoundingClientRect();
        return {
          left: Math.round(ask.left - composer.left),
          right: Math.round(composer.right - ask.right),
        };
      });
      expect(aligned, { left: 0, right: 0 }, 'lined up with the composer');
    },
  },

  {
    name: 'permission-many',
    note: 'Subagents ask on their own behalf, so several can wait at once.',
    async run({ post, page, expect, count, $$ }) {
      const ask = (requestId, toolName, detail, agent) => ({
        type: 'permissionRequest',
        request: {
          requestId,
          toolUseId: requestId,
          toolName,
          title: `Claude wants to run ${toolName}`,
          detail,
          agent,
          canRemember: false,
        },
      });
      await post(ask('r1', 'Bash', 'rm -rf build', undefined));
      await post(ask('r2', 'WebFetch', 'https://example.com/spec', 'Explore'));
      // The SDK redelivers a request whose answer was lost in a transport gap.
      await post(ask('r1', 'Bash', 'rm -rf build', undefined));
      expect(await count('.ask'), 2, 'a redelivered request does not stack up twice');
      expect(await $$('.ask-agent'), ['Explore'], 'the subagent that asked is named');
      // With nothing to remember the middle button would do what Allow once
      // does, and two buttons that do the same thing is worse than one.
      expect(await count('.ask-allow-session'), 0, 'no remember button with nothing to remember');

      await page.locator('.ask').first().locator('.ask-deny').click();
      expect(await count('.ask'), 1, 'answering one leaves the other waiting');

      // A withdrawn request takes its own card away.
      await post({ type: 'permissionWithdrawn', requestId: 'r2' });
      expect(await count('.asks'), 0, 'and a withdrawn one disappears');
    },
  },

  {
    name: 'interrupt-keeps-working',
    note: 'Dropping a turn starts another one - the panel must not fall silent.',
    async run({ post, type, click, stream, sent, expect, count, page }) {
      await type('count to five slowly');
      await click('Send');
      await stream(
        assistant({ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'sleep 4' } })
      );
      expect(await count('.live.is-visible'), 1, 'the first turn is running');

      await type('stop, do this instead');
      await page.locator('.composer textarea').press('Control+Enter');
      const [, dropped] = await sent();
      expect(dropped.priority, 'now', 'the turn was asked to be dropped');

      // The abort lands as a result for the turn being REPLACED. Read as the
      // new turn finishing, it stops the spinner while the CLI is already
      // thinking again - which is what "it just stopped" looked like.
      await stream({ type: 'result', subtype: 'error_during_execution' });
      expect(await count('.live.is-visible'), 1, 'the panel is still working');

      // And the real end of the new turn does stop it.
      await stream(
        assistant({ type: 'text', text: 'Done.' }),
        { type: 'result', subtype: 'success' }
      );
      expect(await count('.live.is-visible'), 0, 'the turn that finished stops it');
    },
  },

  {
    name: 'sent-images',
    note: 'A screenshot in a sent message, as a pill rather than a wall.',
    async run({ post, pasteImages, type, click, expect, count, $$, page }) {
      await pasteImages(['#d97757']);
      await type('what is wrong here?');
      await click('Send');

      expect(await count('.sent-image'), 1, 'the sent turn carries a pill');
      expect(await $$('.sent-image .chip-name'), ['shot.png'], 'named');
      expect(await $$('.sent-image .chip-meta'), ['240×120'], 'with its size');
      // The bubble is read far more often than it is written, so the picture
      // must not be what the bubble mostly is.
      const bubble = await page
        .locator('.turn-user')
        .last()
        .evaluate((el) => el.getBoundingClientRect().height);
      expect(bubble < 90, true, `the bubble stays a bubble (was ${bubble})`);

      await page.locator('.sent-image').click();
      expect(await count('.lightbox'), 1, 'clicking it shows the picture');
      await page.locator('.lightbox').click();
      expect(await count('.lightbox'), 0, 'and clicking away puts it back');
    },
  },

  {
    name: 'model-menu',
    note: 'What Default runs, older models grouped, and effort per model.',
    async run({ post, page, expect, count, $$ }) {
      // The shape supportedModels() actually returns, measured 2026-08-24.
      await post({
        type: 'models',
        models: [
          {
            value: 'default',
            displayName: 'Default model',
            resolvedModel: 'claude-opus-5[1m]',
            // The real catalogue reports effort on this row too, since it is
            // whatever it resolves to.
            supportsEffort: true,
            supportedEffortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
          },
          {
            value: 'opus[1m]',
            displayName: 'Opus (1M context)',
            resolvedModel: 'claude-opus-5[1m]',
            description: 'Best for everyday, complex tasks',
            supportsEffort: true,
            supportedEffortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
          },
          {
            value: 'haiku',
            displayName: 'Haiku',
            resolvedModel: 'claude-haiku-4-5-20251001',
            description: 'Fastest for quick answers',
          },
          { value: 'claude-opus-4-6', displayName: 'claude-opus-4-6', older: true },
        ],
      });

      await openSettings(page);
      await openRow(page, 'Model');
      // Scoped to .pick-submenu throughout: the outer Settings popup is still
      // open behind this one and Plan mode / Live plan carry a description of
      // their own, so an unscoped count silently added two that have nothing
      // to do with the model list.
      // "Default" names no model, and someone who last picked Haiku reads it
      // as Haiku.
      const [defaultDesc] = await $$('.pick-submenu .pick-option-desc');
      expect(defaultDesc, 'Currently Opus (1M context)', 'Default says which model it runs');
      // The older ones stay in this menu, under a heading, rather than in a
      // second control that could not show which model is selected.
      expect(await $$('.pick-submenu .pick-group'), ['Legacy models'], 'grouped, not hidden away');
      // The heading says what they are, so the rows do not repeat it.
      expect(await count('.pick-submenu .pick-option-desc'), 3, 'and carry no description of their own');
      expect(
        await $$('.pick-submenu .pick-option-label'),
        ['Default model', 'Opus (1M context)', 'Haiku', 'claude-opus-4-6'],
        'and they sort last'
      );
      // One Escape leaves Settings itself: the model list is a submenu of it
      // now, not its own popup, so the first press only steps back out of it.
      await page.keyboard.press('Escape');

      // Opus reports five levels, so the effort row is in the menu too -
      // model, effort, sending mid-turn, appearance, plan mode, live plan.
      // One combined menu rather than five separate controls, since 91ace4e.
      expect(await count('.pick-popup .pick-option'), 6, 'the effort row joins the rest');
      await page.keyboard.press('Escape');

      // Reopened for the picture: a closed menu is not what this one is about.
      await openSettings(page);
      await openRow(page, 'Model');
      expect(await count('.pick-popup'), 2, 'and it is open in the screenshot, beside Settings');
    },
  },

  {
    name: 'model-without-effort',
    note: 'Haiku reports no effort support at all, so the control goes away.',
    async run({ post, expect, count, $$, page }) {
      await post({
        type: 'models',
        models: [
          { value: 'default', displayName: 'Default model' },
          { value: 'haiku', displayName: 'Haiku', description: 'Fastest for quick answers' },
        ],
      });
      await post({ type: 'settings', settings: { ...SETTINGS, model: 'haiku' } });

      // Measured: Haiku returns supportsEffort unset and no levels. Showing it
      // "high" was the picker inventing a setting the model does not have, and
      // greying it out would still imply the setting exists.
      //
      // The Settings trigger itself never carried the effort value - it reads
      // "Settings" whatever is chosen - so the row inside the menu is what has
      // to disappear, and the row is what this now checks.
      await openSettings(page);
      expect(await count('.pick-popup .pick-option'), 5, 'the effort row is gone');
      expect(
        (await $$('.pick-popup .pick-option-label')).includes('Reasoning effort'),
        false,
        'and no effort is claimed anywhere'
      );
    },
  },

  {
    name: 'send-mode',
    note: 'The three things a message sent mid-turn can do, all measured.',
    async run({ page, expect, $$, count }) {
      await openSettings(page);
      // Opening upward is the outer Settings popup's own doing - a static
      // CSS rule, since the composer sits at the bottom of the window - and
      // it is worth pinning once, here, rather than in every scenario that
      // happens to open this menu.
      const above = await page.evaluate(() => {
        const popup = document.querySelector('.pick-popup:not(.pick-submenu)').getBoundingClientRect();
        const trigger = document.querySelector('.pick-trigger').getBoundingClientRect();
        return popup.bottom <= trigger.bottom;
      });
      expect(above, true, 'Settings opens upward, not off the bottom of the panel');

      await openRow(page, 'Sending mid-turn');
      // Scoped to .pick-submenu: the outer Settings popup is still open behind
      // this one, and unscoped selectors pick up its rows too - Plan mode and
      // Live plan both carry a description of their own.
      expect(await count('.pick-submenu'), 1, 'the picker opens beside it');
      expect(
        await $$('.pick-submenu .pick-option-label'),
        ['Steer', 'Interrupt', 'Queue'],
        'all three the CLI actually has'
      );
      // The descriptions are the whole explanation of the feature, so they are
      // worth pinning: each says what happens to the turn already running.
      const descriptions = await $$('.pick-submenu .pick-option-desc');
      expect(descriptions.length, 3, 'each one says what it does');
      expect(descriptions[0].includes('next step'), true, 'Steer lands at the next step');
      expect(descriptions[1].includes('Drops'), true, 'Interrupt drops the turn');
      expect(descriptions[2].includes('whole turn'), true, 'Queue waits it out');
      // Where a submenu itself lands - beside its row, or over the parent on a
      // narrow panel - is placeSubmenu's own arithmetic and is covered by
      // test/submenuPlacement.test.ts, not re-measured here.
    },
  },

  {
    name: 'working',
    note: 'Mid-turn: the live strip, thinking, and a Stop that is reachable.',
    async run({ post, type, click, stream, sent, expect, count, $$, page }) {
      await type('rewrite the ingest path');
      await click('Send');
      await stream(
        {
          type: 'stream_event',
          event: {
            type: 'content_block_delta',
            delta: { type: 'thinking_delta', thinking: 'The presign step has to come first, because ' },
          },
        },
        assistant({ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'npm run test:unit' } })
      );
      expect(await count('.live.is-visible'), 1, 'the live strip is up');

      // The strip sits under the transcript, so any change in its height
      // shoves the whole conversation up or down. It holds four lines whether
      // it has one or twenty.
      const heightWith = async (text) => {
        await stream({
          type: 'stream_event',
          event: { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: text } },
        });
        return page.locator('.live').evaluate((el) => Math.round(el.getBoundingClientRect().height));
      };
      const short = await heightWith('one line.');
      const long = await heightWith(
        Array.from({ length: 20 }, (_, i) => `line ${i} of a long thought`).join('. ')
      );
      expect(short, long, `the strip does not jump (${short} then ${long})`);
      expect(
        await page.locator('.composer .stop').isVisible(),
        true,
        'the turn can be stopped'
      );
      // Stop stays dark, hovered or not. It shares a class with Send, whose
      // hover fills with the brand colour at equal specificity - which is
      // exactly how Stop once turned terracotta under the cursor.
      await page.locator('.composer .stop').hover();
      expect(
        await page
          .locator('.composer .stop')
          .evaluate((el) => getComputedStyle(el).backgroundColor),
        'rgba(0, 0, 0, 0)',
        'and does not fill on hover'
      );
      // Three positions, not two: "is it still working" is one line, "what is
      // it doing" is a window, "what exactly did it say" is all of it. A
      // two-way toggle makes one of those the loser.
      expect(await count('.live-peek'), 0, 'it starts on the few-lines position');

      // The position is a remembered setting now, so a click asks the host and
      // the host answers - the same round trip the model picker makes.
      const cycle = async (expected) => {
        await page.locator('.live-head').click();
        const asked = (await sent()).filter((message) => message.type === 'setLiveView');
        expect(asked[asked.length - 1].view, expected, `it asked to switch to ${expected}`);
        await post({ type: 'settings', settings: { ...SETTINGS, liveView: expected } });
      };
      await cycle('all');
      expect(await count('.live.is-all'), 1, 'one click opens it fully');
      await cycle('one');
      expect(await count('.live.is-one'), 1, 'the next collapses it to one line');
      expect(await count('.live-lines, .live-thinking'), 0, 'with no body at all');
      expect(await count('.live-peek'), 1, 'but still saying what it is doing');
      await cycle('lines');
      expect(await count('.live-peek'), 0, 'and round again');

      // Back to one line for the picture: it is the state the separators and
      // the peek line exist for.
      await cycle('all');
      await cycle('one');

      // The chevron is the only thing saying the strip has positions at all.
      const chevron = await page
        .locator('.live-chevron')
        .evaluate((el) => getComputedStyle(el).borderLeftColor);
      expect(chevron, 'rgb(217, 119, 87)', 'and it carries the accent so it can be found');

      // The head runs several facts together and they read as one sentence
      // without something between them.
      const separators = await page.evaluate(() =>
        [...document.querySelectorAll('.live-count, .live-peek')].map(
          (el) => getComputedStyle(el, '::before').content
        )
      );
      expect(
        separators.every((content) => content.includes('·')),
        true,
        `every segment after the first carries a separator (saw ${separators.join(', ')})`
      );

      // Sending during a turn is the point, and it is not a queue: the CLI
      // folds the message into the running turn at its next tool boundary.
      expect(
        await page.locator('.composer textarea').getAttribute('placeholder'),
        'Send Claude a course correction...',
        'and the composer stays usable'
      );
      expect(await $$('.composer .send:not(.stop)'), ['Send'], 'the button still says Send');

      await type('actually, look at the ingest path instead');
      await page.locator('.composer textarea').press('Control+Enter');
      const sends = async () => (await sent()).filter((m) => m.type === 'sendUserMessage');
      // Index 1, not 0: the scenario's opening message is a send as well.
      const [, correction] = await sends();
      // Ctrl+Enter is the harder one: drop what the model is doing, answer this.
      expect(correction.priority, 'now', 'Ctrl+Enter drops the turn in flight');

      await type('and this one can wait for its next step');
      await click('Send');
      const [, , steered] = await sends();
      expect(steered.priority, undefined, 'a plain Send steers instead of dropping');

      // The mode is a choice, not a fixed behaviour: all three the CLI has
      // were measured, so all three are offered.
      await post({ type: 'settings', settings: { ...SETTINGS, sendMode: 'queue' } });
      await type('and this one really can wait');
      await click('Send');
      const [, , , queued] = await sends();
      expect(queued.priority, 'later', 'Queue waits the whole turn out');

      await post({ type: 'settings', settings: { ...SETTINGS, sendMode: 'interrupt' } });
      await type('drop it');
      await click('Send');
      const [, , , , dropped] = await sends();
      expect(dropped.priority, 'now', 'Interrupt drops the turn without Ctrl');
    },
  },,

  {
    name: 'file-changes',
    note: 'What a turn changed, one row per file, opening to the diff.',
    async run({ stream, expect, count, $$, click, sent, page }) {
      await stream(
        { type: 'user', parent_tool_use_id: null, message: { content: 'fix the pass rate' } },
        assistant(
          { type: 'text', text: 'Rounding turned 99.6% into 100%. Fixing the definition.' },
          {
            type: 'tool_use',
            id: 'e1',
            name: 'Edit',
            input: {
              file_path: 'src/utils/passRate.js',
              old_string: "export function passRate(run) {\n  const total = run.total;\n  return Math.round((run.passed / total) * 100);\n}",
              new_string: "export function passRate(run) {\n  const total = run.total;\n  if (total === 0) {\n    return 0;\n  }\n  return (run.passed + run.flaky) / total;\n}",
            },
          },
          {
            type: 'tool_use',
            id: 'w1',
            name: 'Write',
            input: {
              file_path: 'test/passRate.test.js',
              content: "import { passRate } from '../src/utils/passRate.js';\n\ntest('flaky counts as green', () => {\n  expect(passRate({ passed: 8, flaky: 2, total: 10 })).toBe(1);\n});",
            },
          }
        ),
        {
          type: 'user',
          parent_tool_use_id: null,
          message: {
            content: [
              { type: 'tool_result', tool_use_id: 'e1', content: 'ok' },
              { type: 'tool_result', tool_use_id: 'w1', content: 'ok' },
            ],
          },
        }
      );

      expect(await count('.fold.edit'), 2, 'one row per changed file');
      const paths = await $$('.edit-path');
      expect(paths[0], 'src/utils/passRate.js', 'the row is titled by the file');

      // The counts are the answer to the usual question - what changed - and
      // they come from the call's own arguments, not from reading the file.
      const counts = await $$('.edit-counts');
      expect(counts[0], '+4-1', 'the edit reports both directions');
      // A Write never says what it replaced, so it must not report removals.
      expect(counts[1].includes('-'), false, 'a written file reports additions only');

      // Folded by default: the transcript stays readable, and the diff is one
      // click away for the change actually being looked at.
      // Closed, not absent: a details body stays in the DOM either way, which
      // is why this asks about the fold rather than counting diff lines.
      expect(await count('.fold.edit[open]'), 0, 'the diff is folded until asked for');
      await page.locator('.fold.edit summary').first().click();
      await page.waitForTimeout(60);
      expect(await count('.fold.edit[open]'), 1, 'and only the row that was clicked opens');
      expect((await count('.diff-line.add')) > 0, true, 'added lines are marked');
      expect((await count('.diff-line.del')) > 0, true, 'removed lines are marked');

      await click('Open');
      const [opened] = (await sent()).filter((m) => m.type === 'openDiff');
      expect(opened.path, 'src/utils/passRate.js', 'Open hands the file to the host');
      // The host rebuilds the previous version by undoing these, so both sides
      // have to make the trip.
      expect(opened.edits.length, 1, 'with what the edit replaced');
      expect(opened.whole, false, 'and whether there is a before at all');

      // Discard undoes one edit and leaves the rest of the turn alone. Only
      // where there is a before to undo to: a Write never said what it replaced,
      // so its row offers nothing to put back.
      expect(await count('.fold.edit .edit-open'), 3, 'Discard only on the row that can be undone');

      // Both buttons belong to the row, so they sit together beside its
      // counts. Given an auto margin each they split the free space instead,
      // and ended up as far apart as the panel is wide.
      const spread = await page.evaluate(() => {
        const row = document.querySelector('.fold.edit');
        const counts = row.querySelector('.edit-counts').getBoundingClientRect();
        const [discard, open] = [...row.querySelectorAll('.edit-open')].map((b) =>
          b.getBoundingClientRect()
        );
        return { afterCounts: discard.left - counts.right, between: open.left - discard.right };
      });
      expect(spread.afterCounts < 24, true, `the buttons follow the counts (${spread.afterCounts}px)`);
      expect(spread.between < 12, true, `and stay together (${spread.between}px apart)`);

      await click('Discard');
      const [discarded] = (await sent()).filter((m) => m.type === 'discardEdit');
      expect(discarded.path, 'src/utils/passRate.js', 'Discard names the same file');
      // The row is named too, so the host's answer can strike out that row and
      // not every row touching the same file.
      expect(discarded.editId, 'e1', 'and the call that made the edit');

      // Nothing changes on the click: the host still has to read the file,
      // rebuild the before, and be told yes in a modal.
      expect(await count('.fold.edit.is-discarded'), 0, 'the row waits to be told it happened');

      // And the whole turn can go back, from the message that asked for it.
      await page.locator('.turn-rewind').first().click();
      await page.waitForTimeout(60);
      const [rewound] = (await sent()).filter((m) => m.type === 'rewindToTurn');
      expect(rewound.turn, 0, 'the first turn is turn zero');
      // Both, because neither identifies a turn on its own: the transcript and
      // the stored session are built from different things.
      expect(rewound.text, 'fix the pass rate', 'named by what was said as well');
    },
  },,

  {
    name: 'file-change-discarded',
    note: 'An edit the host has put back: struck out, with nothing left to do to it.',
    async run({ stream, post, expect, count, $$ }) {
      await stream(
        { type: 'user', parent_tool_use_id: null, message: { content: 'rename it to notes.md' } },
        assistant(
          { type: 'text', text: 'Renamed, and the tests still pass.' },
          {
            type: 'tool_use',
            id: 'e1',
            name: 'Edit',
            input: {
              file_path: 'scratch/notes.md',
              old_string: '# Scratch',
              new_string: '# Notes',
            },
          }
        ),
        {
          type: 'user',
          parent_tool_use_id: null,
          message: { content: [{ type: 'tool_result', tool_use_id: 'e1', content: 'ok' }] },
        }
      );

      expect(await count('.fold.edit .edit-open'), 2, 'both buttons before it is undone');
      await post({ type: 'editDiscarded', editId: 'e1' });

      expect(await count('.fold.edit.is-discarded'), 1, 'the row says it was put back');
      // Nothing left to discard, and the diff Open would show is one the file
      // no longer contains.
      expect(await count('.fold.edit .edit-open'), 0, 'and offers nothing more to do to it');
      // The row is still a row: the path and what it changed are still there.
      expect((await $$('.edit-path'))[0], 'scratch/notes.md', 'the file is still named');
      expect((await $$('.edit-counts'))[0], '+1-1', 'and what it had changed still reads');

      // Another edit to the same file is a different row and untouched by this.
      await post({ type: 'editDiscarded', editId: 'e2' });
      expect(await count('.fold.edit.is-discarded'), 1, 'an id nothing matches strikes nothing');
    },
  },

  {
    name: 'dictation',
    note: 'The microphone open, with the words appearing in the draft as they land.',
    async run({ post, type, click, sent, expect, count, page, $$ }) {
      const draft = () => page.locator('.composer textarea').inputValue();

      // Nothing to record with, nothing to offer.
      expect(await count('.mic'), 0, 'no button before the host says there is a microphone');
      await post({ type: 'dictation', state: 'idle', language: 'ru' });
      expect(await count('.mic'), 1, 'and one once it does');
      // Which language it will listen in, before it is used rather than after.
      expect(
        await page.locator('.mic').getAttribute('title'),
        'Dictate (ru)',
        'the button says what it listens in'
      );
      expect(await count('.mic.is-listening'), 0, 'not listening yet');

      await type('here is what I typed:');
      await click('Dictate');
      expect((await sent()).at(-1).type, 'startDictation', 'the host is asked to listen');
      await post({ type: 'dictation', state: 'listening', language: 'ru' });
      expect(await count('.mic.is-listening'), 1, 'the button says it is listening');

      // Each frame is the whole transcript, not a delta - so a correction
      // inside an utterance rewrites rather than stacking up.
      await post({ type: 'dictationText', text: 'run the tests', final: false });
      expect(await draft(), 'here is what I typed: run the tests', 'the words follow the draft');
      await post({ type: 'dictationText', text: 'run the unit tests', final: false });
      expect(
        await draft(),
        'here is what I typed: run the unit tests',
        'a corrected interim replaces the last one'
      );
      await post({ type: 'dictationText', text: 'run the unit tests', final: true });
      await post({ type: 'dictationText', text: 'run the unit tests then commit', final: false });
      expect(
        await draft(),
        'here is what I typed: run the unit tests then commit',
        'and the next utterance follows the one that was kept'
      );

      // Stopping keeps the words.
      await click('Stop dictating');
      expect((await sent()).at(-1).type, 'stopDictation', 'the host is asked to stop');
      await post({ type: 'dictation', state: 'idle' });
      expect(await count('.mic.is-listening'), 0, 'the button goes quiet');
      expect(
        await draft(),
        'here is what I typed: run the unit tests then commit',
        'and what was said is still in the draft'
      );

      // Escape is the other ending: it puts the draft back to what was typed.
      await post({ type: 'dictation', state: 'listening' });
      await post({ type: 'dictationText', text: 'no wait', final: false });
      await page.locator('.composer textarea').press('Escape');
      await page.waitForTimeout(60);
      expect((await sent()).at(-1).type, 'stopDictation', 'cancelling stops the microphone too');
      expect(
        await draft(),
        'here is what I typed: run the unit tests then commit',
        'and leaves nothing of what was being said'
      );

      // An error is the third ending, and it says what went wrong on the
      // button itself rather than in a toast nobody kept.
      await post({ type: 'dictation', state: 'idle', error: 'No audio from the microphone.' });
      expect(await count('.mic.is-listening'), 0, 'a failed dictation is not still listening');
      expect(
        await page.locator('.mic').getAttribute('title'),
        'No audio from the microphone.',
        'and the reason is on the control'
      );

      await post({ type: 'dictation', state: 'listening' });
    },
  },

  {
    name: 'questions',
    note: 'Claude stopping to ask, drawn as the question rather than as a tool call.',
    async run({ post, expect, count, $$, click, sent, page }) {
      await post({
        type: 'questionRequest',
        request: {
          requestId: 'q1',
          questions: [
            {
              question: 'How should Mission Control be triggered?',
              header: 'Trigger',
              options: [
                { label: 'Gesture', description: 'Swipe up with three fingers' },
                { label: 'Keyboard shortcut', description: 'F3, or Cmd+F3' },
                { label: 'Both keyboard and button' },
              ],
              multiSelect: false,
            },
          ],
        },
      });

      expect(await count('.ask.question'), 1, 'the question is shown as a question');
      expect(await count('.question-option:not(.question-other)'), 3, 'with every option to click');
      const labels = await $$('.question-label');
      expect(labels[0], 'Gesture', 'in the order they were asked');

      // Nothing picked yet, so there is nothing to continue with.
      expect(
        await page.locator('button:has-text("Continue")').first().isDisabled(),
        true,
        'Continue waits for an answer'
      );

      await page.locator('.question-option').nth(1).click();
      await page.waitForTimeout(60);
      expect(await count('.question-option.chosen'), 1, 'one answer at a time on a single choice');

      await click('Continue');
      const [answered] = (await sent()).filter((m) => m.type === 'questionResponse');
      expect(
        answered.answers['How should Mission Control be triggered?'],
        'Keyboard shortcut',
        'the answer goes back keyed by its question'
      );
      expect(await count('.ask.question'), 0, 'and the card goes as soon as it is answered');

      // The card is destroyed by being answered - it does not simply hide -
      // so without this the decision made here left no trace anywhere.
      expect(await count('.stream .questions-done'), 1, 'and lands in the transcript, not nowhere');
      expect(await $$('.questions-done .fold-preview'), ['Keyboard shortcut'], 'the answer is the summary');
      await page.locator('.questions-done summary').click();
      expect(
        await $$('.questions-done-list dt'),
        ['How should Mission Control be triggered?'],
        'opening it shows the question'
      );
      expect(await $$('.questions-done-list dd'), ['Keyboard shortcut'], 'and what it was told');

      // Left standing for the screenshot: a card that has been answered and
      // dismissed is a picture of an empty panel.
      await post({
        type: 'questionRequest',
        request: {
          requestId: 'q1b',
          questions: [
            {
              question: 'Where should the trigger be configurable?',
              header: 'Settings',
              options: [
                { label: 'Keyboard shortcuts pane', description: 'Alongside every other binding' },
                { label: 'Its own section' },
              ],
              multiSelect: false,
            },
          ],
        },
      });
    },
  },

  {
    name: 'questions-other',
    note: 'Other: the free-text escape hatch every question offers, even beside options of its own.',
    async run({ post, expect, count, $$, click, sent, page }) {
      await post({
        type: 'questionRequest',
        request: {
          requestId: 'q4',
          questions: [
            {
              question: 'How should Mission Control be triggered?',
              header: 'Trigger',
              options: [
                { label: 'Gesture', description: 'Swipe up with three fingers' },
                { label: 'Keyboard shortcut', description: 'F3, or Cmd+F3' },
              ],
              multiSelect: false,
            },
          ],
        },
      });

      // One past the last real option, numbered the same way the others are.
      expect(await count('.question-other'), 1, 'Other sits alongside the real options');
      expect(
        await $$('.question-label'),
        ['Gesture', 'Keyboard shortcut', 'Other...'],
        'numbered last, after every option the model gave'
      );

      await page.locator('.question-other').click();
      await page.waitForTimeout(60);
      expect(await count('.question-other-input'), 1, 'clicking it reveals a text field');
      expect(
        await page.locator('.question-other-input').evaluate((el) => document.activeElement === el),
        true,
        'and puts the caret straight into it'
      );

      await page.locator('.question-other-input').fill('Ask me again after the demo');
      await page.waitForTimeout(60);
      expect(
        await page.locator('button:has-text("Continue")').first().isDisabled(),
        false,
        'typing something is itself an answer'
      );

      await click('Continue');
      const [answered] = (await sent()).filter((m) => m.type === 'questionResponse');
      expect(
        answered.answers['How should Mission Control be triggered?'],
        'Ask me again after the demo',
        'the typed text is what reaches the model, same as picking an option would'
      );
      expect(await count('.ask.question'), 0, 'and the card goes, same as any other answer');
      expect(
        await $$('.questions-done .fold-preview'),
        ['Ask me again after the demo'],
        'and the transcript shows what was actually said, not a generic "answered"'
      );

      // A second one, left open with text in it, standing for the screenshot -
      // an answered-and-gone card is a picture of an empty panel.
      await post({
        type: 'questionRequest',
        request: {
          requestId: 'q4b',
          questions: [
            {
              question: 'Where should the trigger be configurable?',
              header: 'Settings',
              options: [{ label: 'Keyboard shortcuts pane' }, { label: 'Its own section' }],
              multiSelect: false,
            },
          ],
        },
      });
      await page.locator('.question-other').click();
      await page.locator('.question-other-input').fill('Wherever the rest of Mission Control lives');
      await page.waitForTimeout(60);
    },
  },

  {
    name: 'questions-skipped',
    note: 'Letting Claude decide it instead.',
    async run({ post, expect, count, click, sent, page, $$ }) {
      await post({
        type: 'questionRequest',
        request: {
          requestId: 'q2',
          questions: [
            {
              question: 'Which surfaces should the audit cover?',
              header: 'Scope',
              options: [{ label: 'Landing' }, { label: 'Docs' }, { label: 'Pricing' }],
              multiSelect: true,
            },
          ],
        },
      });

      await click('Skip');
      const [skipped] = (await sent()).filter((m) => m.type === 'questionResponse');
      // No answers at all, rather than an empty string per question: the model
      // is told to decide for itself, which is a different thing from being
      // told the user picked nothing.
      expect(skipped.answers, undefined, 'Skip sends no answer');
      expect(await count('.ask.question'), 0, 'and the card goes');

      // A skip is a real answer - Claude was told to decide for itself - so
      // the transcript says that rather than showing nothing or an empty pick.
      expect(await count('.stream .questions-done'), 1, 'the skip lands in the transcript too');
      expect(
        await $$('.questions-done .fold-preview'),
        ['Skipped, so Claude decided'],
        'said as a skip, not as silence'
      );

      // A second one, several answers at once, left up for the screenshot.
      await post({
        type: 'questionRequest',
        request: {
          requestId: 'q3',
          questions: [
            {
              question: 'Which surfaces should the audit cover?',
              header: 'Scope',
              options: [
                { label: 'Landing', description: 'Hero, pricing strip, footer' },
                { label: 'Docs' },
                { label: 'Settings' },
              ],
              multiSelect: true,
            },
            {
              question: 'How deep should it go?',
              header: 'Depth',
              options: [{ label: 'Contrast only' }, { label: 'Contrast and layout' }],
              multiSelect: false,
            },
          ],
        },
      });
      // One question at a time, so the second one's options are not on screen
      // and cannot be clicked by accident.
      expect(await $$('.question-count'), ['1 of 2'], 'the card says where it is');
      expect(await count('.question-option:not(.question-other)'), 3, 'and shows only this question');

      await page.locator('.question-option').nth(0).click();
      await page.locator('.question-option').nth(1).click();
      await page.waitForTimeout(60);
      // Several at once is what multiSelect means - and it must not move on by
      // itself while it is being answered, which is what the first tick would
      // do on a single-choice question.
      expect(await count('.question-option.chosen'), 2, 'several answers on a multi-select');
      expect(await $$('.question-count'), ['1 of 2'], 'and stays put while they are picked');
    },
  },,

  {
    name: 'settings-menu',
    note: 'Switches for what the panel does, behind Appearance, and what the session has spent.',
    async run({ post, stream, expect, count, $$, click, sent, page }) {
      await post({ type: 'settings', settings: SETTINGS });
      await stream(
        { type: 'user', parent_tool_use_id: null, message: { content: 'audit the clients' } },
        assistant({ type: 'text', text: 'Done.' }),
        {
          type: 'result',
          subtype: 'success',
          total_cost_usd: 0.4231,
          modelUsage: {
            'claude-opus-5': {
              inputTokens: 1200,
              outputTokens: 340,
              cacheReadInputTokens: 58_000,
              cacheCreationInputTokens: 48_000,
            },
          },
        }
      );

      // Read off the stream, not asked for. Both numbers are the session's
      // RUNNING total rather than the turn's own, so the newest result
      // replaces them - see webview-ui/src/session/usage.ts.
      // 1.2k in + 340 out, `inOut` only - the smallest of the four figures the
      // bar could show, chosen deliberately (Composer.tsx, 2026-08-25) because
      // it is the one a reader recognises. Cache writes and re-reads are real
      // and are in the tooltip, not the number: see the comment on
      // `tokens.inOut` beside the render.
      expect(
        await $$('.composer-stat'),
        ['$0.42', '1.5k'],
        'the session total is shown, in money and in new tokens'
      );

      await openSettings(page);
      expect(await $$('.pick-popup-title'), ['Settings'], 'the menu says what it is');
      // No model catalogue was posted, so Model and Reasoning effort are both
      // hidden (see model-without-effort for that gating). What is left:
      // Sending mid-turn and Appearance, each a submenu whose tick is an
      // always-on arrow, and the two switches that stayed on the top level.
      expect(await count('.pick-popup .pick-option'), 4, 'four rows with no model catalogue');
      expect(await count('.pick-popup .pick-check.is-on'), 3, 'two arrows, and Live plan starts on');

      // The tick has a column of its own, and it is the same column on every
      // row - including the rows that are off, which is what stops a label
      // stepping sideways as switches are flicked.
      const geometry = () =>
        page.evaluate(() => {
          const popup = document.querySelector('.pick-popup');
          const round = (n) => Math.round(n);
          return {
            width: round(popup.getBoundingClientRect().width),
            labels: [...popup.querySelectorAll('.pick-option-label')].map((el) =>
              round(el.getBoundingClientRect().left)
            ),
            ticks: [...popup.querySelectorAll('.pick-check')].map((el) =>
              round(el.getBoundingClientRect().left)
            ),
          };
        });
      const before = await geometry();
      expect(new Set(before.ticks).size, 1, 'every tick sits on one vertical line');
      expect(new Set(before.labels).size, 1, 'and every label starts at the same left edge');

      // Switches, not a choice: flicking one should not close the menu. Live
      // plan sits at index 3 (Sending mid-turn, Appearance, Plan mode, Live
      // plan).
      await page.locator('.pick-popup .pick-option').nth(3).click();
      await page.waitForTimeout(60);
      expect(await count('.pick-popup'), 1, 'the menu stays open');
      expect(await count('.pick-popup .pick-check.is-on'), 2, 'and the switch went off');

      const after = await geometry();
      expect(after.labels, before.labels, 'no label moved when the switch did');
      expect(after.ticks, before.ticks, 'and neither did the ticks');
      expect(after.width, before.width, 'nor the menu around them');

      const [toggled] = (await sent()).filter((m) => m.type === 'setToggle');
      expect(toggled.toggle, 'planning', 'the host is told which one');
      expect(toggled.on, false, 'and which way');

      // Plan mode is a switch here, not a permission: choosing it in that menu
      // used to throw away the answer to a different question.
      expect(
        (await $$('.pick-popup .pick-option-label')).includes('Plan mode'),
        true,
        'and plan mode is one of them'
      );

      // Appearance groups the four display switches behind one row. Opening
      // it is the point of the submenu carrying `selected` rather than
      // `value`: a list of switches, not a choice, so it stays open across
      // every click the same way the top level just did.
      await openRow(page, 'Appearance');
      expect(
        await $$('.pick-submenu .pick-option-label'),
        ['Activity', 'Cost', 'Tokens', 'Tool calls'],
        'the four display switches, and only those'
      );
      expect(await count('.pick-submenu .pick-check.is-on'), 3, 'activity, cost and tokens start on');

      // Each number has its own switch, so turning one off leaves the other.
      await page.locator('.pick-submenu .pick-option').nth(1).click();
      await page.waitForTimeout(60);
      expect(await count('.pick-submenu'), 1, 'the submenu stays open too');
      expect(await $$('.composer-stat'), ['1.5k'], 'turning cost off leaves the tokens');
      await page.locator('.pick-submenu .pick-option').nth(2).click();
      await page.waitForTimeout(60);
      expect(await count('.composer-stat'), 0, 'and turning tokens off empties the bar');
    },
  },,

  {
    name: 'plan-proposal',
    note: 'The plan the model wants to start on, and the two answers to it.',
    async run({ post, expect, count, $$, click, sent }) {
      await post({
        type: 'planProposal',
        proposal: { requestId: 'p1', plan: "# Add a --version flag\n\n## Context\n\nA bug report that says \"latest\" names no build. The number should be read\nfrom the manifest, never typed into the source, so it cannot drift from\nwhat was published.\n\n## Steps\n\n1. Find the `bin` entry and open the file it points at.\n2. Wire the flag through whatever already parses arguments.\n3. Read the version from the manifest, not a literal." },
      });

      expect(await count('.ask.plan-proposal'), 1, 'the plan is shown as a plan');
      // Rendered, not summarised: this is the one moment where reading the
      // whole thing is the point.
      expect((await count('.plan-proposal-body .md h1')) > 0, true, 'as Markdown');
      expect((await count('.plan-proposal-body .md li')) > 0, true, 'steps and all');

      // Neither button says Allow or Deny. Nothing is being permitted, and
      // nothing is being refused.
      const buttons = await $$('.ask.plan-proposal .ask-actions button');
      expect(buttons.join(' | '), 'Keep planning | Start building', 'the answers are about the work');

      await click('Keep planning');
      const [held] = (await sent()).filter((m) => m.type === 'planDecision');
      expect(held.approved, false, 'and it says which way');
      expect(await count('.ask.plan-proposal'), 0, 'the card goes once answered');

      // A second one, left standing for the screenshot.
      await post({
        type: 'planProposal',
        proposal: { requestId: 'p2', plan: "# Add a --version flag\n\n## Context\n\nA bug report that says \"latest\" names no build. The number should be read\nfrom the manifest, never typed into the source, so it cannot drift from\nwhat was published.\n\n## Steps\n\n1. Find the `bin` entry and open the file it points at.\n2. Wire the flag through whatever already parses arguments.\n3. Read the version from the manifest, not a literal." },
      });
    },
  },,

  {
    name: 'stop-background-agents',
    note: 'The turn is over and twenty agents are still working.',
    async run({ type, click, stream, expect, count, $$, sent }) {
      await type('audit every client');
      await click('Send');

      const dispatch = [];
      for (let index = 0; index < 20; index++) {
        dispatch.push({
          type: 'tool_use',
          id: `a${index}`,
          name: 'Agent',
          input: { description: `client ${index}`, subagent_type: 'Explore' },
        });
      }
      await stream(assistant(...dispatch));
      for (let index = 0; index < 20; index++) {
        await stream({
          type: 'system',
          subtype: 'task_started',
          parent_tool_use_id: null,
          tool_use_id: `a${index}`,
          task_id: `task-${index}`,
          is_backgrounded: true,
        });
      }

      // The turn ends here. The agents do not: a backgrounded subagent outlives
      // the turn that dispatched it, which is the whole bug - the Stop button
      // used to go with the turn and leave twenty agents unreachable.
      await stream({ type: 'result', subtype: 'success' });

      const buttons = await $$('.composer-actions button');
      expect(buttons[0], 'Stop all (20)', 'Stop stays, and says how many it reaches');

      await click('Stop all (20)');
      const stops = (await sent()).filter((m) => m.type === 'stopTask');
      expect(stops.length, 20, 'one stop per agent, not one for the turn');
      expect(stops[0].taskId, 'task-0', 'each by its own task id');
      // Interrupting the turn would not reach them: they are their own tasks.
      expect((await sent()).filter((m) => m.type === 'interrupt').length, 0, 'and no turn to interrupt');
    },
  },
];
