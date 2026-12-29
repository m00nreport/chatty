/**
 * What each animation in the README shows: the messages a real panel is fed,
 * and when. `make-promo.mjs` films them.
 *
 * Seconds everywhere. A beat's `at` counts from the start of its scene, and a
 * beat is one of:
 *
 * - `post`: messages the host would send, or a function of the page's clock
 *   that makes them, for the ones that carry a time;
 * - `click`: a selector, and some words the element says. A pointer goes there
 *   first, unless the beat is `quiet`.
 * - `ring`: a selector, for a small thing that just changed and should be seen;
 * - `key`: `down` or `up` of the right Ctrl.
 *
 * The panels of a scene stand side by side, or, when it is `tabbed`, one at a
 * time from each one's `from`. A scene's `branches` is what the bar at the foot
 * of the window says, and the pointer goes there for every change of it.
 *
 * Everything said in here is read by strangers on the Marketplace page, so it
 * stays English, neutral and true of what the panel does.
 */
import { DEMO_SETTINGS } from './demoSettings.mjs';

/* ------------------------------------------------------- what the host sends */

const sdk = (payload) => ({ type: 'sdkMessage', payload });
const says = (content, parent = null) => sdk({ type: 'assistant', parent_tool_use_id: parent, message: { content } });
const tells = (text) => says([{ type: 'text', text }]);
const asked = (content) => sdk({ type: 'user', parent_tool_use_id: null, message: { content } });
const streams = (event) => sdk({ type: 'stream_event', event });
const answered = (seconds) => sdk({ type: 'result', subtype: 'success', duration_ms: seconds * 1000, num_turns: 1, total_cost_usd: 0.03 });
const settings = (over = {}) => ({
  type: 'settings',
  settings: {
    ...DEMO_SETTINGS,
    showPlace: false,
    showRemote: true,
    showCost: false,
    showTokens: false,
    showContext: true,
    showPlanLimits: true,
    // The strip above the box repeats what most scenes already show large.
    showActivity: false,
    ...over,
  },
});
/** How full the conversation is, and how much of the plan's five hours is gone. */
const meters = (percentage, fiveHour) => [
  { type: 'contextUsage', usage: { used: percentage * 10_000, max: 1_000_000, percentage, source: 'model-default', categories: [] } },
  { type: 'planLimits', limits: { available: true, fiveHour: { utilization: fiveHour, resetsAt: '2026-01-01T13:00:00.000Z' } } },
];
/** For a panel that shares the window: few enough controls that they and the buttons fit in one row. */
const NARROW = { showRemote: false, showPlanLimits: false, showContext: false };
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const model = (value, displayName, resolvedModel) => ({ value, displayName, resolvedModel, supportsEffort: true, supportedEffortLevels: EFFORTS, supportsFastMode: value === 'default' || value === 'opus' });

/** What every panel is told before its scene. `over` is the settings it differs in; `working` is a turn under way. */
const begins = (over = {}, context = [24, 32], working = true) => [
  settings(over),
  {
    type: 'models',
    settled: true,
    models: [
      model('default', 'Default model', 'claude-opus-5-6'),
      model('opus', 'Opus 5.6', 'claude-opus-5-6'),
      model('sonnet', 'Sonnet 5.6', 'claude-sonnet-5-6'),
      model('haiku', 'Haiku 5.5', 'claude-haiku-5-5'),
    ],
  },
  // The pill shows while a session is connected, whatever the setting says.
  { type: 'remote', status: over.showRemote === false ? { state: 'off' } : { state: 'connected', sessionId: 'cse_01ExampleDemo', title: 'Demo' } },
  ...(working ? [sdk({ type: 'system', subtype: 'init' })] : []),
  ...meters(...context),
];

const calls = (id, name, input) => says([{ type: 'tool_use', id, name, input }]);
const returns = (id, tool_use_result) =>
  sdk({
    type: 'user',
    parent_tool_use_id: null,
    message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] },
    ...(tool_use_result ? { tool_use_result } : {}),
  });
const ran = (id, name, input, result) => [calls(id, name, input), returns(id, result)];
const edited = (id, file_path, at, before, after) =>
  ran(id, 'Edit', { file_path, old_string: before.join('\n'), new_string: after.join('\n') }, {
    type: 'update',
    filePath: file_path,
    structuredPatch: [
      { oldStart: at, oldLines: before.length, newStart: at, newLines: after.length, lines: [...before.map((line) => `-${line}`), ...after.map((line) => `+${line}`)] },
    ],
  });

/** `count` beats, `every` seconds apart. */
const ticks = (count, from, every, make) => Array.from({ length: count }, (_, tick) => ({ at: from + tick * every, ...make(tick) }));
/** `text` cut into `count` pieces of about one size. */
const piece = (text, tick, count) => text.slice(Math.floor((tick * text.length) / count), Math.floor(((tick + 1) * text.length) / count));

/** A thought, arriving over `count` ticks. */
const thinks = (text, from, count, every = 0.1) => {
  const words = text.split(/(?<= )/);
  return [
    { at: from, post: [streams({ type: 'content_block_start', content_block: { type: 'thinking' } })] },
    ...ticks(count, from + 0.1, every, (tick) => ({
      post: [
        streams({
          type: 'content_block_delta',
          delta: { type: 'thinking_delta', thinking: words.slice(Math.floor((tick * words.length) / count), Math.floor(((tick + 1) * words.length) / count)).join('') },
        }),
      ],
    })),
  ];
};
/** A file being written, its content arriving over `count` ticks. */
const writes = (id, input, from, count, every) => {
  const json = JSON.stringify(input);
  return [
    { at: from, post: [streams({ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id, name: 'Write', input: {} } })] },
    ...ticks(count, from + 0.05, every, (tick) => ({
      post: [streams({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: piece(json, tick, count) } })],
    })),
    { at: from + 0.1 + count * every, post: ran(id, 'Write', input) },
  ];
};

/* --------------------------------------------------------------- the scenes */

const AGENTS = [
  ['g1', 'Read the upload client', 'Explore', ['Opening the retry code', 'Following the last part', 'Found a part with no length']],
  ['g2', 'Profile the server', 'general-purpose', ['Starting the server', 'Sending a 2 GB file', 'Memory climbs to 1.9 GB']],
  ['g3', 'Check the storage docs', 'Explore', ['Reading the multipart rules', 'Comparing size limits', 'Length is required per part']],
];
const starts = ([id, description, subagent_type]) => calls(id, 'Agent', { subagent_type, description });
const subagents = {
  title: 'Every subagent, while it works.',
  panels: [
    {
      tab: 'Find the bug',
      scale: 1.18,
      before: [...begins(), asked('uploads stall at 99% on large files, find out why')],
      live: [
        { at: 0.55, post: [starts(AGENTS[0])] },
        { at: 0.85, post: [starts(AGENTS[1])] },
        { at: 1.15, post: [starts(AGENTS[2])] },
        { at: 1.7, post: [says([{ type: 'tool_use', id: 'c1', name: 'Bash', input: { command: 'node --cpu-prof server.js' } }], 'g2')] },
        { at: 1.9, post: [says([{ type: 'tool_use', id: 'g4', name: 'Agent', input: { subagent_type: 'Explore', description: 'Find what buffers the file' } }], 'g2')] },
        { at: 2.2, click: ['details.agent > summary', 'Profile the server'] },
        ...ticks(5, 1.5, 0.6, (tick) => ({ post: meters(27 + tick * 3, 33 + tick) })),
        ...ticks(13, 2.2, 0.3, (tick) => ({
          post: [
            sdk({
              type: 'system',
              subtype: 'task_progress',
              tool_use_id: 'g4',
              summary: tick < 5 ? 'Following the request body' : 'It is held in readAll()',
              usage: { total_tokens: 1400 + tick * 1150, tool_uses: 1 + Math.floor(tick / 2), duration_ms: (3 + tick * 3) * 1000 },
            }),
          ],
        })),
        ...ticks(16, 1.3, 0.3, (tick) => ({
          post: AGENTS.map(([tool_use_id, , , notes], which) =>
            sdk({
              type: 'system',
              subtype: 'task_progress',
              tool_use_id,
              summary: notes[Math.min(2, Math.floor((tick + which) / 4))],
              usage: { total_tokens: 3200 + tick * (1450 + which * 380) + which * 900, tool_uses: 1 + Math.floor((tick + which) / 2), duration_ms: (6 + tick * 3 + which) * 1000 },
            })
          ),
        })),
      ],
    },
  ],
};

const thinking = {
  title: 'What Claude is thinking.',
  panels: [
    {
      tab: 'Explain the bug',
      scale: 1.25,
      before: [...begins({ showActivity: true, liveView: 'all' }, [39, 38]), asked('so what is it?')],
      live: [
        ...thinks(
          'All three agree on the same place. The last part goes out without a length, so the server holds the whole file ' +
            'before it can answer. That is why it stops at 99%, and only on large files. The fix belongs in the client: ' +
            'measure the part first, then send it.',
          0.3,
          34
        ),
        { at: 4.6, post: [tells('The last part goes out without its length, so the server holds the whole file.\n\nThe fix is small: measure each part before sending it.'), answered(12), ...meters(41, 39)] },
      ],
    },
  ],
};

const TEST_FILE = {
  file_path: 'test/upload.test.ts',
  content: [
    "import { upload } from '../src/upload';",
    '',
    "it('sends the length of the last part', async () => {",
    '  const sent = await upload(file(2 * GB));',
    '  const last = sent.parts.at(-1);',
    "  expect(last.headers['content-length'])",
    '    .toBe(String(last.size));',
    '  expect(sent.peakMemory).toBeLessThan(64 * MB);',
    '});',
    '',
  ].join('\n'),
};

/** What the turn has thought so far, for the count on the strip. */
const spent = (estimated_tokens) => sdk({ type: 'system', subtype: 'thinking_tokens', estimated_tokens });
const compact = (after) => ({
  title: 'All the work in five lines.',
  panels: [
    {
      tab: 'Fix the bug',
      scale: 1.22,
      ranges: { w6: [32, 32], w7: [149, 154] },
      before: [...begins({ showActivity: true, liveView: 'one' }, [40, 39]), asked('go ahead and fix it')],
      live: [
        ...thinks('Start where the last part is sent, then follow its length to the server.', 0.05, 6, 0.05),
        { at: 0.5, post: [...ran('w1', 'Read', { file_path: 'src/upload.ts' }), spent(180)] },
        { at: 0.7, post: [...ran('w2', 'Grep', { pattern: 'content-length' }), spent(240)] },
        { at: 0.9, post: [...ran('w3', 'Read', { file_path: 'src/parts.ts' }), spent(310)] },
        ...writes('w4', TEST_FILE, 1.1, 10, 0.08),
        { at: 2.05, post: [spent(640), ...meters(41, 40)] },
        { at: 2.2, post: [...ran('w5', 'Bash', { command: 'npm test -- upload' }), spent(700)] },
        ...thinks('The test stalls the same way, so the length has to come from the part itself.', 2.35, 6, 0.05),
        { at: 2.75, post: [tells('The test stalls the same way. Now the fix.'), spent(870)] },
        { at: 3.15, post: [...edited('w6', 'src/parts.ts', 32, ['return { stream };'], ['return { stream, size };']), spent(980)] },
        {
          at: 3.5,
          post: [
            ...edited(
              'w7',
              'src/upload.ts',
              149,
              ['await fetch(url, { method: "PUT", body: part.stream });'],
              ['await fetch(url, {', '  method: "PUT",', '  body: part.stream,', '  headers: { "content-length": String(part.size) },', '});']
            ),
            spent(1240),
            ...meters(42, 40),
          ],
        },
        { at: 3.9, post: [...ran('w8', 'Bash', { command: 'npm test' }), spent(1310)] },
        { at: 4.2, post: [...ran('w9', 'Bash', { command: 'npm run lint' }), spent(1370), ...meters(43, 41)] },
        { at: 4.8, post: [tells('Fixed. Every part now carries its length, and a 2 GB upload goes through.'), answered(48)] },
        ...after,
      ],
    },
  ],
});

const code = {
  title: 'Code, while it is being written.',
  panels: [
    {
      tab: 'Write the test',
      scale: 1.25,
      ranges: {},
      before: [...begins({ workWindow: false }, [44, 40]), asked('add a test for the last part')],
      live: [...writes('n1', TEST_FILE, 0.4, 40, 0.08), { at: 4.2, post: [tells('Added. It fails on the old code and passes on the new.'), answered(21), ...meters(45, 41)] }],
    },
  ],
};

const STEPS = ['Reproduce the stall', 'Find what holds the file', 'Send the length with every part', 'Test a 2 GB upload'];
const planAt = (step, stats) => ({
  type: 'plan',
  items: STEPS.map((title, index) => ({ title, status: index < step ? 'completed' : index === step ? 'in_progress' : 'pending' })),
  ...(stats ? { stats } : {}),
});
const cost = (ms, tokens, files = []) => ({ ms, tokens, agentTokens: 0, files });
const plan = {
  title: 'The plan, step by step.',
  panels: [
    {
      tab: 'Fix the stall',
      scale: 1.24,
      open: '.plan summary',
      before: [...begins({}, [30, 34]), asked('fix the stall and prove it'), planAt(0)],
      live: [
        { at: 0.7, post: [planAt(1), ...meters(34, 35)] },
        { at: 1.5, post: [planAt(2), ...meters(38, 37)] },
        { at: 2.5, post: [planAt(3), ...meters(43, 39)] },
        {
          at: 3.6,
          post: [
            tells('Done. A 2 GB upload finishes, and memory stays flat.'),
            planAt(4, [cost(42_000, 3_140), cost(96_000, 11_200), cost(264_000, 48_600, ['src/upload.ts', 'src/parts.ts']), cost(71_000, 9_400)]),
            answered(473),
            ...meters(46, 41),
          ],
        },
        { at: 5.4, click: ['.plan-done > summary', 'Plan'] },
      ],
    },
  ],
};

const worker = (index, label, phaseIndex, wire, more) => ({ type: 'workflow_agent', index, label, phaseIndex, model: wire, attempt: 1, promptPreview: label, ...more });
const SONNET = 'claude-sonnet-5-6';
const OPUS = 'claude-opus-5-6';
/** The run's agents at `at` seconds: when each starts and ends, and what it has used by then. */
const CREW = [
  ['review:bugs', 1, SONNET, 0.6, 3.1, 18_400],
  ['review:speed', 1, SONNET, 0.6, 3.9, 21_700],
  ['review:security', 1, OPUS, 0.8, 4.4, 26_300],
  ['review:tests', 1, SONNET, 1.0, 2.6, 9_800],
  ['fix:upload.ts', 2, OPUS, 4.6, 6.3, 14_200],
  ['fix:parts.ts', 2, OPUS, 4.6, 5.9, 8_600],
];
/** A second of the film is this many of the run's. */
const PACE = 9;
const crewAt = (at) => (now) => [
  sdk({
    type: 'system',
    subtype: 'task_progress',
    tool_use_id: 'wf1',
    summary: 'Review the change, then fix what holds',
    workflow_progress: [
      { type: 'workflow_phase', index: 1, title: 'Review' },
      { type: 'workflow_phase', index: 2, title: 'Fix' },
      ...CREW.filter(([, phase]) => phase === 1 || at >= 4.5).map(([label, phase, wire, from, to, tokens], index) =>
        worker(
          index + 1,
          label,
          phase,
          wire,
          at < from
            ? { state: 'start', queuedAt: now }
            : at < to
              ? { state: 'start', agentId: `crew${index}`, startedAt: now - (at - from) * PACE * 1000, tokens: Math.round((tokens * (at - from + 0.2)) / (to - from + 0.2) / 100) * 100, toolCalls: 3 }
              : { state: 'done', agentId: `crew${index}`, durationMs: (to - from) * PACE * 1000, tokens, toolCalls: 6 }
        )
      ),
    ],
  }),
];
const workflow = {
  title: 'A team of agents, one table.',
  panels: [
    {
      tab: 'Review the change',
      scale: 1.25,
      before: [...begins({}, [31, 35]), asked('review the change with a workflow, then fix what holds')],
      live: [
        {
          at: 0.3,
          post: [
            calls('wf1', 'Workflow', { description: 'Review the change, then fix what holds' }),
            sdk({ type: 'system', subtype: 'task_started', tool_use_id: 'wf1', task_id: 'demo-crew', task_type: 'local_workflow', workflow_name: 'review' }),
          ],
        },
        ...ticks(33, 0.4, 0.2, (tick) => ({ post: crewAt(0.4 + tick * 0.2) })),
        { at: 7.0, post: [sdk({ type: 'system', subtype: 'task_notification', tool_use_id: 'wf1', task_id: 'demo-crew', status: 'completed', usage: { total_tokens: 99_000, tool_uses: 36, duration_ms: 62_000 } }), returns('wf1')] },
        { at: 1.1, click: ['details.agent > summary', 'Review the change'] },
      ],
    },
  ],
};

const letter = (name, body) =>
  sdk({
    type: 'user',
    parent_tool_use_id: null,
    origin: { kind: 'peer', from: 'demo', name, body },
    message: { content: body },
  });
const ASK = 'Which header do you check on the last part? Uploads over 2 GB stall for us.';
const REPLY = 'content-length, on every part. Without it the server waits for the whole file.';
const sessions = {
  title: 'Two sessions, talking to each other.',
  panels: [
    {
      tab: 'Upload client',
      scale: 1.06,
      before: [...begins(NARROW), asked('ask the storage session which header it wants')],
      live: [
        { at: 0.6, post: [calls('s1', 'SendMessage', { to: 'storage-api', summary: 'Ask about the header', message: ASK }), returns('s1')] },
        { at: 1.0, quiet: true, click: ['.peer-message.is-out > summary', 'storage-api'] },
        { at: 4.0, post: [letter('storage-api', REPLY)] },
        { at: 4.25, quiet: true, click: ['.peer-message:not(.is-out) > summary', 'storage-api'] },
        { at: 5.6, post: [tells('Got it. Adding the length to every part.')] },
      ],
    },
    {
      tab: 'Storage API',
      scale: 1.06,
      before: [...begins(NARROW), asked('keep an eye on the storage tests'), tells('All 214 pass. Watching for changes.'), answered(4)],
      live: [
        { at: 1.5, post: [letter('upload-client', ASK)] },
        { at: 1.75, quiet: true, click: ['.peer-message:not(.is-out) > summary', 'upload-client'] },
        { at: 2.3, post: ran('r1', 'Read', { file_path: 'src/parts/check.ts' }) },
        { at: 3.2, post: [calls('r2', 'SendMessage', { to: 'upload-client', summary: 'Answer', message: REPLY }), returns('r2')] },
        { at: 3.45, quiet: true, click: ['.peer-message.is-out > summary', 'upload-client'] },
      ],
    },
  ],
};

/** Where a session works: its folder, the branch, and whether that is a worktree of its own. */
const works = (root, branch, more) => [{ type: 'workspace', root }, { type: 'checkout', checkout: { branch, ...more } }];
const worktrees = {
  title: 'Every session in its own worktree.',
  // One tab at a time: side by side the folder and the branch would be cut short.
  tabbed: true,
  branches: [
    { at: -1, name: 'main' },
    { at: 1.0, name: 'search' },
  ],
  panels: [
    {
      tab: 'Faster search',
      from: 0,
      scale: 1.25,
      before: [...begins({ showPlace: true }, [2, 31], false), ...works('/app', 'main')],
      live: [
        { at: 1.1, post: works('/app', 'search') },
        { at: 1.15, ring: '.place-card' },
        // The names are the ones the button gives: after the branch it was on.
        { at: 2.7, click: ['.place-action', 'worktree'] },
        { at: 2.9, post: works('/app-worktrees/search-1', 'wt/search-1', { worktree: true }) },
        { at: 2.95, ring: '.place-card' },
        { at: 4.0, post: [sdk({ type: 'system', subtype: 'init' }), asked('make the search faster')] },
        { at: 4.4, post: ran('b1', 'Grep', { pattern: 'search(' }) },
        { at: 4.7, post: ran('b2', 'Read', { file_path: 'src/search.ts' }) },
      ],
    },
    {
      tab: 'Login page',
      from: 5.4,
      scale: 1.25,
      before: [...begins({ showPlace: true }, [14, 31]), ...works('/app', 'search'), asked('why does the login page jump?'), tells('The error line has no room of its own, so it pushes the form down.'), answered(8)],
      live: [
        { at: 6.1, post: [sdk({ type: 'system', subtype: 'init' }), asked('fix it in a worktree, I am busy in this one')] },
        { at: 6.7, post: [calls('l1', 'Bash', { command: 'git worktree add ../app-login -b fix-login main' })] },
        { at: 7.5, post: [returns('l1'), ...edited('l2', '../app-login/src/login.css', 40, ['.error { }'], ['.error { min-height: 20px; }'])] },
        { at: 7.6, post: works('/app', 'fix-login', { worktree: true, repo: '/app-login' }) },
        { at: 7.65, ring: '.place-card' },
        { at: 8.7, post: [tells('Fixed on `fix-login`. Your own checkout is as you left it.'), answered(14)] },
      ],
    },
  ],
};

const terminals = {
  title: 'Claude sees your terminals.',
  panels: [
    {
      tab: 'Fix the server',
      scale: 1.16,
      share: 0.6,
      // Auto would not have asked about the command.
      before: [...begins({ ...NARROW, permissionMode: 'acceptEdits' }), asked('why is my dev server down?')],
      live: [
        { at: 0.6, post: [calls('t1', 'mcp__terminals__list_terminals', {})] },
        { at: 1.0, post: [returns('t1'), calls('t2', 'mcp__terminals__read_terminal', { id: 1 })] },
        { at: 1.6, post: [returns('t2'), tells('Port 5173 is taken. Starting yours on 5174.')] },
        {
          at: 2.4,
          post: [
            calls('t3', 'mcp__terminals__run_in_terminal', { command: 'npm run dev -- --port 5174' }),
            {
              type: 'permissionRequest',
              request: {
                requestId: 'ask1',
                toolUseId: 't3',
                toolName: 'terminals: run in terminal',
                title: 'Claude wants to run a command in a terminal',
                detail: 'npm run dev -- --port 5174',
                canRemember: true,
              },
            },
          ],
        },
        { at: 3.9, click: ['.ask-allow', ''] },
        { at: 5.8, post: [returns('t3'), tells('Your server is up on **5174**. Port 5173 was still held by the one you started this morning.'), answered(9)] },
      ],
    },
    {
      terminal: 'Terminal',
      share: 0.4,
      lines: [
        { at: -1, text: '$ npm run dev' },
        { at: -1, text: '' },
        { at: -1, text: 'Error: Port 5173 is', tone: 'bad' },
        { at: -1, text: 'already in use', tone: 'bad' },
        { at: -1, text: '' },
        { at: 4.1, text: '$ npm run dev -- --port 5174', typed: 0.7 },
        { at: 5.1, text: '' },
        { at: 5.1, text: 'ready in 412 ms', tone: 'good' },
        { at: 5.3, text: '' },
        { at: 5.3, text: 'http://localhost:5174/', tone: 'link' },
      ],
    },
  ],
};

const svg = (width, height, inside) => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="Segoe UI, sans-serif">${inside}</svg>`;
const HOME_PAGE = svg(
  1000,
  500,
  '<rect width="1000" height="500" fill="#fde3c0"/><circle cx="735" cy="205" r="92" fill="#f9a24a"/>' +
    '<path d="M0 330L170 190L300 300L470 150L640 310L790 210L1000 340V500H0z" fill="#9db0cc"/>' +
    '<path d="M0 400L210 270L380 380L560 250L760 390L900 310L1000 370V500H0z" fill="#5b769f"/>' +
    '<path d="M0 450L160 380L330 440L520 360L720 450L1000 390V500H0z" fill="#274a45"/>' +
    '<rect width="1000" height="66" fill="#fffaf2"/><circle cx="48" cy="33" r="15" fill="#e4572e"/><text x="76" y="43" font-size="29" font-weight="700" fill="#23312f">Trailhead</text>' +
    '<text x="650" y="42" font-size="24" fill="#5c6b68">Trails</text><text x="755" y="42" font-size="24" fill="#5c6b68">Maps</text><rect x="850" y="13" width="122" height="40" rx="20" fill="#23312f"/><text x="911" y="41" font-size="22" text-anchor="middle" fill="#fff">Join</text>' +
    '<text x="48" y="165" font-size="62" font-weight="700" fill="#23312f">Find your</text><text x="48" y="232" font-size="62" font-weight="700" fill="#23312f">next trail</text>' +
    '<rect x="48" y="262" width="216" height="58" rx="29" fill="#e4572e"/><text x="156" y="300" font-size="26" font-weight="600" text-anchor="middle" fill="#fff">See the map</text>'
);
const phone = (x, inside) => `<g transform="translate(${x} 36)"><rect width="222" height="428" rx="34" fill="#1d2b29"/><svg x="11" y="11" width="200" height="406" viewBox="0 0 200 406">${inside}</svg></g>`;
const PHONES = svg(
  1000,
  500,
  '<rect width="1000" height="500" fill="#d9e4df"/>' +
    phone(
      110,
      '<rect width="200" height="406" rx="24" fill="#fde3c0"/><circle cx="140" cy="120" r="38" fill="#f9a24a"/><path d="M0 220L60 150L110 205L160 160L200 210V406H0z" fill="#5b769f"/><path d="M0 290L80 240L200 300V406H0z" fill="#274a45"/>' +
        '<text x="18" y="62" font-size="27" font-weight="700" fill="#23312f">Next trail</text><rect x="26" y="336" width="148" height="42" rx="21" fill="#e4572e"/><text x="100" y="364" font-size="20" font-weight="600" text-anchor="middle" fill="#fff">Start</text>'
    ) +
    phone(
      389,
      '<rect width="200" height="406" rx="24" fill="#cfe3c6"/><path d="M-10 320C60 300 60 210 120 200S180 90 210 70" fill="none" stroke="#fff" stroke-width="20"/><path d="M30 360C70 280 70 215 118 190S150 110 160 60" fill="none" stroke="#e4572e" stroke-width="7" stroke-dasharray="3 13" stroke-linecap="round"/>' +
        '<path d="M0 90Q60 120 50 200T-10 280z" fill="#8fc1dd"/><circle cx="30" cy="360" r="12" fill="#23312f"/><circle cx="160" cy="60" r="14" fill="#e4572e"/><rect x="16" y="318" width="168" height="66" rx="16" fill="#fff"/><text x="32" y="359" font-size="23" font-weight="700" fill="#23312f">8.4 km</text>'
    ) +
    phone(
      668,
      '<rect width="200" height="406" rx="24" fill="#fffaf2"/><text x="18" y="58" font-size="27" font-weight="700" fill="#23312f">Saved</text>' +
        [
          ['#5b769f', 'Ridge'],
          ['#274a45', 'Forest'],
          ['#f9a24a', 'Dunes'],
        ]
          .map(([colour, name], row) => `<rect x="16" y="${82 + row * 102}" width="168" height="88" rx="14" fill="${colour}"/><text x="32" y="${156 + row * 102}" font-size="22" font-weight="700" fill="#fff">${name}</text>`)
          .join('')
    )
);
const previews = {
  title: 'Pictures and Markdown, right in the chat.',
  panels: [
    {
      tab: 'Home page',
      scale: 1.06,
      files: { 'shots/home-page.png': { svg: HOME_PAGE, size: 318_400 }, 'shots/on-a-phone.png': { svg: PHONES, size: 204_100 } },
      before: [...begins(NARROW), asked('show me the new home page')],
      live: [
        { at: 0.5, post: ran('p1', 'mcp__preview__show_file', { path: 'shots/home-page.png' }) },
        { at: 3.0, post: [asked('and on a phone?')] },
        { at: 3.6, post: ran('p2', 'mcp__preview__show_file', { path: 'shots/on-a-phone.png' }) },
      ],
    },
    {
      tab: 'Speed report',
      scale: 1.06,
      files: {
        'docs/speed.md': {
          state: 'markdown',
          size: 1_240,
          text: '# How fast is it now?\n\nThe home page opens **three times faster**.\n\n| | before | after |\n|---|---|---|\n| First paint | 2.4 s | 0.8 s |\n| Page size | 3.1 MB | 640 KB |\n\n- Pictures load when you reach them\n- Two fonts instead of six',
        },
      },
      before: [...begins(NARROW), asked('write up the speed test')],
      live: [{ at: 1.6, post: ran('p3', 'mcp__preview__show_file', { path: 'docs/speed.md' }) }],
    },
  ],
};

const SPOKEN = ['Run the upload test', ' again', ' with a five', ' gigabyte file', ' and tell me', ' how long it takes'];
const said = SPOKEN.join('');
const dictation = {
  title: 'Hold a key, talk, let go to send.',
  voice: { from: 0.6, to: 3.7 },
  panels: [
    {
      tab: 'Test it again',
      scale: 1.25,
      before: [
        ...begins({ microphone: true, workWindow: false }, [48, 42]),
        { type: 'dictation', state: 'idle', language: 'en' },
        { type: 'dictationOptions', options: { device: '', language: 'en', hold: true, holdKey: 'ControlRight' }, languages: [{ code: 'en', name: 'English', own: 'English' }] },
        asked('show me that it works'),
        tells('A 2 GB file now goes through in 48 seconds.'),
        answered(17),
      ],
      live: [
        { at: 0.6, key: 'down' },
        { at: 0.75, post: [{ type: 'dictation', state: 'listening', language: 'en' }] },
        ...ticks(SPOKEN.length, 1.15, 0.4, (tick) => ({ post: [{ type: 'dictationText', text: SPOKEN.slice(0, tick + 1).join(''), final: false, epoch: 0 }] })),
        { at: 3.7, key: 'up' },
        {
          at: 3.85,
          post: [
            { type: 'dictationText', text: said, final: true, epoch: 0 },
            { type: 'dictationFinal', epoch: 0, text: said },
            { type: 'dictation', state: 'idle', language: 'en' },
          ],
        },
        { at: 4.5, post: [sdk({ type: 'system', subtype: 'init' }), calls('d1', 'Bash', { command: 'npm test -- upload --size 5GB' })] },
        { at: 5.6, post: [returns('d1'), tells('It passes: 5 GB in 1 minute 58 seconds.'), answered(6)] },
      ],
    },
  ],
};

/* ---------------------------------------------------------------- the films */

/** One scene that plays over and over, `length` seconds a turn. */
const loop = (scene, length) => ({ loop: true, length, scenes: [{ ...scene, start: 0, end: length }] });

/** For another place that plays the same conversations: `siteFilms.mjs`. */
export const SCENES = { subagents, thinking, compact, code, plan, workflow, worktrees, terminals, previews, dictation };
export const SAY = { answered, asked, begins, edited, meters, returns, sdk, tells };

/** By the name of the file each is written to. */
export const FILMS = {
  'live-session': {
    length: 16.6,
    scenes: [
      { ...subagents, start: 3.0, end: 7.4 },
      { ...compact([]), start: 7.4, end: 13.4 },
    ],
  },
  subagents: loop(subagents, 6.4),
  thinking: loop(thinking, 7),
  'compact-work': loop(
    compact([
      { at: 6.1, click: ['.work-head', ''] },
      { at: 7.4, click: ['.work summary', 'src/upload.ts'] },
    ]),
    10.2
  ),
  code: loop(code, 6.4),
  plan: loop(plan, 8.4),
  workflow: loop(workflow, 8.4),
  sessions: loop(sessions, 8.2),
  worktrees: loop(worktrees, 11),
  terminals: loop(terminals, 8.4),
  'file-previews': loop(previews, 7),
  'hold-to-talk': loop(dictation, 7.8),
};
