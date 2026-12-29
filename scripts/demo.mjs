import { DEMO_SETTINGS } from './demoSettings.mjs';
import { THEMES } from './themes.mjs';

/**
 * A browser walkthrough of the panel.
 *
 * The webview's whole input surface is the typed protocol, so a page that
 * posts those messages at it IS the panel - the real reducer, the real
 * components, the real CSS. Nothing here is mocked except the host.
 *
 * This is injected by the preview server and never reaches the extension: it
 * lives in scripts/, is not imported by anything under src/ or webview-ui/,
 * and .vscodeignore keeps scripts/ out of the VSIX.
 */

/** A realistic session to open on, so the panel is never judged empty. */
const SEED = [
  { type: 'user', parent_tool_use_id: null, message: { content: 'why is the ingest CPU spiking?' } },
  /**
   * A slash command as a REPLAYED transcript keeps it. Live the panel draws
   * the bubble from what was typed, so this expanded form only ever appears
   * after a reload - which is why it is worth having in the seed at all: it
   * is the one shape the preview cannot otherwise reach. It came back as raw
   * XML in the transcript until 2026-08-28; the bubble should read
   * `/model default` and nothing else.
   *
   * The message tag first and no `<command-args>` on the second one, because
   * both layouts are real - 62 such messages on this machine came in three
   * different tag orders.
   */
  {
    type: 'user',
    parent_tool_use_id: null,
    message: {
      content:
        '<command-name>/model</command-name>\n' +
        '<command-message>model</command-message>\n' +
        '<command-args>default</command-args>',
    },
  },
  {
    type: 'assistant',
    parent_tool_use_id: null,
    message: {
      content: [
        {
          type: 'thinking',
          thinking:
            'Spikes that track file size rather than request rate point at the upload path, not at traffic. Worth checking how attachments are streamed before looking anywhere else.',
        },
      ],
    },
  },
  {
    type: 'assistant',
    parent_tool_use_id: null,
    message: {
      content: [
        { type: 'tool_use', id: 'a1', name: 'Agent', input: { subagent_type: 'Explore', description: 'map the ingest upload path' } },
      ],
    },
  },
  {
    type: 'assistant',
    parent_tool_use_id: 'a1',
    message: { content: [{ type: 'tool_use', id: 't1', name: 'Grep', input: { pattern: 'attachment' } }] },
  },
  {
    type: 'assistant',
    parent_tool_use_id: 'a1',
    message: { content: [{ type: 'text', text: 'Attachments stream through ingest rather than going direct to storage.' }] },
  },
  {
    type: 'assistant',
    parent_tool_use_id: null,
    message: { content: [{ type: 'tool_use', id: 't2', name: 'Read', input: { file_path: 'api/ingest/attachments.mjs' } }] },
  },
  {
    type: 'user',
    parent_tool_use_id: null,
    message: { content: [{ type: 'tool_result', tool_use_id: 't2', content: 'ok' }] },
  },
  {
    // Sent while the turn above was still running, and put back into the
    // transcript on reopen by `foldedSends.ts`. It is an ordinary bubble with
    // one difference worth seeing: no Rewind, because a message the CLI folded
    // into a turn never started one and has no checkpoint behind it.
    type: 'user',
    parent_tool_use_id: null,
    isQueuedCommand: true,
    message: { content: 'and put the write-up somewhere I can find it' },
  },
  {
    type: 'assistant',
    parent_tool_use_id: null,
    message: { id: 'demo-mid-reply', content: [{ type: 'thinking', thinking: 'The write-up belongs next to the other performance notes, so docs/perf is the place.' }] },
  },
  {
    // What Claude said to that message. It lands between two calls, and with
    // "compact work" on it stays out of the work window as an answer would
    // (`reply` in session/types.ts) rather than folding in as narration. It
    // comes as a second thinking block of the same response, as most of them
    // do (`isProgressUpdate`), and is drawn as text.
    type: 'assistant',
    parent_tool_use_id: null,
    thinking_duration_ms: 1,
    message: { id: 'demo-mid-reply', content: [{ type: 'thinking', thinking: "Will do - it goes in docs/perf/attachments.md once the profile is in.\n\n" }] },
  },
  {
    // With the Bash below, a work window after the reply.
    type: 'assistant',
    parent_tool_use_id: null,
    message: { content: [{ type: 'tool_use', id: 't3a', name: 'Grep', input: { pattern: 'createHash', path: 'api/ingest' } }] },
  },
  {
    type: 'user',
    parent_tool_use_id: null,
    message: { content: [{ type: 'tool_result', tool_use_id: 't3a', content: 'api/ingest/hash.mjs:4' }] },
  },
  {
    // A command long enough to be cut at the panel's edge, and on two lines,
    // so the row's fold has something to show that the line does not: open it
    // for the whole command and its Copy.
    type: 'assistant',
    parent_tool_use_id: null,
    message: {
      content: [
        {
          type: 'tool_use',
          id: 't3',
          name: 'Bash',
          input: {
            command:
              'node --cpu-prof --cpu-prof-dir=.profiles api/ingest/server.mjs &\n' +
              "sleep 2 && curl -s -X POST localhost:3000/v1/ingest -F file=@fixtures/large-attachment.bin -o /dev/null -w '%{time_total}\\n'",
          },
        },
      ],
    },
  },
  {
    type: 'user',
    parent_tool_use_id: null,
    message: { content: [{ type: 'tool_result', tool_use_id: 't3', content: '4.812' }] },
  },
  {
    // A finding between two calls. Long enough to be more than "now the next
    // step", so with "compact work" on it stands in full between two windows
    // (`standsInFull` in grouping.ts) instead of folding in as narration.
    type: 'assistant',
    parent_tool_use_id: null,
    message: {
      content: [
        {
          type: 'text',
          text:
            'Most of the 4.8 seconds is spent before the first byte reaches storage: ingest reads the whole ' +
            'attachment into memory to hash it, and only then sends it on. Streaming the hash would let both start together.',
        },
      ],
    },
  },
  {
    type: 'assistant',
    parent_tool_use_id: null,
    message: { content: [{ type: 'tool_use', id: 't3b', name: 'Read', input: { file_path: 'api/ingest/hash.mjs' } }] },
  },
  {
    type: 'user',
    parent_tool_use_id: null,
    message: { content: [{ type: 'tool_result', tool_use_id: 't3b', content: 'ok' }] },
  },
  {
    // With the Read above, a work window after the finding.
    type: 'assistant',
    parent_tool_use_id: null,
    message: { content: [{ type: 'tool_use', id: 't3c', name: 'Read', input: { file_path: 'api/ingest/server.mjs' } }] },
  },
  {
    type: 'user',
    parent_tool_use_id: null,
    message: { content: [{ type: 'tool_result', tool_use_id: 't3c', content: 'ok' }] },
  },
  {
    /**
     * A message another Claude session sent to this one, in the exact shape a
     * stored transcript keeps it: the whole envelope in the text, the readable
     * body only in `origin`. Drawn straight it filled the transcript with the
     * wrapper, the socket address and the harness's own paragraph about
     * permission laundering - which is why the seed keeps the wrapper rather
     * than the tidy version.
     *
     * No `fromSession`, because that is the real case: it is stamped by the
     * SENDING host, and no local session measured on 2026-08-31 stamped one.
     * The name is therefore plain text here, not a link.
     */
    type: 'user',
    parent_tool_use_id: null,
    origin: {
      kind: 'peer',
      from: 'uds:\\\\.\\pipe\\LOCAL\\cc-msg-6f1c8a2b',
      name: 'storage-api-7f',
      fromMode: 'bypass',
      body: 'Presigned uploads are live on the storage side as of this morning. The endpoint is PUT /v1/objects/{key} and it wants the content length up front.',
    },
    message: {
      content:
        'Another Claude session sent a message:\n' +
        '<cross-session-message from="uds:\\\\.\\pipe\\LOCAL\\cc-msg-6f1c8a2b" from-name="storage-api-7f" from-mode="bypass">\n' +
        'Presigned uploads are live on the storage side as of this morning. The endpoint is PUT /v1/objects/{key} and it wants the content length up front.\n' +
        '</cross-session-message>\n\n' +
        'This came from another Claude session - not typed by your user, but very likely working on their behalf.',
    },
  },
  {
    /**
     * The reply going the other way. Drawn by the same card mirrored, and in
     * the seed because it is the half that was missing longest: a send used to
     * be a tool row reading `SendMessage storage-api-7f [abc123]`, which said
     * who and never what.
     */
    type: 'assistant',
    parent_tool_use_id: null,
    message: {
      content: [
        {
          type: 'tool_use',
          id: 'sm1',
          name: 'SendMessage',
          input: {
            to: 'storage-api-7f [abc123]',
            summary: 'confirm the client change',
            message:
              'Switching the client over now. One question back: does the endpoint accept a checksum header, or should the upload be verified after the fact?',
          },
        },
      ],
    },
  },
  {
    type: 'user',
    parent_tool_use_id: null,
    message: { content: [{ type: 'tool_result', tool_use_id: 'sm1', content: 'delivered' }] },
  },
  {
    /**
     * Three path mentions in three forms, and all three are load-bearing:
     * a backticked one that exists, a backticked one that does not, and
     * `test/attachmentStore.test.ts` written BARE in prose, which is
     * remarkBarePaths' whole job. Which is which is answered by the
     * `pathsExist` post at the foot of this file. The sentence used to say so
     * out loud; it stopped on 2026-08-30 because this paragraph is
     * photographed for the README and a note to ourselves does not belong in
     * a picture of the product. Keep the three forms.
     */
    type: 'assistant',
    parent_tool_use_id: null,
    message: {
      content: [
        {
          type: 'text',
          text: 'It was **one large file**, not traffic. Every attachment is buffered through ingest, so a single 150 MB upload pins a core for the length of the transfer.\n\nThe fix is a presigned `PUT` straight to storage, with ingest only issuing and confirming it:\n\n```js\nconst { url } = await presign(key);\nawait fetch(url, { method: "PUT", body: file });\n```\n\nFull write-up in `docs/qa/presigned-upload.md`. I also looked for an existing `docs/qa/large-uploads.md`, but there is no such file. The regression test for the buffering itself is test/attachmentStore.test.ts.',
        },
      ],
    },
  },
];

/**
 * A 4x4 slate-grey PNG, so an image chip in the demo has something to draw.
 *
 * Inline rather than a file: `previewServer.mjs` serves this module and
 * nothing else, and a demo that needs a second asset on disk is a demo that
 * breaks when the asset is not there.
 */
const DEMO_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAHElEQVQIW2NkYGD4z0AEYBxViGwK' +
  'hqNoQIYjPwAAvBAJASj9ZQAAAAAASUVORK5CYII=';

/**
 * The files the `filePreviews` state's cards ask for, by path, and what the
 * demo answers in the host's place. The screenshot is an SVG drawn here rather
 * than a PNG on disk, for the reason `DEMO_PNG` above is inline; the blob's
 * type is what the panel draws by, so the `.png` name does not matter.
 */
const PREVIEW_FILES = {
  '.screenshots/upload-page.png': {
    size: 48213,
    svg:
      '<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="400" viewBox="0 0 1000 400">' +
      '<rect width="1000" height="400" fill="#161b26"/>' +
      '<rect width="1000" height="52" fill="#0d1117"/>' +
      '<circle cx="30" cy="26" r="10" fill="#f97316"/>' +
      '<text x="50" y="32" font-family="Segoe UI, sans-serif" font-size="16" fill="#f9fafb">Acme Storage</text>' +
      '<text x="740" y="32" font-family="Segoe UI, sans-serif" font-size="14" fill="#6b7280">Files</text>' +
      '<text x="800" y="32" font-family="Segoe UI, sans-serif" font-size="14" fill="#f9fafb">Uploads</text>' +
      '<rect x="800" y="40" width="54" height="2" fill="#f97316"/>' +
      '<text x="880" y="32" font-family="Segoe UI, sans-serif" font-size="14" fill="#6b7280">Settings</text>' +
      '<text x="60" y="106" font-family="Segoe UI, sans-serif" font-size="26" font-weight="600" fill="#e5e7eb">Upload a file</text>' +
      '<rect x="60" y="128" width="880" height="150" rx="10" fill="#1f2633" stroke="#4b5563" stroke-width="2" stroke-dasharray="8 6"/>' +
      '<text x="500" y="190" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="16" fill="#cbd5e1">large-attachment.bin - 150 MB</text>' +
      '<rect x="250" y="212" width="500" height="10" rx="5" fill="#334155"/>' +
      '<rect x="250" y="212" width="360" height="10" rx="5" fill="#3b82f6"/>' +
      '<text x="500" y="248" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="13" fill="#94a3b8">Uploading straight to storage - 72%</text>' +
      '<text x="60" y="326" font-family="Segoe UI, sans-serif" font-size="14" fill="#94a3b8">The server only confirms the upload once it lands.</text>' +
      '<rect x="820" y="300" width="120" height="40" rx="8" fill="#2563eb"/>' +
      '<text x="880" y="326" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="15" fill="#ffffff">Cancel</text>' +
      '</svg>',
  },
  'docs/qa/presigned-upload.md': {
    preview: {
      state: 'markdown',
      size: 1180,
      text: [
        '# Presigned uploads',
        '',
        'Ingest no longer buffers attachments. It issues a presigned `PUT` and confirms the object once the client has written it.',
        '',
        '## What changed',
        '',
        '- `POST /v1/ingest` returns `{ url, key }` instead of accepting the body.',
        '- The client uploads straight to storage, then calls `POST /v1/ingest/confirm`.',
        '- A confirm for a key that was never written answers `409`.',
        '',
        '## Measured',
        '',
        '| | before | after |',
        '|---|---|---|',
        '| CPU during a 150 MB upload | 98% of one core | 3% |',
        '| Ingest memory peak | 1.2 GB | 140 MB |',
        '',
        '## Still open',
        '',
        '- Resumable uploads for files over 5 GB.',
        '- A cleanup job for keys issued and never confirmed.',
      ].join('\n'),
    },
  },
  'docs/qa/upload-load-test.pdf': { preview: { state: 'other', size: 284113 } },
};

/** The effort levels the CLI reports for every current model but Haiku 4.5. */
const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'];

export { DEMO_SETTINGS };

const settingsFrame = (overrides) => ({
  type: 'settings',
  settings: { ...DEMO_SETTINGS, ...overrides },
});

/**
 * A run's last words and its end, as the host posts them - shared by the
 * microphone-on Send ('Run done') and the stopped one ('Last words'), which
 * differ only in whether the microphone then goes idle.
 */
const LAST_WORDS = [
  {
    type: 'dictationText',
    text: 'move the upload to a presigned put and measure the cpu again',
    final: true,
    epoch: 0,
  },
  {
    type: 'dictationFinal',
    epoch: 0,
    text: 'move the upload to a presigned put and measure the cpu again',
  },
];

/**
 * A conversation long enough that its head is not drawn: 400 blocks, of which
 * the newest 150 are mounted (`webview-ui/src/session/transcriptWindow.ts`).
 * Scroll up to watch older ones arrive without the text moving; the line
 * "Show earlier messages" heads the list until all of it is drawn.
 */
const LONG_TOPICS = [
  'tighten the retry on the upload endpoint',
  'move the thumbnail job onto the worker queue',
  'add a test for an empty export',
  'cache the pricing lookup for a minute',
  'log the slow queries above 200ms',
];
const LONG_SESSION = Array.from({ length: 200 }, (_, index) => {
  const topic = LONG_TOPICS[index % LONG_TOPICS.length];
  return [
    { type: 'user', parent_tool_use_id: null, message: { content: `Step ${index + 1}: ${topic}.` } },
    {
      type: 'assistant',
      parent_tool_use_id: null,
      message: {
        id: `demo-long-${index}`,
        content: [{ type: 'text', text: `Done with step ${index + 1} - ${topic}, and the suite still passes.` }],
      },
    },
  ];
}).flat();

const STATES = {
  longSession: [{ type: 'history', messages: LONG_SESSION }],
  /**
   * The Answer style row over a machine whose own `~/.claude/settings.json`
   * sets a style. Worth a state of its own because it is the one row in
   * Settings whose text is not simply the choice next to it: `default` means
   * "send no start option", so the CLI follows its own settings file, and the
   * row names what that resolves to - `Default - Concise`. Getting it to say
   * plain `Default` over a Concise session was the reported bug (2026-08-27).
   *
   * `Proactive` is in the list for the second half of it: the styles used to
   * be hardcoded, so a style the CLI offers and this panel had never heard of
   * could not be picked at all. Measured on a real session by
   * `scripts/probe-output-style.mjs`.
   */
  outputStyle: [
    { type: 'outputStyles', styles: ['default', 'Proactive', 'Concise', 'Explanatory', 'Learning'], inForce: 'Concise' },
    settingsFrame({ outputStyle: 'default' }),
  ],
  /**
   * The radio strip above the place pills: a station playing (in another
   * tab - `playsHere: false`, so the preview streams nothing) and, under its
   * own button, the strip before any station is saved.
   */
  radio: [
    {
      type: 'radioState',
      radio: {
        on: true,
        playing: true,
        station: { name: 'Night Drive FM', url: 'https://radio.example/live.mp3' },
        index: 1,
        count: 4,
        playsHere: false,
      },
    },
  ],
  radioEmpty: [{ type: 'radioState', radio: { on: true, playing: false, index: 0, count: 0, playsHere: false } }],
  /** The strip after a station would not start, and while the microphone dictates. */
  radioFailed: [
    {
      type: 'radioState',
      radio: {
        on: true,
        playing: false,
        station: { name: 'Night Drive FM', url: 'https://radio.example/live.mp3' },
        index: 1,
        count: 4,
        playsHere: false,
        failed: 'Press Play to listen to Night Drive FM',
      },
    },
  ],
  radioMuted: [
    {
      type: 'radioState',
      radio: {
        on: true,
        playing: true,
        station: { name: 'Night Drive FM', url: 'https://radio.example/live.mp3' },
        index: 1,
        count: 4,
        playsHere: false,
        muted: true,
      },
    },
  ],
  /** A station from the search being listened to before it is added. */
  radioPreview: [
    {
      type: 'radioState',
      radio: {
        on: true,
        playing: true,
        station: { name: 'Harbour Lights Radio', url: 'https://radio.example/preview.mp3' },
        index: 0,
        count: 4,
        playsHere: false,
        preview: true,
      },
    },
  ],
  /**
   * A reply to part of an answer. Select any text in a reply for the Copy /
   * Reply bar; Reply puts it above the input. This key shows the other end:
   * the sent bubble, its quote drawn as a strip rather than as `>` lines,
   * and the answer to it; then a quote sent on its own, with nothing typed,
   * which is the strip alone. The content is the exact shape `withReply`
   * sends.
   */
  replyQuote: [
    {
      type: 'sdkMessage',
      payload: {
        type: 'user',
        parent_tool_use_id: null,
        message: {
          content:
            '> Every attachment was buffered through ingest, so a 150 MB upload pinned a core.\n\nWhy did nobody see that in staging?',
        },
      },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'assistant',
        parent_tool_use_id: null,
        message: {
          content: [
            {
              type: 'text',
              text: 'Staging caps uploads at 10 MB, so the largest file it ever saw was buffered in well under a second. The spike only appears above roughly 80 MB.',
            },
          ],
        },
      },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'user',
        parent_tool_use_id: null,
        message: { content: '> The spike only appears above roughly 80 MB.' },
      },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'assistant',
        parent_tool_use_id: null,
        message: {
          content: [
            {
              type: 'text',
              text: 'Below that size the whole file fits in the buffer ingest already holds, so it never waits on the disk. Above it, every chunk does.',
            },
          ],
        },
      },
    },
  ],
  /**
   * A draft for somebody else, set apart in a quote between lines meant for
   * the reader. Hover the quote for its own Copy at its upper right, which
   * takes the letter alone and without its `>` marks; the reply's Copy at the
   * lower right takes all of it.
   */
  quotedDraft: [
    {
      type: 'sdkMessage',
      payload: {
        type: 'user',
        parent_tool_use_id: null,
        message: { content: 'draft a reply to Dana about the upload fix' },
      },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'assistant',
        parent_tool_use_id: null,
        message: {
          content: [
            {
              type: 'text',
              text: [
                '**Draft:**',
                '',
                '> Hi Dana,',
                '>',
                '> Thanks for flagging the CPU spikes. The cause was one large file, not traffic:',
                '>',
                '> - Every attachment was buffered through ingest, so a 150 MB upload pinned a core.',
                '> - Uploads now go straight to storage with a presigned `PUT`.',
                '> - Ingest only issues and confirms the upload.',
                '>',
                '> Two things before we ship:',
                '>',
                '> 1. Can the mobile client switch to the new endpoint this week?',
                '> 2. Should the old path stay behind a flag for a release?',
                '>',
                '> Write-up: https://example.com/qa/presigned-upload',
                '>',
                '> Best,',
                '> Sam',
                '',
                'Kept it short so the two questions get a direct answer.',
              ].join('\n'),
            },
          ],
        },
      },
    },
  ],
  /**
   * The suggested next message, greyed into the empty box once the turn is
   * over. Tab or the Right arrow puts it in the box; typing anything hides it,
   * and the next turn takes it away. Shaped like the measured frame
   * (`scripts/probe-prompt-suggestion.mjs`), which lands just after the result.
   */
  promptSuggestion: [
    {
      type: 'sdkMessage',
      payload: {
        type: 'user',
        parent_tool_use_id: null,
        message: { content: 'why do uploads over 100 MB time out?' },
      },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'assistant',
        parent_tool_use_id: null,
        message: {
          content: [
            {
              type: 'text',
              text: [
                'The upload handler reads the whole body into memory before it writes anything, so a large file holds the request open past the 60-second gateway timeout.',
                '',
                'Two ways to fix it:',
                '',
                '1. Stream the body to storage as it arrives.',
                '2. Have the client upload straight to storage with a presigned URL.',
                '',
                'Which one should I implement?',
              ].join('\n'),
            },
          ],
        },
      },
    },
    {
      type: 'sdkMessage',
      payload: { type: 'result', subtype: 'success', duration_ms: 5200, num_turns: 1, total_cost_usd: 0.02 },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'prompt_suggestion',
        suggestion: 'Go with the presigned URL',
        uuid: '8d0c6a52-5b1e-4f7a-9a43-2f6f1c0d7e11',
        session_id: 'demo',
      },
    },
  ],
  /**
   * Claude reading the editor's own terminals.
   *
   * The switch in Settings says the feature exists; this says what it DOES,
   * which is the thing a reader wants to see. The answer is shaped like the
   * real tool's output - a numbered terminal, its command, how long it has
   * been running, and the one that cannot be read because it was open before
   * the window was.
   */
  /**
   * Three files put in the chat with `show_file`: a screenshot, a Markdown
   * write-up and a type the chat does not preview. The host's answers are the
   * demo's own - see `PREVIEW_FILES` and `answer.readFilePreview` - so the
   * cards draw here as they do in VS Code. A video is not among them: a demo
   * has no recording to play.
   */
  filePreviews: [
    {
      type: 'sdkMessage',
      payload: {
        type: 'user',
        parent_tool_use_id: null,
        message: { role: 'user', content: 'show me the upload page now, and the write-up' },
      },
    },
    ...[
      ['fp1', { path: '.screenshots/upload-page.png', caption: 'The upload page during a 150 MB upload' }],
      ['fp2', { path: 'docs/qa/presigned-upload.md' }],
      ['fp3', { path: 'docs/qa/upload-load-test.pdf', caption: 'The load test report from staging' }],
    ].flatMap(([id, input]) => [
      {
        type: 'sdkMessage',
        payload: {
          type: 'assistant',
          parent_tool_use_id: null,
          message: { content: [{ type: 'tool_use', id, name: 'mcp__preview__show_file', input }] },
        },
      },
      {
        type: 'sdkMessage',
        payload: {
          type: 'user',
          parent_tool_use_id: null,
          message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'Shown to the user.' }] },
        },
      },
    ]),
  ],
  terminals: [
    {
      type: 'sdkMessage',
      payload: {
        type: 'user',
        parent_tool_use_id: null,
        message: { role: 'user', content: 'what is running in my terminals right now?' },
      },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'assistant',
        parent_tool_use_id: null,
        message: {
          content: [
            { type: 'tool_use', id: 'tm1', name: 'mcp__terminals__list_terminals', input: {} },
          ],
        },
      },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'user',
        parent_tool_use_id: null,
        message: { content: [{ type: 'tool_result', tool_use_id: 'tm1', content: 'ok' }] },
      },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'assistant',
        parent_tool_use_id: null,
        message: {
          content: [{ type: 'text', text: 'Two of the three are working:\n\n- **[1] dev server** - `npm run dev`, up for 2h 14m, listening on 5173.\n- **[2] tests** - `npm run test -- --watch`, last run failed on `attachmentStore`.\n- **[3]** was open before this window started, so it cannot be read at all.\n\nNothing is bound to 3000, so the API is not running - which is why the upload page answers nothing.' }],
        },
      },
    },
    // The other half of the same switch, and the half the row's old text did
    // not have: the run goes into a VS Code terminal of Claude's own, so the
    // user watches it rather than waiting at a blank screen.
    {
      type: 'sdkMessage',
      payload: {
        type: 'user',
        parent_tool_use_id: null,
        message: { role: 'user', content: 'start the API and run the upload tests where I can see them' },
      },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'assistant',
        parent_tool_use_id: null,
        message: {
          content: [
            {
              type: 'tool_use',
              id: 'tm2',
              name: 'mcp__terminals__run_in_terminal',
              input: { command: 'npm run test:upload' },
            },
          ],
        },
      },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'user',
        parent_tool_use_id: null,
        message: { content: [{ type: 'tool_result', tool_use_id: 'tm2', content: 'ok' }] },
      },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'assistant',
        parent_tool_use_id: null,
        message: {
          content: [{ type: 'text', text: 'Running in terminal **[4]** - it is open beside this panel, so you can watch it go.\n\n18 of 20 passed so far. Both failures are in `attachmentStore`, and both are the presigned PUT returning 403 rather than the upload itself.' }],
        },
      },
    },
    // The run outlived the wait, so the end arrives on its own afterwards -
    // this is the message the host sends itself, and the row under it is the
    // note the panel draws from the first line of it. The tag is
    // `TERMINAL_LATE_END_TAG` in `src/terminalNames.ts`; spelled out here
    // because this file is plain JS and cannot import it.
    {
      type: 'sdkMessage',
      payload: {
        type: 'user',
        parent_tool_use_id: null,
        message: {
          content:
            '<vscode-terminal-finished>\n' +
            '`npm run test:upload` finished in VS Code terminal [4] - exit 1.\nIt was started earlier with run_in_terminal - by this session or by one of its subagents - and was reported as still running at the time. Nothing new was started. Only the end of its output is below; read_terminal with id 4 reads more of it.\n' +
            '(this is the most recent part of the output only, not all of it)\n\n' +
            '  2 failing\n\n  attachmentStore > signs a PUT the bucket accepts\n    AssertionError: expected 403 to be 200\n' +
            '</vscode-terminal-finished>',
        },
      },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'assistant',
        parent_tool_use_id: null,
        message: {
          content: [{ type: 'text', text: 'It finished on exit 1, with the two `attachmentStore` failures still there. Both are the presigned PUT answering 403, so the upload code is fine and the signing is not - the policy is signing `PUT` and the client is sending `PUT` with `x-amz-acl`, which is not in the signed headers.' }],
        },
      },
    },
  ],
  plan: [
    {
      type: 'plan',
      items: [
        { title: 'Reproduce the spike with one large upload', status: 'completed' },
        { title: 'Find where attachments are buffered', status: 'completed' },
        { title: 'Move the transfer to a presigned PUT', status: 'in_progress' },
        { title: 'Measure the CPU again', status: 'pending' },
        { title: 'Write the regression test', status: 'pending' },
      ],
    },
  ],
  /**
   * The same plan, finished, with what each step cost. Posting it drops the
   * receipt card into the conversation - the pin has nothing left to say once
   * every step is done, so this is the only way to see the figures.
   *
   * `stats` lines up with `items` by index, exactly as the host sends it. Step
   * four spent everything in a fan-out, which is why its own token figure is
   * small beside its agent total: the two are different measures and the card
   * draws them apart.
   */
  planDone: [
    {
      type: 'plan',
      items: [
        { title: 'Reproduce the spike with one large upload', status: 'completed' },
        { title: 'Find where attachments are buffered', status: 'completed' },
        { title: 'Move the transfer to a presigned PUT', status: 'completed' },
        { title: 'Measure the CPU again', status: 'completed' },
        { title: 'Write the regression test', status: 'completed' },
      ],
      stats: [
        { ms: 42_000, tokens: 3_140, agentTokens: 0, files: [] },
        { ms: 96_000, tokens: 11_200, agentTokens: 0, files: [] },
        {
          ms: 264_000,
          tokens: 48_600,
          agentTokens: 0,
          files: [
            'src/attachmentStore.ts',
            'src/sessionPanel.ts',
            'webview-ui/src/components/Composer.tsx',
          ],
        },
        { ms: 71_000, tokens: 2_900, agentTokens: 184_000, files: [] },
        { ms: 118_000, tokens: 9_400, agentTokens: 0, files: ['test/attachmentStore.test.ts'] },
      ],
    },
  ],
  permission: [
    {
      type: 'permissionRequest',
      request: {
        requestId: 'demo-1',
        toolUseId: 'x1',
        toolName: 'Bash',
        title: 'Claude wants to run a command',
        detail: 'npm run test:unit -- attachments',
        reason: 'Commands are not pre-approved in this session',
        canRemember: true,
      },
    },
    // The card for an MCP tool, which until `run_in_terminal` nothing here
    // could draw: the two plan tools and the two reading terminal ones are all
    // pre-approved, so no in-process tool had ever reached the prompt. Both
    // fields are what the host really sends - `friendlyToolName` turns the
    // address into the chip, and `fallbackTitle` composes the sentence - but a
    // seeded request carries them already rendered, so this exercises the CARD
    // rather than the two functions.
    {
      type: 'permissionRequest',
      request: {
        requestId: 'demo-2',
        toolUseId: 'x2',
        toolName: 'terminals: run in terminal',
        title: 'Claude wants to run terminals: run in terminal: npm test',
        detail: 'npm test',
        reason: 'It runs in a VS Code terminal of its own, where you can watch it',
        canRemember: true,
      },
    },
    // A tool from an MCP server a project configured: the chip says where
    // it came from (the label already names it), and this ask is one the
    // CLI marked to open on Deny.
    {
      type: 'permissionRequest',
      request: {
        requestId: 'demo-3',
        toolUseId: 'x3',
        toolName: 'github: create issue',
        title: 'Claude wants to run github: create issue',
        // All of what the call carries, as the host sends it (`cardDetail`).
        detail: JSON.stringify(
          {
            owner: 'example',
            repo: 'uploads',
            title: 'Flaky upload test on Windows',
            labels: ['bug', 'windows'],
            body: 'The retry test fails about one run in ten.\n\nSeen since the presign handler moved.',
            assignees: ['dana'],
            milestone: 4,
          },
          null,
          2
        ),
        server: { name: 'github', from: 'this project' },
        defaultToNo: true,
        canRemember: false,
      },
    },
    // Auto mode's own check could not run, so the CLI asks instead of
    // refusing (`askWhenAutoModeCannotCheck`). Allow covers this call only,
    // so there is no "allow for session", and the note says why.
    {
      type: 'permissionRequest',
      request: {
        requestId: 'demo-4',
        toolUseId: 'x4',
        toolName: 'Bash',
        title: 'Claude wants to run a command',
        detail: 'npm publish --dry-run',
        also: 'dangerouslyDisableSandbox: true\nallowed_domains: ["registry.npmjs.org"]',
        reason: 'Auto mode could not check this action, so it is asking you.',
        defaultToNo: true,
        canRemember: false,
      },
    },
  ],
  attachments: [
    { type: 'workspace', root: '/repo', memoryDir: '/home/user/.claude/projects/repo/memory' },
    { type: 'attachPaths', paths: ['api/ingest/attachments.mjs', 'src/constants.mjs'] },
    {
      // Deliberately NOT one of the attached paths above: the same file in both
      // places is correctly shown once, which would hide the dashed chip this
      // is here to demonstrate.
      type: 'activeFile',
      file: { path: 'src/constants/limits.mjs', startLine: 42, endLine: 58 },
    },
  ],
  /**
   * What a right click in the editor puts in the composer. Two of them in a
   * row on purpose: the second is the case the tick exists for - the same
   * reference asked for twice still lands, and it lands AFTER the first
   * rather than over it, which is the whole of `draftWithAppended`.
   *
   * Never sent. Everything here stops at the draft, with the cursor after it.
   */
  prefill: [
    { type: 'prefill', text: 'Explain src/constants/limits.mjs:42-58' },
    { type: 'prefill', text: 'src/constants/limits.mjs:42-58' },
  ],
  subagents: [
    {
      type: 'sdkMessage',
      payload: {
        type: 'assistant',
        parent_tool_use_id: null,
        message: {
          content: [
            { type: 'tool_use', id: 'b1', name: 'Agent', input: { subagent_type: 'general-purpose', description: 'check the storage quota accounting', model: 'opus', effort: 'high' } },
          ],
        },
      },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'assistant',
        parent_tool_use_id: 'b1',
        message: { content: [{ type: 'tool_use', id: 't7', name: 'Bash', input: { command: 'npm run test:unit' } }] },
      },
    },
    // A subagent dispatched by another one - the (+N) badge on b1's collapsed
    // row only shows once it has a nested AgentNode of its own, not a tool call.
    {
      type: 'sdkMessage',
      payload: {
        type: 'assistant',
        parent_tool_use_id: 'b1',
        message: {
          content: [
            { type: 'tool_use', id: 'b2', name: 'Agent', input: { subagent_type: 'Explore', description: 'check the mobile client for the same defect' } },
          ],
        },
      },
    },
    // agentProgressSummaries (the `subagentProgress` switch, sessionOptions.ts)
    // is what makes the CLI
    // emit this at all - a plain `summary`, no workflow_progress, folded onto
    // b1's own node as the live present-tense line next to its "running" dot.
    // `usage` rides the same frame - AgentNode.usage - and shows up as
    // "12.4k tokens - 45s" beside b1's tool-call count. b1's spawn above
    // carries explicit `model: 'opus'` and `effort: 'high'` overrides too, so
    // "Opus 5 - high effort" shows up right beside it - AgentNode.model and
    // .effort, absent unless the dispatch overrode them.
    {
      type: 'sdkMessage',
      payload: {
        type: 'system',
        subtype: 'task_progress',
        tool_use_id: 'b1',
        summary: 'Cross-referencing quota writes against the S3 bucket size',
        usage: { total_tokens: 12400, tool_uses: 3, duration_ms: 45000 },
      },
    },
  ],

  /**
   * A forked skill, which is what `/code-review` and `/simplify` are.
   *
   * These frames are the panel's OWN, not the CLI's: measured 2026-08-29 with
   * `scripts/probe-skill-fork.mjs`, a skill the user invoked by typing its
   * slash command puts nothing at all on the wire while it runs - no
   * `tool_use`, no assistant frame, no progress - and its answer arrives in
   * one burst at the end. So the host reads the fork's own
   * `subagents/agent-<id>.jsonl` as it is written and manufactures exactly
   * these, shaped as the frames the model-invoked path DOES send, so one fold
   * and one renderer serve both. `src/forkedSkill.ts` builds them.
   *
   * What to look at: the box is labelled with the command in the editor's
   * monospace (`/code-review`, `.agent-label-skill`) and says `forked skill`
   * rather than a subagent type, because one is work a person asked for by
   * name and the other is work the model chose to fan out.
   */
  forkedSkill: [
    {
      type: 'sdkMessage',
      payload: {
        type: 'assistant',
        parent_tool_use_id: null,
        message: {
          role: 'assistant',
          content: [
            { type: 'tool_use', id: 'skill_fork_a12bcb09', name: 'Skill', input: { skill: 'code-review' } },
          ],
        },
      },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'assistant',
        parent_tool_use_id: 'skill_fork_a12bcb09',
        message: {
          role: 'assistant',
          content: [{ type: 'text', text: 'Reading the diff before forming any view of it.' }],
        },
      },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'assistant',
        parent_tool_use_id: 'skill_fork_a12bcb09',
        message: {
          role: 'assistant',
          content: [{ type: 'tool_use', id: 'fk1', name: 'Bash', input: { command: 'git diff --stat' } }],
        },
      },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'user',
        parent_tool_use_id: 'skill_fork_a12bcb09',
        message: {
          role: 'user',
          content: [{ type: 'tool_result', tool_use_id: 'fk1', content: ' 3 files changed' }],
        },
      },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'assistant',
        parent_tool_use_id: 'skill_fork_a12bcb09',
        message: {
          role: 'assistant',
          content: [{ type: 'tool_use', id: 'fk2', name: 'Read', input: { file_path: 'api/ingest/attachments.mjs' } }],
        },
      },
    },
  ],

  /** A subagent the user stopped mid-run - status: 'stopped', not 'done'. */
  stopped: [
    {
      type: 'sdkMessage',
      payload: {
        type: 'assistant',
        parent_tool_use_id: null,
        message: {
          content: [
            { type: 'tool_use', id: 'st1', name: 'Agent', input: { subagent_type: 'general-purpose', description: 'audit every client for the same defect' } },
          ],
        },
      },
    },
    {
      type: 'sdkMessage',
      payload: { type: 'system', subtype: 'task_started', tool_use_id: 'st1', task_id: 'demo-stopped-task', is_backgrounded: true },
    },
    // Final, settled usage - larger than the live "Subagents" scenario's
    // reading above, since a stopped run kept going past that last live tick.
    {
      type: 'sdkMessage',
      payload: {
        type: 'system',
        subtype: 'task_notification',
        tool_use_id: 'st1',
        status: 'stopped',
        usage: { total_tokens: 28_900, tool_uses: 5, duration_ms: 68_000 },
      },
    },
  ],

  /**
   * What Stop looks like from the webview's side, both ways round.
   *
   * The panel cannot tell these apart on its own, which is the whole reason
   * `interruptSettled` exists. A message sent mid-turn is either still in the
   * CLI's queue - so it becomes its own turn a moment after the abort - or was
   * already folded into the turn being aborted, in which case nothing follows
   * and the panel is idle. Guessing which used to leave the spinner up for a
   * turn that never came; the CLI's interrupt receipt is asked instead.
   *
   * Posted in the order the SDK documents: the receipt is written before the
   * interrupted turn's own result.
   */
  interruptFolded: [
    { type: 'sdkMessage', payload: { type: 'system', subtype: 'init' } },
    { type: 'interruptSettled', queuedSurvives: false },
    {
      type: 'sdkMessage',
      payload: { type: 'result', subtype: 'error_during_execution', duration_ms: 96_000 },
    },
  ],

  /** The other branch: something survived, so the strip stays up for its turn. */
  interruptQueued: [
    { type: 'sdkMessage', payload: { type: 'system', subtype: 'init' } },
    { type: 'interruptSettled', queuedSurvives: true },
    {
      type: 'sdkMessage',
      payload: { type: 'result', subtype: 'error_during_execution', duration_ms: 96_000 },
    },
  ],

  /**
   * The same subtype with nobody having pressed Stop: refused before it ran, so
   * the row must not say Interrupted. The SDK then throws the frame's own words,
   * which are what the banner shows. Keys from a real CLI 2.1.318 frame.
   */
  couldNotStart: [
    {
      type: 'sdkMessage',
      payload: {
        type: 'result',
        subtype: 'error_during_execution',
        duration_ms: 3,
        duration_api_ms: 0,
        is_error: true,
        num_turns: 0,
        total_cost_usd: 0,
        errors: ['Configuration error in ~/.claude.json'],
        startup_failure_reason: 'config_file_invalid',
      },
    },
    {
      type: 'sessionError',
      message: 'Claude Code returned an error result: Configuration error in ~/.claude.json',
    },
  ],

  /**
   * A Workflow run - its own anchor and node, fed by task_progress.workflow_progress
   * rather than by parent_tool_use_id, since nothing from inside a workflow
   * reaches the normal tool_use chain. Shapes trimmed from a real run captured
   * by scripts/probe-workflow-nesting.mjs.
   *
   * Post `Subagents` FIRST and the two kinds of subagent are live together -
   * two Agent-tool ones that never finish, plus this run's `review:perf`. The
   * live pin and the live strip must then print the SAME number, three lines
   * apart. They did not until 2026-09-01, and that is the gesture that shows
   * it: no extra STATES key, just the two posted in order.
   */
  workflow: [
    {
      type: 'sdkMessage',
      payload: {
        type: 'assistant',
        parent_tool_use_id: null,
        message: {
          content: [
            { type: 'tool_use', id: 'wf1', name: 'Workflow', input: { description: 'review every changed file across dimensions' } },
          ],
        },
      },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'system',
        subtype: 'task_started',
        tool_use_id: 'wf1',
        task_id: 'demo-wf-task',
        task_type: 'local_workflow',
        workflow_name: 'review',
      },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'system',
        subtype: 'task_progress',
        tool_use_id: 'wf1',
        summary: 'review every changed file across dimensions',
        workflow_progress: [
          { type: 'workflow_phase', index: 1, title: 'Review' },
          {
            type: 'workflow_agent',
            index: 1,
            label: 'review:bugs',
            phaseIndex: 1,
            agentId: 'demo-a1',
            model: 'claude-sonnet-5',
            state: 'done',
            attempt: 1,
            promptPreview: 'Find correctness bugs in the diff',
            // What an agent with a schema really sends back: the structured
            // result, JSON.stringify'd and cut at a fixed length. It belongs
            // in the row's tooltip, never in the row - see workflowAgentLine.
            resultPreview:
              '{"lens":"bugs","findings":[{"file":"src/sessionPanel.ts","line":412,"summary":"the panel re-posts a f…',
            tokens: 18_400,
            toolCalls: 6,
            durationMs: 14_200,
          },
          {
            type: 'workflow_agent',
            index: 2,
            label: 'review:perf',
            phaseIndex: 1,
            agentId: 'demo-a2',
            model: 'claude-sonnet-5',
            state: 'start',
            attempt: 1,
            promptPreview: 'Find efficiency issues in the diff',
            // Running, so no durationMs yet: the row counts up from this,
            // which is all the wire offers until the agent finishes.
            startedAt: Date.now() - 41_000,
            tokens: 9_300,
            toolCalls: 3,
          },
          {
            // The retry, which is the only thing a repeated label cannot say.
            type: 'workflow_agent',
            index: 3,
            label: 'review:security',
            phaseIndex: 1,
            agentId: 'demo-a3',
            model: 'claude-opus-5',
            state: 'error',
            attempt: 2,
            promptPreview: 'Find security issues in the diff',
            tokens: 4_100,
            toolCalls: 2,
            durationMs: 6_800,
          },
          {
            // Queued: reported with its slot and no agentId until a slot frees.
            // Not counted as working, and nothing to open yet.
            type: 'workflow_agent',
            index: 4,
            label: 'review:tests',
            phaseIndex: 1,
            model: 'claude-sonnet-5',
            state: 'start',
            queuedAt: Date.now() - 5_000,
            promptPreview: 'Check the tests cover the change',
          },
        ],
      },
    },
  ],

  /**
   * What opening `review:bugs` in the Workflow state shows: the agent's own
   * work, which the host reads off its transcript on disk. Post `Workflow`,
   * OPEN `review:bugs`, then post this - the preview has no host to answer the
   * row's read, and the panel lets go of work for a row nobody has open.
   */
  workflowAgentWork: [
    {
      type: 'workflowAgent',
      agentId: 'demo-a1',
      from: 0,
      chunk: {
        reset: false,
        next: 99_999,
        frames: [
          {
            type: 'assistant',
            parent_tool_use_id: null,
            message: {
              id: 'demo-wa1',
              role: 'assistant',
              content: [{ type: 'thinking', thinking: 'Start with the call sites of the changed function, then read the hunk around each one.' }],
            },
          },
          {
            type: 'assistant',
            parent_tool_use_id: null,
            message: {
              id: 'demo-wa1',
              role: 'assistant',
              content: [{ type: 'tool_use', id: 'demo-wt1', name: 'Grep', input: { pattern: 'postFrame\\(', path: 'src' } }],
            },
          },
          {
            type: 'user',
            parent_tool_use_id: null,
            message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'demo-wt1', is_error: false }] },
          },
          {
            type: 'assistant',
            parent_tool_use_id: null,
            message: {
              id: 'demo-wa2',
              role: 'assistant',
              content: [{ type: 'tool_use', id: 'demo-wt2', name: 'Read', input: { file_path: 'src/sessionPanel.ts', offset: 400, limit: 30 } }],
            },
          },
          {
            type: 'user',
            parent_tool_use_id: null,
            message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'demo-wt2', is_error: false }] },
          },
          {
            type: 'assistant',
            parent_tool_use_id: null,
            message: {
              id: 'demo-wa3',
              role: 'assistant',
              content: [{ type: 'text', text: 'One finding: the panel re-posts a frame it already sent when the tab is revealed.' }],
            },
          },
        ],
      },
    },
  ],

  /**
   * A web search and a fetch, with the sidecar the panel actually reads.
   *
   * `tool_use_result` beside the block, not inside it - the block's own
   * content is the flat string below, which is exactly why the sources have to
   * come from here. Copied from a real run by `scripts/probe-websearch.mjs`.
   */
  websearch: [
    {
      type: 'sdkMessage',
      payload: {
        type: 'assistant',
        parent_tool_use_id: null,
        message: {
          content: [
            { type: 'tool_use', id: 'w1', name: 'WebSearch', input: { query: 'presigned PUT multipart upload size limit' } },
          ],
        },
      },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'user',
        parent_tool_use_id: null,
        tool_use_result: {
          query: 'presigned PUT multipart upload size limit',
          results: [
            {
              tool_use_id: 'srvtoolu_demo',
              content: [
                { title: 'Uploading objects with presigned URLs - Amazon S3', url: 'https://docs.aws.amazon.com/AmazonS3/latest/userguide/PresignedUrlUploadObject.html' },
                { title: 'Multipart upload limits', url: 'https://docs.aws.amazon.com/AmazonS3/latest/userguide/qfacts.html' },
                { title: 'MinIO - presigned PUT object', url: 'https://min.io/docs/minio/linux/developers/javascript/API.html' },
                { title: 'Why is my presigned URL returning 403? - Stack Overflow', url: 'https://stackoverflow.com/questions/presigned-403' },
                { title: 'S3 pre-signed URLs, the complete guide', url: 'https://www.altostra.com/blog/presigned-urls' },
                { title: 'aws-sdk-js-v3 getSignedUrl', url: 'https://github.com/aws/aws-sdk-js-v3' },
                { title: 'Cloudflare R2 presigned URLs', url: 'https://developers.cloudflare.com/r2/api/s3/presigned-urls/' },
              ],
            },
            'A single presigned PUT is capped at 5 GB; past that the upload has to be multipart.',
          ],
          durationSeconds: 6.8,
          searchCount: 1,
        },
        message: {
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'w1',
              content: 'Web search results for query: "presigned PUT multipart upload size limit"\\n\\nLinks: [...]\\n\\nA single presigned PUT is capped at 5 GB...',
            },
          ],
        },
      },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'assistant',
        parent_tool_use_id: null,
        message: {
          content: [
            { type: 'tool_use', id: 'w2', name: 'WebFetch', input: { url: 'https://docs.aws.amazon.com/AmazonS3/latest/userguide/qfacts.html', prompt: 'what is the single-PUT size limit' } },
          ],
        },
      },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'user',
        parent_tool_use_id: null,
        tool_use_result: {
          bytes: 48219,
          code: 200,
          codeText: 'OK',
          result: 'The maximum size of a single PUT is 5 GB. Objects larger than that must use multipart upload.',
          durationMs: 2410,
          url: 'https://docs.aws.amazon.com/AmazonS3/latest/userguide/qfacts.html',
        },
        message: {
          content: [{ type: 'tool_result', tool_use_id: 'w2', content: 'The maximum size of a single PUT is 5 GB.' }],
        },
      },
    },
  ],

  /**
   * The CLI's own memory recall supervisor folding memory files into the
   * turn. One `select` message covering all three scopes - `content` present
   * for personal and organization, absent for team so the fold shows what a
   * still-unresolved row looks like (this preview has no real host to answer
   * the `readMemoryFile` it fires) - plus one `synthesize` message, whose
   * fold preview reads "Synthesized summary" rather than listing filenames.
   */
  /**
   * The panel's OWN memory load, which is a different event from the recall
   * above even though it draws through the same fold.
   *
   * The one above is the CLI's supervisor folding memories into a turn, and it
   * has never been seen to fire. This one is the host reading the auto-memory itself as the
   * session opens and saying what it put in the prompt, so it arrives once, at
   * the top, with every body already inline and nothing to lazy-load.
   */
  /**
   * The model saving a memory of its own, which arrives as an ordinary Write
   * to a path outside the workspace. The row should read as remembering
   * rather than as an unexplained file change somewhere far away.
   */
  memoryWrite: [
    { type: 'workspace', root: '/repo', memoryDir: '/home/user/.claude/projects/repo/memory' },
    {
      type: 'sdkMessage',
      payload: {
        type: 'assistant',
        parent_tool_use_id: null,
        message: {
          content: [
            {
              type: 'tool_use',
              id: 'mw1',
              name: 'Write',
              input: {
                file_path: '/home/user/.claude/projects/repo/memory/presigned-upload-decision.md',
                content: 'Attachments go direct to storage by presigned PUT. Ingest only issues and confirms.',
              },
            },
          ],
        },
      },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'user',
        parent_tool_use_id: null,
        message: { content: [{ type: 'tool_result', tool_use_id: 'mw1', content: 'ok' }] },
      },
    },
  ],
  memoryLoaded: [
    {
      type: 'memoryLoaded',
      memories: [
        // Shaped like a real file on disk - front matter, hard-wrapped Markdown
        // - because the body arrives whole. One-line prose here is why the
        // fold drew `**bold**` literally for weeks without the preview showing it.
        {
          path: 'C:/Users/user/.claude/projects/repo/memory/upload-limits.md',
          content: [
            '---',
            'name: upload-limits',
            'description: "A single PUT to storage stops at 5 GB."',
            'metadata:',
            '  type: project',
            '---',
            '',
            'Storage refuses a single PUT over 5 GB, and the client finds out only at',
            '**the end of the upload**, so the size is checked before a URL is issued.',
            '',
            '## How to apply',
            '',
            '- Check the size in the presign handler, not in the client alone.',
            '- Larger files go through a multipart upload.',
            '',
          ].join('\n'),
        },
        {
          path: 'C:/Users/user/.claude/projects/repo/memory/checksums-come-from-the-client.md',
          content:
            'The client sends a checksum with every upload and ingest only compares it. Hashing the file again on the server is what pinned the CPU.',
        },
        {
          path: 'C:/Users/user/.claude/projects/repo/memory/release-on-tuesdays.md',
          content:
            'The storage team deploys on Tuesdays. A change to the upload path waits for their go-ahead.',
        },
      ],
    },
  ],
  memoryRecall: [
    {
      type: 'sdkMessage',
      payload: {
        type: 'system',
        subtype: 'memory_recall',
        mode: 'select',
        memories: [
          {
            path: '/home/user/.claude/projects/repo/memory/project_ingest_perf.md',
            scope: 'personal',
            content:
              'Attachments buffer through ingest rather than going direct to storage - a single large upload pins a core for the length of the transfer. Fix in flight: a presigned PUT, with ingest only issuing and confirming it.',
          },
          {
            path: '/home/user/.claude/projects/repo/memory/team_deploy_window.md',
            scope: 'team',
          },
          {
            path: 'https://example.com/org/handbook/incident-response.md',
            scope: 'organization',
            content: 'Page the on-call channel before rolling back a production deploy, never after.',
          },
        ],
      },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'system',
        subtype: 'memory_recall',
        mode: 'synthesize',
        memories: [
          {
            path: '<synthesis:/home/user/.claude/projects/repo/memory>',
            scope: 'personal',
            content:
              'The owner prefers a presigned upload over buffering through ingest, tests fixes against a real 150 MB file rather than a synthetic one, and wants the CPU graph re-checked after any storage-path change.',
          },
        ],
      },
    },
  ],

  /**
   * The blocking card, one question at a time.
   *
   * Two questions on purpose, because the keyboard is the half that broke: the
   * digit keys pick, a single-choice pick moves on by itself, and ENTER on the
   * last one sends. That last key had no arm in the handler at all until
   * 2026-08-26, so a finished card sat there ignoring it. Press 1, then 1, then
   * Enter - the card should go.
   */
  questions: [
    {
      type: 'questionRequest',
      request: {
        requestId: 'demo-q1',
        questions: [
          {
            question: 'Where should the presigned upload fall back to when the PUT fails?',
            header: 'Fallback',
            multiSelect: false,
            options: [
              { label: 'Stream through ingest', description: 'What happens today. Costs a core for the length of the transfer, but always works.' },
              { label: 'Fail the attachment', description: 'Report it and move on. The run keeps its result; the file is lost.' },
              { label: 'Retry the PUT twice', description: 'Most failures here are transient. Adds up to a minute before giving up.' },
            ],
          },
          {
            question: 'Which of these should the quota be charged against?',
            header: 'Quota',
            multiSelect: true,
            options: [
              { label: 'On confirm', description: 'Charged once the object is known to exist.' },
              { label: 'On presign', description: 'Reserves the room before the transfer starts.' },
            ],
          },
        ],
      },
    },
  ],

  /**
   * An MCP server stopping mid-call to ask something - both shapes the CLI
   * really delivers (`scripts/probe-elicitation.mjs`). Posted already built,
   * the way the host sends them: `src/elicitation.ts` turns the server's
   * schema into these fields.
   *
   * The form carries one of every kind of field, so submitting it empty shows
   * the required marks turning into messages. The sign-in shows the two-step
   * buttons: Open first, then Done, which is what makes the server try again.
   */
  mcpQuestion: [
    {
      type: 'elicitationRequest',
      request: {
        requestId: 'demo-e1',
        server: 'tracker',
        displayName: 'Issue Tracker',
        title: 'New issue',
        message: 'Where should the issue for the flaky upload test be filed?',
        mode: 'form',
        fields: [
          { key: 'project', label: 'Project', kind: 'choice', required: true, options: [
            { value: 'web', label: 'Web app' },
            { value: 'ingest', label: 'Ingest service' },
            { value: 'cli', label: 'Command line' },
          ] },
          { key: 'title', label: 'Title', kind: 'text', required: true, default: 'Upload test fails on Windows' },
          { key: 'assignee', label: 'Assignee email', kind: 'text', required: false, format: 'email' },
          { key: 'estimate', label: 'Estimate', description: 'In hours', kind: 'integer', required: false, minimum: 1, maximum: 40 },
          { key: 'labels', label: 'Labels', kind: 'choices', required: false, options: [
            { value: 'flaky', label: 'flaky' },
            { value: 'windows', label: 'windows' },
            { value: 'ci', label: 'ci' },
          ] },
          { key: 'notify', label: 'Notify the team', kind: 'boolean', required: false, default: true },
        ],
      },
    },
    {
      type: 'elicitationRequest',
      request: {
        requestId: 'demo-e2',
        server: 'tracker',
        message: 'Sign in to Issue Tracker to let Claude read your projects.',
        mode: 'url',
        url: 'https://auth.example.com/oauth/authorize?client_id=claude&state=8f2c',
        host: 'auth.example.com',
      },
    },
  ],

  /**
   * The same exchange after a reload that ended it: a question nobody was left
   * to answer.
   *
   * The card above the composer IS the tool call, so a window reload takes the
   * process holding it and the turn stops there. A reopened session rebuilds
   * this from the dangling call - see `src/unansweredQuestions.ts` - and it is
   * the one question state the live path above can never produce.
   */
  questionsUnanswered: [
    {
      type: 'sdkMessage',
      payload: {
        type: 'companion_questions',
        parent_tool_use_id: null,
        skipped: false,
        unanswered: true,
        items: [
          {
            question: 'Where should the presigned upload fall back to when the PUT fails?',
            header: 'Fallback',
            answer: '',
          },
        ],
      },
    },
  ],

  /** Three fences: two that are drawn, and one no Mermaid can read, which stays code. */
  diagrams: [
    {
      type: 'sdkMessage',
      payload: {
        type: 'assistant',
        parent_tool_use_id: null,
        message: {
          content: [
            {
              type: 'text',
              text:
                'The part goes out without its length, so the server holds the whole file:\n\n' +
                '```mermaid\nflowchart LR\n  A[Client sends a part] --> B{Has a length?}\n  B -->|Yes| C[Streamed to storage]\n  B -->|No| D[Held in memory]\n  D --> E[(1.9 GB)]\n```\n\n' +
                'And the order of the calls:\n\n' +
                '```mermaid\nsequenceDiagram\n  participant C as Client\n  participant S as Server\n  participant B as Bucket\n  C->>S: POST /uploads\n  S-->>C: presigned URL\n  C->>B: PUT part, content-length set\n  B-->>C: 200\n```\n\n' +
                'This one has a typo in it, so its source is all there is to show:\n\n' +
                '```mermaid\nflowchart LR\n  A[Never closed --> B\n```',
            },
          ],
        },
      },
    },
  ],

  /** Files a turn changed, as the rows that open to their diffs. */
  edits: [
    {
      type: 'sdkMessage',
      payload: {
        type: 'assistant',
        parent_tool_use_id: null,
        message: {
          content: [
            {
              type: 'tool_use',
              id: 'e1',
              name: 'Edit',
              input: {
                file_path: 'api/ingest/attachments.mjs',
                old_string: '  const buffer = await readAll(stream);\n  await store.put(key, buffer);',
                new_string: '  const { url } = await presign(key);\n  await pipeTo(url, stream);',
              },
            },
            {
              type: 'tool_use',
              id: 'e2',
              name: 'Write',
              input: {
                file_path: 'src/constants.mjs',
                content: "export const LARGE_FILE_THRESHOLD = 8 * 1024 * 1024;\nexport const PRESIGN_TTL_SECONDS = 900;\n",
              },
            },
            // The third is REFUSED, and it is here to be looked at. A row is
            // drawn from the tool_use block, which arrives BEFORE the tool
            // runs, so a denied edit still gets one. It should show its red
            // dot and offer Open but NOT Discard: nothing was written, so
            // there is nothing to put back - and discarding it would write
            // this `old_string` into the file for the first time, under a
            // modal promising the opposite.
            {
              type: 'tool_use',
              id: 'e3',
              name: 'Edit',
              input: {
                file_path: '.vscode/settings.json',
                old_string: '  "claudeCodeCompanion.remoteAtStartup": true',
                new_string: '  "editor.fontSize": 13',
              },
            },
            // The fourth is a Write over a file that already existed. The call
            // carries the whole new content, so drawn from the call alone it
            // is "+9, written whole". Its result below says what really
            // changed, and the row should read +4 -1 at L5-8 with no note.
            {
              type: 'tool_use',
              id: 'e4',
              name: 'Write',
              input: {
                file_path: 'services/api/src/ingest/upload/limits.mjs',
                content:
                  'export const MAX_PARTS = 10_000;\nexport const PART_SIZE = 8 * 1024 * 1024;\n\nexport function partsFor(bytes) {\n  if (bytes <= 0) {\n    return 0;\n  }\n  return Math.min(MAX_PARTS, Math.ceil(bytes / PART_SIZE));\n}\n',
              },
            },
          ],
        },
      },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'user',
        parent_tool_use_id: null,
        message: {
          content: [
            { type: 'tool_result', tool_use_id: 'e1', content: 'ok' },
            { type: 'tool_result', tool_use_id: 'e2', content: 'ok' },
            {
              type: 'tool_result',
              tool_use_id: 'e3',
              is_error: true,
              content:
                '<tool_use_error>File has been modified since read, either by the user or by a linter. Read it again before attempting to write it.</tool_use_error>',
            },
          ],
        },
      },
    },
    // Its own message, as the CLI sends it: the sidecar beside the block is
    // one per message, and it is where an overwriting Write reports its diff.
    {
      type: 'sdkMessage',
      payload: {
        type: 'user',
        parent_tool_use_id: null,
        message: { content: [{ type: 'tool_result', tool_use_id: 'e4', content: 'ok' }] },
        tool_use_result: {
          type: 'update',
          filePath: 'services/api/src/ingest/upload/limits.mjs',
          content:
            'export const MAX_PARTS = 10_000;\nexport const PART_SIZE = 8 * 1024 * 1024;\n\nexport function partsFor(bytes) {\n  if (bytes <= 0) {\n    return 0;\n  }\n  return Math.min(MAX_PARTS, Math.ceil(bytes / PART_SIZE));\n}\n',
          structuredPatch: [
            {
              oldStart: 4,
              oldLines: 3,
              newStart: 4,
              newLines: 6,
              lines: [
                ' export function partsFor(bytes) {',
                '-  return Math.ceil(bytes / PART_SIZE);',
                '+  if (bytes <= 0) {',
                '+    return 0;',
                '+  }',
                '+  return Math.min(MAX_PARTS, Math.ceil(bytes / PART_SIZE));',
                ' }',
              ],
            },
          ],
          originalFile: null,
          userModified: false,
        },
      },
    },
  ],

  /**
   * A compaction WHILE it runs, which is the half the panel had no frame for
   * until 2026-08-30: the boundary below is the receipt and arrives when the
   * fold is over, so a full window folded under a strip reading Thinking.
   *
   * The shape is measured, not invented - scripts/probe-compaction-status.mjs
   * ran a real one. The line it draws is the one that goes away by itself when
   * the fold finishes, so press this and then Compacted to see the pair.
   */
  compacting: [
    {
      type: 'sdkMessage',
      payload: { type: 'system', subtype: 'status', status: 'compacting' },
    },
  ],

  /**
   * The same fold ending, with the boundary that carries the numbers - and
   * the summary the CLI replays right after it, as a `user` frame with
   * `isSynthetic: true` (measured 2026-09-21 on a real `/compact`). The line
   * folds it underneath, collapsed; drawn as typed text it was a wall in the
   * user's own bubble.
   */
  compacted: [
    {
      type: 'sdkMessage',
      payload: { type: 'system', subtype: 'status', status: null, compact_result: 'success' },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'system',
        subtype: 'compact_boundary',
        compact_metadata: {
          trigger: 'auto',
          pre_tokens: 967_000,
          post_tokens: 120_000,
          duration_ms: 38_000,
          // The uuid of the summary below, which is how the fold knows the
          // two belong together - see `fold/notices.ts`. Real boundaries
          // carry it; a state that left it out would be exercising the
          // fallback and nothing else.
          preserved_messages: { anchor_uuid: 'demo-summary', uuids: [] },
        },
      },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'user',
        parent_tool_use_id: null,
        uuid: 'demo-summary',
        isSynthetic: true,
        message: {
          role: 'user',
          content: [
            'This session is being continued from a previous conversation that ran out of context. The summary below covers the earlier portion of the conversation.',
            '',
            'Summary:',
            '1. **Primary Request and Intent:**',
            '   - Add a retry to the upload client so a dropped connection does not fail the whole batch.',
            '   - Keep the existing tests green; add one for the retry path.',
            '',
            '2. **Key Technical Concepts:**',
            '   - `uploadBatch()` in `src/upload.ts`, exponential backoff, the `AbortSignal` the caller passes in.',
            '',
            '3. **Files and Code Sections:**',
            '   - `src/upload.ts` - retry loop added around the `fetch`.',
            '   - `test/upload.test.ts` - one new case, a connection reset on the second chunk.',
            '',
            '4. **Pending Tasks:**',
            '   - Run the full suite and commit.',
          ].join('\n'),
        },
      },
    },
  ],

  /**
   * A compaction the panel asked for itself, because the session sat idle for
   * most of its prompt cache's hour (`src/idleCompaction.ts`). The boundary's
   * trigger reads `manual`; the mark is what keeps it from saying "by hand".
   * Hover it for the setting that turns it off.
   */
  compactedIdle: [
    {
      type: 'sdkMessage',
      payload: {
        type: 'system',
        subtype: 'compact_boundary',
        companion_idle: true,
        compact_metadata: { trigger: 'manual', pre_tokens: 233_000, post_tokens: 18_000, duration_ms: 41_000 },
      },
    },
  ],

  /** And the fold that did not happen, which leaves the window as full as it was. */
  compactFailed: [
    {
      type: 'sdkMessage',
      payload: { type: 'system', subtype: 'status', status: 'compacting' },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'system',
        subtype: 'status',
        status: null,
        compact_result: 'failed',
        compact_error: 'Not enough messages to compact.',
      },
    },
  ],

  /**
   * `/clear`, as the CLI announces it - shape measured by
   * scripts/probe-conversation-reset.mjs. Posted from here it names no send of
   * this panel's, so the whole seed goes, which is what the panel does for a
   * `/clear` typed on the phone. Typed in a real tab, the `/clear` bubble stays
   * above the line. The `num_turns: 0` result is the CLI's receipt for the
   * command and draws nothing; the turn after it is an ordinary one.
   */
  cleared: [
    {
      type: 'sdkMessage',
      payload: {
        type: 'conversation_reset',
        new_conversation_id: 'demo-new-conversation',
        trigger: 'clear',
        timestamp: new Date().toISOString(),
        uuid: 'demo-reset',
        session_id: 'demo-session',
      },
    },
    {
      type: 'sdkMessage',
      payload: { type: 'result', subtype: 'success', duration_ms: 4, num_turns: 0, result: '', total_cost_usd: 0 },
    },
    {
      type: 'sdkMessage',
      payload: { type: 'user', parent_tool_use_id: null, message: { content: 'Now add a test for the retry path.' } },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'assistant',
        parent_tool_use_id: null,
        message: { id: 'demo-after-clear', content: [{ type: 'text', text: 'Starting fresh. Which file holds the upload client?' }] },
      },
    },
    {
      type: 'sdkMessage',
      payload: { type: 'result', subtype: 'success', duration_ms: 3200, num_turns: 1, total_cost_usd: 0.04 },
    },
  ],

  /**
   * A turn the CLI started on a timer - frames as
   * scripts/probe-wakeup-source.mjs measured them. The fire is a
   * `command_lifecycle` `started` frame carrying `wakeup_source` and
   * `scheduled_for`, with no echo of the scheduled prompt, then an ordinary
   * reply. The line between the two turns is what this state is for.
   */
  wakeup: [
    {
      type: 'sdkMessage',
      payload: {
        type: 'assistant',
        parent_tool_use_id: null,
        message: {
          id: 'demo-wakeup-call',
          content: [
            {
              type: 'tool_use',
              id: 'toolu_demo_wakeup',
              name: 'ScheduleWakeup',
              input: { delaySeconds: 300, prompt: 'Check whether the deploy has finished.', reason: 'Waiting on the deploy' },
            },
          ],
        },
      },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'user',
        parent_tool_use_id: null,
        message: {
          content: [{ type: 'tool_result', tool_use_id: 'toolu_demo_wakeup', content: 'Next wakeup scheduled (in 300s).' }],
        },
      },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'assistant',
        parent_tool_use_id: null,
        message: { id: 'demo-wakeup-armed', content: [{ type: 'text', text: 'The deploy is rolling out. I will check on it again in five minutes.' }] },
      },
    },
    {
      type: 'sdkMessage',
      payload: { type: 'result', subtype: 'success', duration_ms: 3800, num_turns: 2, total_cost_usd: 0.02 },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'command_lifecycle',
        command_uuid: 'demo-wakeup-fire',
        state: 'started',
        wakeup_source: 'loop_wakeup',
        scheduled_for: Date.now(),
        uuid: 'demo-wakeup-started',
        session_id: 'demo-session',
      },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'assistant',
        parent_tool_use_id: null,
        message: { id: 'demo-wakeup-reply', content: [{ type: 'text', text: 'The deploy finished: all 14 health checks pass on the new version.' }] },
      },
    },
    {
      type: 'sdkMessage',
      payload: { type: 'result', subtype: 'success', duration_ms: 2600, num_turns: 1, total_cost_usd: 0.01 },
    },
  ],

  /**
   * A command and a subagent the turn is waiting on, each with Move to
   * background. Frames as scripts/probe-background-now.mjs measured them: a
   * `task_started` with `is_backgrounded: false` is what offers the button.
   */
  waitingOn: [
    { type: 'sdkMessage', payload: { type: 'system', subtype: 'init' } },
    {
      type: 'sdkMessage',
      payload: {
        type: 'assistant',
        parent_tool_use_id: null,
        message: {
          id: 'demo-waiting-call',
          content: [
            { type: 'text', text: 'Running the whole suite, and a look at the changed files beside it.' },
            {
              type: 'tool_use',
              id: 'toolu_demo_suite',
              name: 'Bash',
              input: { command: 'npm run test:e2e -- --project=chromium --reporter=line', description: 'Run the end-to-end tests' },
            },
            {
              type: 'tool_use',
              id: 'toolu_demo_reader',
              name: 'Agent',
              input: { subagent_type: 'Explore', description: 'Find callers of the old parser', prompt: 'List every caller of parseLegacy.' },
            },
          ],
        },
      },
    },
    ...[
      { task_id: 'bdemo0suite', tool_use_id: 'toolu_demo_suite', task_type: 'local_bash' },
      { task_id: 'ademo0reader', tool_use_id: 'toolu_demo_reader', task_type: 'local_agent' },
    ].map((task) => ({
      type: 'sdkMessage',
      payload: { type: 'system', subtype: 'task_started', is_backgrounded: false, ...task },
    })),
  ],

  /**
   * A command left running in the background - frames as
   * scripts/probe-background-shell.mjs measured them: `task_started` names the
   * call and lands before its "running in background" result. The row stays
   * running, gets its own Stop, and the pin above the composer lists it. The
   * `taskOutput` reading is what the host answers an open row with; posted
   * here so the row has something to show when it is opened.
   */
  background: [
    { type: 'sdkMessage', payload: { type: 'system', subtype: 'init' } },
    {
      type: 'sdkMessage',
      payload: {
        type: 'assistant',
        parent_tool_use_id: null,
        message: {
          id: 'demo-dev-call',
          content: [
            {
              type: 'tool_use',
              id: 'toolu_demo_dev',
              name: 'Bash',
              input: { command: 'npm run dev', description: 'Start the dev server', run_in_background: true },
            },
          ],
        },
      },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'system',
        subtype: 'task_started',
        task_id: 'bdemo0dev',
        tool_use_id: 'toolu_demo_dev',
        description: 'Start the dev server',
        is_backgrounded: true,
        task_type: 'local_bash',
      },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'user',
        parent_tool_use_id: null,
        message: {
          content: [
            { type: 'tool_result', tool_use_id: 'toolu_demo_dev', content: 'Command running in background with ID: bdemo0dev.' },
          ],
        },
      },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'assistant',
        parent_tool_use_id: null,
        message: { id: 'demo-dev-reply', content: [{ type: 'text', text: 'The dev server is starting in the background.' }] },
      },
    },
    {
      type: 'sdkMessage',
      payload: { type: 'result', subtype: 'success', duration_ms: 4100, num_turns: 2, total_cost_usd: 0.03 },
    },
    {
      type: 'taskOutput',
      taskId: 'bdemo0dev',
      reading: {
        output: [
          '> upload-client@1.4.0 dev',
          '> vite',
          '',
          '  VITE v5.4.2  ready in 412 ms',
          '',
          '  Local:   http://localhost:5173/',
          '  Network: use --host to expose',
          '',
          '10:42:07 page reload src/upload.ts',
          '10:42:31 hmr update /src/components/Progress.tsx',
          '',
        ].join('\n'),
        truncated: false,
        totalBytes: 262,
      },
    },
  ],

  /** A pause that is a pause, and the line where the memory ends. */
  waiting: [
    {
      type: 'sdkMessage',
      payload: { type: 'system', subtype: 'api_retry', attempt: 2, max_retries: 5, error_status: 529, retry_delay_ms: 4000 },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'rate_limit_event',
        // `utilization` is a fraction here, unlike the /usage windows below,
        // and `resetsAt` is in seconds. Both stamps are relative so the line
        // keeps saying something true: this one resets today, so it shows a
        // clock and no day.
        rate_limit_info: {
          status: 'allowed_warning',
          rateLimitType: 'five_hour',
          utilization: 0.86,
          resetsAt: Math.round((Date.now() + 3 * 3_600_000) / 1000),
        },
      },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'rate_limit_event',
        // The weekly one, which is the case a bare clock time used to garble:
        // days away, so the line names the day.
        rate_limit_info: {
          status: 'allowed_warning',
          rateLimitType: 'seven_day',
          utilization: 0.75,
          resetsAt: Math.round((Date.now() + 3 * 86_400_000) / 1000),
        },
      },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'rate_limit_event',
        // The limit actually REACHED, which the demo had no case for until
        // 2026-08-28 - and that is how it went unnoticed that this line and the
        // two above it were painted the same, in a token almost no theme sets.
        // Posted last so all three sit together: two quiet, one red.
        rate_limit_info: {
          status: 'rejected',
          rateLimitType: 'five_hour',
          utilization: 1,
          resetsAt: Math.round((Date.now() + 2 * 3_600_000) / 1000),
        },
      },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'system',
        subtype: 'compact_boundary',
        compact_metadata: { trigger: 'auto', pre_tokens: 148_000, post_tokens: 32_000, duration_ms: 4200 },
      },
    },
  ],

  /**
   * The `/mcp` card, one server in each state it can be in. The shapes are
   * what `scripts/probe-mcp-status.mjs` printed against a real configuration;
   * the names are neutral. `terminals` is one of the panel's own servers, so
   * it offers no buttons.
   */
  mcp: [
    { type: 'sdkMessage', payload: { type: 'companion_mcp', parent_tool_use_id: null } },
    {
      type: 'mcpServers',
      reading: {
        servers: [
          {
            name: 'playwright',
            status: 'connected',
            source: 'user',
            version: '1.66.0',
            tools: [{ name: 'browser_navigate' }, { name: 'browser_click' }, { name: 'browser_type' }, { name: 'browser_snapshot' }, { name: 'browser_take_screenshot' }, { name: 'browser_close' }],
          },
          { name: 'github', status: 'connected', source: 'project', tools: [{ name: 'search_issues' }, { name: 'get_pull_request' }, { name: 'create_comment' }] },
          { name: 'issue-tracker', status: 'failed', source: 'project', error: 'Connection closed', tools: [] },
          { name: 'analytics', status: 'pending', source: 'project', tools: [] },
          { name: 'claude.ai Calendar', status: 'needs-auth', source: 'claudeai', tools: [] },
          { name: 'staging-db', status: 'disabled', source: 'local', tools: [] },
          { name: 'terminals', status: 'connected', source: 'sdk', tools: [{ name: 'list_terminals' }, { name: 'read_terminal' }, { name: 'run_in_terminal' }] },
        ],
      },
    },
  ],

  /**
   * A warning the CLI sends about the session's set-up, in the words it uses
   * for settings that failed to load. The second frame carries the same tag,
   * so it REPLACES the first rather than stacking under it; the `notice`
   * below it draws nothing.
   */
  cliWarning: [
    {
      type: 'sdkMessage',
      payload: {
        type: 'system',
        subtype: 'informational',
        level: 'warning',
        tag: 'settings_not_in_effect',
        content: 'An earlier copy of this warning, which the next one replaces.',
      },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'system',
        subtype: 'informational',
        level: 'warning',
        tag: 'settings_not_in_effect',
        content:
          'Some settings did not load or were skipped, so they are not in effect, though environment variables they already set can stay. These may include hooks, permission rules and sandbox settings. Check the settings this app passes and the settings files Claude Code loads, then start Claude Code again.',
      },
    },
    {
      type: 'sdkMessage',
      payload: { type: 'system', subtype: 'informational', level: 'notice', content: 'Compacting conversation...' },
    },
  ],

  /**
   * Code Claude ran in Code Mode that failed, between two calls of the same
   * work: the CLI's `system/informational` warning, drawn as a line inside
   * the work window and counted as failed on its folded line.
   */
  codeRunFailed: [
    ...['a', 'b'].flatMap((key, index) => [
      {
        type: 'sdkMessage',
        payload: {
          type: 'assistant',
          parent_tool_use_id: null,
          message: {
            id: `demo-run-${key}`,
            content: [
              {
                type: 'tool_use',
                id: `toolu_demo_run_${key}`,
                name: 'REPL',
                input: { code: 'await $`npm test`', description: index === 0 ? 'Run the unit suite' : 'Read the failing report' },
              },
            ],
          },
        },
      },
      {
        type: 'sdkMessage',
        payload: {
          type: 'user',
          parent_tool_use_id: null,
          message: { content: [{ type: 'tool_result', tool_use_id: `toolu_demo_run_${key}`, content: index === 0 ? '18 passed, 2 failed' : '(dispatched #2)' }] },
        },
      },
    ]),
    {
      type: 'sdkMessage',
      payload: {
        type: 'system',
        subtype: 'informational',
        level: 'warning',
        content: 'Code that Claude ran failed with this error: TypeError: report.failures is not iterable',
      },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'assistant',
        parent_tool_use_id: null,
        message: {
          id: 'demo-run-c',
          content: [{ type: 'tool_use', id: 'toolu_demo_run_c', name: 'REPL', input: { code: 'await file("report.json").json()', description: 'Read the report as JSON' } }],
        },
      },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'user',
        parent_tool_use_id: null,
        message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_demo_run_c', content: '2 failures in attachmentStore' }] },
      },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'assistant',
        parent_tool_use_id: null,
        message: { id: 'demo-run-reply', content: [{ type: 'text', text: 'Both failures are in `attachmentStore`: the signed upload answers 403.' }] },
      },
    },
    { type: 'sdkMessage', payload: { type: 'result', subtype: 'success', duration_ms: 9200, num_turns: 4, total_cost_usd: 0.05 } },
  ],

  /**
   * Code Mode switched on with a model that does not have it: the CLI says so
   * before the first frame and carries on with the ordinary tools. The line is
   * the CLI's own, as measured by `scripts/probe-code-mode.ts`.
   */
  codeModeRefused: [
    settingsFrame({ codeMode: true }),
    {
      type: 'sdkMessage',
      payload: {
        type: 'system',
        subtype: 'notification',
        key: 'code-mode-opt-in',
        text: "Code Mode (experimental) isn't available: for now it only works with Opus 5.5, Sonnet 5.5 and later models. Starting with the ordinary tools.",
        priority: 'high',
        color: 'warning',
      },
    },
  ],

  /**
   * An agent team: two named teammates, each box titled with its name, the
   * messages they send each other inside their own boxes, a send the CLI
   * could not deliver, and the lead ending the team with the structured
   * protocol. Shaped on `scripts/probe-agent-teams.ts` (pair scenario).
   */
  agentTeam: [
    settingsFrame({ agentTeams: true }),
    {
      type: 'sdkMessage',
      payload: {
        type: 'assistant',
        parent_tool_use_id: null,
        message: {
          content: [
            { type: 'tool_use', id: 'tm1', name: 'Agent', input: { name: 'writer', subagent_type: 'general-purpose', description: 'implement slugify from the spec', run_in_background: true } },
            { type: 'tool_use', id: 'tm2', name: 'Agent', input: { name: 'reviewer', subagent_type: 'general-purpose', description: 'review and test slugify', run_in_background: true } },
          ],
        },
      },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'assistant',
        parent_tool_use_id: 'tm1',
        message: { content: [{ type: 'tool_use', id: 'tm1s', name: 'SendMessage', input: { to: 'reviewer', message: 'slug.js is ready for review. I tested accents, hyphen runs and the 40-character cut.' } }] },
      },
    },
    {
      type: 'sdkMessage',
      payload: { type: 'user', parent_tool_use_id: 'tm1', message: { content: [{ type: 'tool_result', tool_use_id: 'tm1s', content: '{"success":true,"message":"Message queued for delivery to reviewer at its next tool round."}' }] } },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'assistant',
        parent_tool_use_id: 'tm2',
        message: { content: [{ type: 'tool_use', id: 'tm2s', name: 'SendMessage', input: { to: 'writer', message: 'Round 1: letters that do not decompose are dropped, so Straße comes out as stra-e.' } }] },
      },
    },
    {
      type: 'sdkMessage',
      payload: { type: 'user', parent_tool_use_id: 'tm2', message: { content: [{ type: 'tool_result', tool_use_id: 'tm2s', content: '{"success":true,"message":"Resuming agent writer"}' }] } },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'assistant',
        parent_tool_use_id: 'tm2',
        message: { content: [{ type: 'tool_use', id: 'tm2x', name: 'SendMessage', input: { to: 'team-lead', message: 'Approved after two rounds.' } }] },
      },
    },
    {
      type: 'sdkMessage',
      payload: { type: 'user', parent_tool_use_id: 'tm2', message: { content: [{ type: 'tool_result', tool_use_id: 'tm2x', content: '{"success":false,"message":"No agent named \x27team-lead\x27 is reachable."}' }] } },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'assistant',
        parent_tool_use_id: null,
        message: { content: [{ type: 'tool_use', id: 'tm3', name: 'SendMessage', input: { to: 'writer', message: { type: 'shutdown_request' } } }] },
      },
    },
    {
      type: 'sdkMessage',
      payload: { type: 'user', parent_tool_use_id: null, message: { content: [{ type: 'tool_result', tool_use_id: 'tm3', content: '{"success":true,"message":"Shutdown request sent to writer."}' }] } },
    },
  ],

  /**
   * The harder end of the strip above the composer: a linked worktree, and a
   * branch name long enough to test what the row does when it runs out of
   * width.
   *
   * Worth a button of its own because the seed already shows the ordinary
   * case, and a short branch on a main checkout cannot run out of anything.
   */
  worktree: [
    // The ROOT moves with the flag. A worktree has a folder and a branch of
    // its own - that is what it is - so a state that keeps `/repo` on `master`
    // and only lights the pill is drawing something that cannot exist, and the
    // README screenshot taken from it said so.
    { type: 'workspace', root: '/repo-worktrees/attachment-streaming' },
    { type: 'checkout', checkout: { branch: 'wt/attachment-streaming', worktree: true } },
  ],

  /**
   * The worktree pill as the OFFER it is before a session has started, which
   * is the one state the seed cannot show: the seed has a transcript, and the
   * offer only stands while nothing has been said.
   *
   * So this is a two-press state, and there is no way around that - press
   * 'History' for an empty session first, then this. Pressing it alone looks
   * like nothing happened, which is why the pairing is written down here
   * rather than left to be discovered.
   *
   * It puts the ROOT back as well, so the two worktree states undo each other
   * whichever order they are pressed in - a preview that only goes one way is
   * a preview you have to reload to use twice.
   */
  worktreeOffer: [
    { type: 'workspace', root: '/repo' },
    { type: 'checkout', checkout: { branch: 'master' } },
  ],

  /**
   * A session rooted at a folder that HOLDS repositories, writing in one of
   * them.
   *
   * The row names the nested repository rather than the folder, because the
   * branch beside it is that repository's and the pair have to agree. The
   * root stays where it is: the session's transcript, its permissions and its
   * `@` paths are all still written against the folder, and only the tooltip
   * has room to say both.
   */
  nestedRepo: [
    { type: 'workspace', root: '/workspace' },
    {
      type: 'checkout',
      checkout: { branch: 'feature/attachment-streaming', repo: '/workspace/reporting-api' },
    },
  ],

  /**
   * A session that made a worktree of its own repository BESIDE it and is
   * writing there. The session's root never moves - the CLI puts the shell
   * back after every `cd` out of it - so the row follows the files written
   * instead: the worktree's name, its branch, and the worktree pill.
   */
  worktreeBeside: [
    { type: 'workspace', root: '/repo' },
    {
      type: 'checkout',
      checkout: { branch: 'feat/shared-packages', worktree: true, repo: '/repo-wt/shared-packages' },
    },
  ],

  /**
   * What the session has cost, how full the window is, the plan's rate-limit
   * windows, and a turn's own live token estimate stacked on top of the
   * result above - `stream_event` (main loop) and `task_progress` (a
   * subagent) posted AFTER the result, exactly the order a real in-flight
   * turn would arrive in, so the token stat reads as "the frozen total plus
   * however far this turn has gotten so far" the moment the button is
   * clicked.
   */
  usage: [
    {
      type: 'sdkMessage',
      payload: {
        type: 'result',
        subtype: 'success',
        duration_ms: 41_800,
        total_cost_usd: 0.8412,
        modelUsage: {
          'claude-opus-5': {
            inputTokens: 1420,
            outputTokens: 18_640,
            cacheReadInputTokens: 3_812_000,
            cacheCreationInputTokens: 264_500,
          },
        },
      },
    },
    {
      type: 'contextUsage',
      usage: {
        used: 812_000,
        max: 1_000_000,
        percentage: 81,
        source: 'model-default',
        // The CLI's own row names, as `scripts/probe-context-fresh.mjs`
        // measured them on 2026-08-28 - not the readable ones this used to
        // invent. The tooltip prints every row since that date, so the small
        // ones at the bottom are the point of having them here.
        categories: [
          { name: 'Messages', tokens: 604_000 },
          { name: 'System prompt', tokens: 112_000 },
          { name: 'System tools', tokens: 64_000 },
          { name: 'Memory files', tokens: 28_000 },
          { name: 'Skills', tokens: 3_265 },
          { name: 'Custom agents', tokens: 235 },
        ],
        // How much of that system prompt is the auto-memory this panel
        // appends. The CLI cannot break the row down, so the panel says so.
        memoryTokens: 9_000,
      },
    },
    // The switch, ON. Since 2026-08-28 the pill obeys it absolutely - it no
    // longer draws itself past 80% - so without this frame the whole state
    // would show a bar with no plan meters on it and quietly stop testing them.
    settingsFrame({ showPlanLimits: true }),
    {
      type: 'planLimits',
      limits: {
        available: true,
        fiveHour: { utilization: 84, resetsAt: new Date(Date.now() + 3 * 3_600_000).toISOString() },
        sevenDay: { utilization: 46, resetsAt: new Date(Date.now() + 4 * 86_400_000).toISOString() },
      },
    },
    // The cache_read figure is deliberately enormous next to the in/out one:
    // it is a RE-read of the whole prefix and must not reach the bar. The
    // first version of this summed it and reported 5.1M for one turn, so if
    // that ever comes back this scenario shows ~800k instead of ~1.8k.
    {
      type: 'sdkMessage',
      payload: {
        type: 'stream_event',
        event: { type: 'message_start', message: { usage: { input_tokens: 1200, output_tokens: 0, cache_creation_input_tokens: 400, cache_read_input_tokens: 800_000 } } },
      },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'stream_event',
        event: { type: 'message_delta', usage: { input_tokens: 1200, output_tokens: 640, cache_creation_input_tokens: 400, cache_read_input_tokens: 800_000 } },
      },
    },
    {
      type: 'sdkMessage',
      payload: {
        type: 'system',
        subtype: 'task_progress',
        task_id: 'demo-live-1',
        usage: { total_tokens: 3_200, tool_uses: 2, duration_ms: 9_000 },
      },
    },
    // The live tick, which is what the host now sends every two seconds for
    // as long as a turn is running: the CLI's own answer to what the session
    // has spent, rather than the panel waiting for the next `result`. Posted
    // last on purpose - it lands ON TOP of the stream frames above, so what
    // this scenario shows is the arrangement that matters, the figure rising
    // to the read number rather than dipping through it. The cost is above
    // the result's $0.8412 and the tokens above its 20,060 in and out,
    // because a reading taken later in the same turn can only be larger.
    {
      type: 'sessionUsage',
      usage: {
        costUsd: 0.9107,
        modelUsage: {
          'claude-opus-5': {
            inputTokens: 1620,
            outputTokens: 19_280,
            cacheReadInputTokens: 4_612_000,
            cacheCreationInputTokens: 264_900,
          },
        },
      },
    },
  ],

  /**
   * The context pill in its two loud states, with the plan-limits pill beside
   * it staying quiet.
   *
   * Four things to look at, and only an eye can settle them: that amber is
   * legible on this theme, that red is, that the limits pill next to them is
   * NOT coloured, and that the two glyphs tell the two percentages apart - a
   * vessel for the space this conversation has left, a clock for the time
   * until the plan's windows refill. The seed conversation already shows the
   * amber band at 81%; this is the red one, and the pair posted together is
   * what makes the difference between them visible.
   */
  contextFull: [
    {
      type: 'contextUsage',
      usage: {
        used: 924_000,
        max: 1_000_000,
        percentage: 92,
        source: 'model-default',
        categories: [
          { name: 'Messages', tokens: 731_000 },
          { name: 'System prompt', tokens: 112_000 },
          { name: 'System tools', tokens: 64_000 },
          { name: 'Memory files', tokens: 13_000 },
          { name: 'Skills', tokens: 3_265 },
          { name: 'Custom agents', tokens: 235 },
          // Carried on purpose and never drawn: it is the remainder, not a
          // thing filling the window, and listing it among the things that do
          // reads as another of them. The host filters it and so does the
          // tooltip - this frame is what keeps the second filter honest.
          { name: 'Free space', tokens: 76_000 },
        ],
        memoryTokens: 9_000,
      },
    },
    settingsFrame({ showPlanLimits: true }),
    {
      type: 'planLimits',
      limits: {
        available: true,
        // High on purpose. It used to turn amber here, and the point of this
        // state is that it no longer does: a rate-limit window filling up and
        // emptying again on its own schedule is not a fault.
        fiveHour: { utilization: 91, resetsAt: null },
        sevenDay: { utilization: 62, resetsAt: null },
      },
    },
  ],

  /**
   * Plan mode on, with nothing typed and nothing running.
   *
   * There is no pill any more: plan mode is a rung of the PERMISSION picker,
   * so what to look at is that control itself - it should read "Plan mode" in
   * the panel's accent, caret included, instead of "Allow everything" in
   * the muted ink the other triggers wear. Open it and the row carries the
   * same colour, keeping it when pointed at rather than going white under the
   * menu's blue.
   *
   * `permissionMode` is deliberately left at `bypassPermissions` underneath:
   * that is the value plan mode is overriding and the one the session returns
   * to when a plan is agreed, and the old arrangement showed THAT in the
   * picker while plan mode was on.
   */
  planMode: [settingsFrame({ permissionMode: 'bypassPermissions', planFirst: true })],

  /**
   * The Settings trigger with Ultracode chosen: the model name and its effort
   * meter, four bars lit, and the whole button purple, the way the menu marks
   * Ultracode. Every other level stays in the muted ink.
   */
  ultracode: [settingsFrame({ effort: 'ultracode' })],

  /**
   * A model with no effort levels: the trigger names it with no meter, since
   * a meter for a setting the model does not have would be a lie.
   */
  noEffortModel: [settingsFrame({ model: 'haiku' })],

  /**
   * Fast mode on, on Opus, paid from usage credits with a monthly cap. Open
   * Settings: the Fast mode row under Switches says what was spent of the
   * cap ("$12.40 of $50"), and pointing at it spells it out in the footer.
   */
  fastMode: [
    settingsFrame({ model: 'opus', fastMode: true }),
    {
      type: 'planLimits',
      limits: {
        available: true,
        fiveHour: { utilization: 22, resetsAt: null },
        sevenDay: { utilization: 41, resetsAt: null },
        extraUsage: { enabled: true, monthlyLimit: 5000, used: 1240, currency: 'USD', balance: null },
      },
    },
    { type: 'fastModeState', report: { state: 'on' } },
  ],

  /**
   * Fast mode off on an account whose usage credits are switched off - the
   * reply measured on 2026-12-17. The row says so and can still be turned on.
   */
  fastModeNoCredits: [
    settingsFrame({ model: 'opus', fastMode: false }),
    {
      type: 'planLimits',
      limits: {
        available: true,
        fiveHour: { utilization: 22, resetsAt: null },
        sevenDay: { utilization: 41, resetsAt: null },
        extraUsage: { enabled: false, monthlyLimit: null, used: null, currency: null, balance: null },
      },
    },
  ],

  /**
   * Fast mode on, with the credit balance in the usage reply: the row says
   * what is left, the smaller of the balance and the room under the cap.
   * No reply has carried a balance yet (2026-12-17), so this is the shape the
   * panel is ready for rather than one anyone has seen.
   */
  fastModeBalance: [
    settingsFrame({ model: 'opus', fastMode: true }),
    {
      type: 'planLimits',
      limits: {
        available: true,
        fiveHour: { utilization: 22, resetsAt: null },
        sevenDay: { utilization: 41, resetsAt: null },
        extraUsage: { enabled: true, monthlyLimit: 10000, used: 0, currency: 'USD', balance: { minor: 4210, exponent: 2 } },
      },
    },
    { type: 'fastModeState', report: { state: 'on' } },
  ],

  /** Sonnet picked: the Fast mode row is dimmed and cannot be turned on. */
  fastModeSonnet: [settingsFrame({ model: 'sonnet', fastMode: false })],

  /**
   * The machine offered to the phone, which is the Device button beside
   * Remote. A window-wide thing rather than a session one, so nothing else on
   * screen changes with it - the button and its hover are the whole feature.
   */
  device: [
    {
      type: 'device',
      status: {
        state: 'connected',
        environmentId: 'env_01ExampleForTheDemo',
        url: 'https://claude.ai/code?environment=env_01ExampleForTheDemo',
        capacity: { used: 0, max: 32 },
        folder: 'ingest-service',
        branch: 'main',
        sessions: 'New sessions will be created in the current directory',
      },
    },
  ],

  /** The same button after the command came back with a reason. */
  deviceError: [
    {
      type: 'device',
      status: {
        state: 'error',
        message:
          'Disconnected unexpectedly (exit 1). Last line: Error: Workspace not trusted.',
      },
    },
  ],

  /** The session mirrored on claude.ai. */
  remote: [
    { type: 'remote', status: { state: 'connected', sessionId: 'cse_01ExampleDemo', title: 'Ingest CPU spike on upload' } },
    { type: 'remoteUserMessage', text: 'does the 5 GB cap apply to the presigned PUT too?' },
  ],

  /**
   * The same, with a screenshot attached from the phone.
   *
   * Its own state rather than an extra frame on `remote` above, because the
   * thing worth looking at is the pair: a message from claude.ai with pictures
   * and one without, drawn the same way a local send is. The images used to be
   * dropped on the way in, so this is the case that had no way of being seen.
   * Two copies of the same picture on purpose - they are two chips, and keying
   * them by their url made them one.
   */
  remoteImages: [
    { type: 'remote', status: { state: 'connected', sessionId: 'cse_01ExampleDemo', title: 'Ingest CPU spike on upload' } },
    {
      type: 'remoteUserMessage',
      text: 'this is what the upload does at 5 GB - both attempts look identical',
      images: [
        { mediaType: 'image/png', data: DEMO_PNG },
        { mediaType: 'image/png', data: DEMO_PNG },
      ],
    },
  ],

  /**
   * The microphone, which a preview has no way of opening for itself - there
   * is no host here to record anything, so the frames a real one would post
   * are posted by hand.
   *
   * Split into buttons because the thing worth looking at is the SEQUENCE
   * rather than any one frame. `epoch` is which run of words a frame belongs
   * to; a run is one stream on the host, and the composer moves to the next
   * run ONLY when the host says a run has ended - 'Run done' stands in for
   * that here, since the preview has no host. So:
   *
   * - 'Dictating' then 'More words' fill the composer, exactly as speaking does.
   * - 'Run done' with nothing waiting is a pause: the words stay, and 'Next
   *   run' then follows them.
   * - Send first, and it waits; 'Run done' sends the whole sentence, and
   *   'Next run' lands in the emptied composer.
   * - Delete a word by hand first, then 'Run done': the edit is what the run
   *   leaves behind, and 'Next run' follows the edit.
   */
  dictating: [
    settingsFrame({ microphone: true }),
    { type: 'dictation', state: 'listening', language: 'en' },
    { type: 'dictationText', text: 'move the upload to a presigned put', final: false, epoch: 0 },
  ],
  dictatingMore: [
    {
      type: 'dictationText',
      text: 'move the upload to a presigned put and measure the cpu again',
      final: true,
      epoch: 0,
    },
  ],
  dictatingNext: [
    { type: 'dictationText', text: 'now write the regression test', final: false, epoch: 1 },
  ],
  /**
   * The microphone off and the last words not here yet.
   *
   * Worth pressing rather than reading about: the button stops blinking and
   * goes inert, and a Send pressed HERE does not send - it waits, and goes out
   * the moment 'Last words' lands. The only way to see the held Send is to
   * press it between these two.
   */
  dictatingSettling: [{ type: 'dictation', state: 'settling', language: 'en' }],
  /**
   * What the endpoint owed, arriving 173ms late, then the word that the run is
   * complete - which is what a held Send goes out on - and then the end.
   */
  dictatingSettled: [...LAST_WORDS, { type: 'dictation', state: 'idle', language: 'en' }],
  /**
   * The other held Send, and the one the owner actually meets: Send pressed
   * with the microphone still ON. Press 'Dictating', then Send - it waits,
   * because the real host would now be finishing the stream - then this: the
   * last word lands, the run is complete, the message goes out whole, and the
   * microphone stays lit. The preview has no host to finish anything, which is
   * why this button stands in for it - and it has four seconds to be pressed,
   * after which the composer sends what it has, as it would against a host
   * that had lost step.
   *
   * Pressed with NO Send waiting, it is a pause instead: the host finished the
   * run by itself, the words stay in the draft, and 'Next run' then follows
   * them rather than replacing them.
   */
  dictatingRunDone: LAST_WORDS,
  dictatingStop: [{ type: 'dictation', state: 'idle', language: 'en' }],
  /**
   * Right-click the microphone: the device, the language, Hold to talk and its
   * key. The preview has no host to keep a choice, so a row clicked here
   * changes nothing - except Key, which waits for one and then asks the host.
   */
  dictationMenu: [
    settingsFrame({ microphone: true }),
    { type: 'dictation', state: 'idle', language: 'en' },
    {
      type: 'dictationOptions',
      options: { device: 'Desk Microphone', language: 'en', hold: true, holdKey: '' },
      languages: [
        { code: 'auto', name: 'Same as VS Code' },
        { code: 'en', name: 'English', own: 'English' },
        { code: 'fr', name: 'French', own: 'Français' },
        { code: 'de', name: 'German', own: 'Deutsch' },
        { code: 'ja', name: 'Japanese', own: '日本語' },
        { code: 'es', name: 'Spanish', own: 'Español' },
      ],
    },
    { type: 'microphones', names: ['Headset Microphone', 'Desk Microphone'] },
  ],
  /**
   * The two different ways there is no button, kept apart on purpose.
   *
   * `dictationOff` is the switch in Settings, which is what every panel opens
   * with - so a composer with no microphone is the ordinary case and has to
   * look right rather than merely survive. `dictationUnavailable` is a machine
   * with no recorder on it, which the switch cannot overrule.
   */
  dictationOff: [settingsFrame({ microphone: false })],
  dictationUnavailable: [{ type: 'dictation', state: 'unavailable', language: 'en' }],
  /**
   * Somebody without Claude Code: what the host says when it looks, then the
   * send that found nothing to run. Spelled out for macOS, which has the most
   * ways; `test/demoScript.test.ts` holds both to `src/installWays.ts`.
   */
  claudeMissing: [
    {
      type: 'claudeMissing',
      ways: [
        { label: 'Terminal', command: 'curl -fsSL https://claude.ai/install.sh | bash' },
        { label: 'Homebrew', command: 'brew install --cask claude-code' },
        { label: 'npm', command: 'npm install -g @anthropic-ai/claude-code' },
      ],
    },
    {
      type: 'sessionError',
      message:
        'Chatty runs on Claude Code, and it is not installed yet.\n\n' +
        'Terminal: curl -fsSL https://claude.ai/install.sh | bash\n' +
        'Homebrew: brew install --cask claude-code\n' +
        'npm: npm install -g @anthropic-ai/claude-code\n' +
        "Or install Anthropic's Claude Code extension: it downloads with its own copy, and Chatty uses that one.\n\n" +
        'Already have a copy somewhere? Point claudeCodeCompanion.claudePath at it in Settings.',
    },
  ],
  /**
   * A session that stopped because nobody is signed in.
   *
   * Two posts, because that is what the host really sends: the failure plain
   * the moment it happens, then the same text again carrying `signIn` once
   * `claude auth status --json` has answered. Posting only the second would
   * show a state the panel never actually reaches, and would hide the one
   * thing worth looking at here - whether the button appearing a beat later
   * shifts the composer under the cursor.
   */
  signedOut: [
    { type: 'sessionError', message: 'You are not signed in to Claude.' },
    { type: 'sessionError', message: 'You are not signed in to Claude.', signIn: true },
  ],
  /**
   * The common case, and not a failed session at all: an expired login is
   * answered as an ordinary message the CLI tags `authentication_failed`, and
   * the turn ends normally. The host sees the tag and raises the button in one
   * post, with no status probe in between - so unlike `signedOut` there is no
   * second beat.
   */
  authExpired: [
    {
      type: 'sdkMessage',
      payload: {
        type: 'assistant',
        parent_tool_use_id: null,
        error: 'authentication_failed',
        message: {
          content: [
            {
              type: 'text',
              text: 'Failed to authenticate: OAuth session expired and could not be refreshed',
            },
          ],
        },
      },
    },
    {
      type: 'sessionError',
      message: 'You are not signed in to Claude. Sign in to carry on.',
      signIn: true,
    },
  ],
  /** Known from the start, before anything failed: the opening screen's own. */
  needsSignIn: [{ type: 'needsSignIn' }],
  /** The button mid-flight: pressed, a sign-in terminal open, nothing back yet. */
  signingIn: [
    {
      type: 'sessionError',
      message: 'You are not signed in to Claude.',
      signIn: true,
    },
  ],
  /**
   * The failure path: the sign-in terminal was closed before the CLI said it
   * was signed in. The button stays, so trying again is one click.
   */
  signInFailed: [
    {
      type: 'signInFailed',
      message:
        'The sign-in terminal was closed before Claude Code was signed in. Press Sign in to try again.',
    },
  ],
  /** The warning before any of that, with the sign-in still working. */
  signInEnding: [
    {
      type: 'signInEnding',
      notice: {
        endsAt: '2026-12-01T09:00:00.000Z',
        text: 'Your Claude sign-in could end in about 3 days. Sign in again now so it does not stop your work.',
      },
    },
  ],
  /**
   * And the way out: the banners go, and so does the CLI's "Failed to
   * authenticate" row if `authExpired` put one there. Nothing else in the
   * conversation is touched.
   */
  signedIn: [{ type: 'signedIn' }],
};

/**
 * Past sessions for the empty-state history list - rename and delete only
 * live there, and the panel is never empty by default (see SEED above), so
 * reaching them needs its own control. See the 'History' button below.
 */
/*
 * TEN of them since 2026-08-28, which is `SESSION_HISTORY_LIMIT` - a FULL
 * list, on purpose. Three could never show what this list does to the opening
 * screen, which is the thing the cut from fifteen was about: the rows push the
 * composer down, and on a laptop the tail of the list goes below the fold.
 * A demo that only ever shows a short list cannot be looked at for that.
 *
 * TITLE-shaped since 2026-08-29, not prompt-shaped, because that is what the
 * list now holds: a session is named by the title Claude Code writes for it,
 * so "why is the ingest CPU spiking?" is no longer what a row says. English
 * and neutral, and they have to stay that way - the owner photographs this
 * screen for the Marketplace listing.
 */
const FAKE_SESSIONS = [
  { sessionId: 'demo-1', summary: 'Ingest CPU spike on upload', lastModified: Date.now() - 6 * 60_000, gitBranch: 'main' },
  { sessionId: 'demo-2', summary: 'Rename and delete in session history', lastModified: Date.now() - 3 * 3_600_000, gitBranch: 'session-history-actions' },
  // Started from the phone rather than in this window, which the row says.
  { sessionId: 'demo-3', summary: 'Presigned PUT fails on large files', lastModified: Date.now() - 2 * 86_400_000, startedRemotely: true },
  { sessionId: 'demo-4', summary: 'Plan pin returns after a reload', lastModified: Date.now() - 3 * 86_400_000, gitBranch: 'plan-dismiss' },
  { sessionId: 'demo-5', summary: 'Live cost and token figures', lastModified: Date.now() - 4 * 86_400_000, gitBranch: 'live-figures' },
  { sessionId: 'demo-6', summary: 'Both plan-limit windows on the pill', lastModified: Date.now() - 5 * 86_400_000 },
  { sessionId: 'demo-7', summary: 'Reached-limit line renders too dark', lastModified: Date.now() - 6 * 86_400_000, gitBranch: 'stat-tokens' },
  // Deliberately long: the row has to cut it rather than wrap the list taller.
  { sessionId: 'demo-8', summary: 'work out whether the CLI ever emits a memory_recall frame, and if not, whether the panel can emit one itself', lastModified: Date.now() - 8 * 86_400_000 },
  { sessionId: 'demo-9', summary: 'settings belong to a conversation, not to the extension', lastModified: Date.now() - 11 * 86_400_000, gitBranch: 'per-session-settings' },
  { sessionId: 'demo-10', summary: 'publish the first version to the marketplace', lastModified: Date.now() - 20 * 86_400_000 },
];

/**
 * The archive, folded under the list. Three rows so the count in its heading
 * is a real number and the open fold shows its own rhythm; English and
 * neutral for the same reason as the list above.
 */
const FAKE_ARCHIVED = [
  { sessionId: 'demo-a1', summary: 'Spike: streaming upload progress', lastModified: Date.now() - 9 * 86_400_000 },
  { sessionId: 'demo-a2', summary: 'Old retry policy for the importer', lastModified: Date.now() - 15 * 86_400_000, gitBranch: 'importer-retry' },
  { sessionId: 'demo-a3', summary: 'Trying out a dark chart palette', lastModified: Date.now() - 31 * 86_400_000 },
];

/** Two of the reader's own groups, the second left folded. Their rows leave the recent list. */
const FAKE_GROUPS = [
  { id: 'demo-g1', name: 'Uploads', sessions: ['demo-1', 'demo-3'] },
  { id: 'demo-g2', name: 'Release 2.0', closed: true, sessions: ['demo-10', 'demo-6', 'demo-7'] },
];

const turnStarts = { type: 'sdkMessage', payload: { type: 'system', subtype: 'init' } };
// A user frame: a prompt as a string, or a tool's answer as content blocks.
const fromUser = (content) => ({
  type: 'sdkMessage',
  payload: { type: 'user', parent_tool_use_id: null, message: { content } },
});
const streamed = (event) => ({ type: 'sdkMessage', payload: { type: 'stream_event', event } });
const called = (id, name, input) => ({
  type: 'sdkMessage',
  payload: {
    type: 'assistant',
    parent_tool_use_id: null,
    message: { content: [{ type: 'tool_use', id, name, input }] },
  },
});

/**
 * One button per face the live strip's mascot pulls, each from an EMPTY
 * session. The seed has subagents running, and those outrank every other
 * face, so pressed on top of it every one of these read as the subagent face -
 * of nineteen presets, the seed let only compacting and waiting through
 * (measured 2026-09-22). So a button here reloads into an empty session behind
 * a flag, the idiom History uses, and posts just these frames.
 *
 * Keyed by the button's label, and the bar is built from the keys, so a face
 * added here cannot end up without a button. `test/demoScript.test.ts` runs
 * each through the reducer to check it reaches the face it is named for.
 */
export const FACES = {
  Thinking: [
    turnStarts,
    fromUser('Why does the upload stall at 99%?'),
    streamed({ type: 'content_block_start', content_block: { type: 'thinking' } }),
    streamed({
      type: 'content_block_delta',
      // Long enough to fill the strip's lines view, which the README picture
      // of this face is taken in (scripts/shots.mjs, live-thinking).
      delta: {
        type: 'thinking_delta',
        thinking:
          'The last part is the only one sent without a length, so the server has to buffer it whole ' +
          'before it can answer. That would explain a stall at 99% on large files and never on small ones. ' +
          'Worth reading how the client builds that final request before touching the server. ' +
          'If it streams the body with no length set, the fix belongs on this side and the server can stay as it is.',
      },
    }),
  ],
  Writing: [
    turnStarts,
    fromUser('Summarise the upload client'),
    streamed({
      type: 'content_block_delta',
      delta: { type: 'text_delta', text: 'The upload client splits a file into parts and' },
    }),
  ],
  // A Write the model is halfway through: the row at the foot of the
  // transcript and the strip's heading both come from the input still
  // arriving, before the finished call exists. Cut off mid-line on purpose.
  'Writing a file': [
    turnStarts,
    fromUser('Add a short README for the upload client'),
    streamed({
      type: 'content_block_start',
      index: 0,
      content_block: { type: 'tool_use', id: 'demo-face-write', name: 'Write', input: {} },
    }),
    streamed({
      type: 'content_block_delta',
      index: 0,
      delta: {
        type: 'input_json_delta',
        partial_json: JSON.stringify({
          file_path: 'src/upload/README.md',
          content: [
            '# Upload client',
            '',
            'Splits a file into parts and sends them in parallel.',
            '',
            '## Retries',
            '',
            'A part that fails is sent again up to three times, with a',
            'growing pause between tries. The last part is the only one sent',
          ].join('\n'),
        }).slice(0, -2),
      },
    }),
  ],
  'Running tool': [
    turnStarts,
    fromUser('Run the unit tests'),
    called('demo-face-bash', 'Bash', { command: 'npm run test:unit' }),
  ],
  // The wait after a call, which is the wait before the first word too and
  // says so. Its own preset because it was "Working" until 2026-12-29.
  'After a tool': [
    turnStarts,
    fromUser('Tidy the upload client'),
    called('demo-face-read', 'Read', { file_path: 'src/upload.ts' }),
    fromUser([
      { type: 'tool_result', tool_use_id: 'demo-face-read', content: 'export async function upload() {}' },
    ]),
  ],
  'Waiting for Claude': [turnStarts, fromUser('What changed in the upload client this week?')],
  'Three reads at once': [
    turnStarts,
    fromUser('Compare the three upload clients'),
    called('demo-face-r1', 'Read', { file_path: 'src/upload/web.ts' }),
    called('demo-face-r2', 'Read', { file_path: 'src/upload/mobile.ts' }),
    called('demo-face-r3', 'Read', { file_path: 'src/upload/cli.ts' }),
  ],
  // The two moments the reader owes something: the strip says so, and a click
  // on it goes to the card.
  'Needs permission': [
    turnStarts,
    fromUser('Run the unit tests'),
    called('demo-face-ask', 'Bash', { command: 'npm run test:unit -- attachments' }),
    STATES.permission[0],
  ],
  'Needs an answer': [
    turnStarts,
    fromUser('Move the upload to a presigned PUT'),
    called('demo-face-question', 'AskUserQuestion', { questions: [] }),
    ...STATES.questions,
  ],
  Retrying: [
    turnStarts,
    fromUser('Summarise the upload client'),
    {
      type: 'sdkMessage',
      payload: {
        type: 'system',
        subtype: 'api_retry',
        parent_tool_use_id: null,
        attempt: 3,
        max_retries: 10,
        retry_delay_ms: 20_000,
        error_status: 529,
      },
    },
  ],
  // The pin counts the subagent; the strip goes on about Claude itself.
  'Subagent in the background': [
    turnStarts,
    fromUser('Map the upload path, and start on the client meanwhile'),
    called('demo-face-bg', 'Agent', {
      subagent_type: 'Explore',
      description: 'map the ingest upload path',
      run_in_background: true,
    }),
    streamed({
      type: 'content_block_delta',
      delta: { type: 'text_delta', text: 'While that runs, I am starting on the client:' },
    }),
  ],
  Reopening: [{ type: 'restoring' }],
};

/** The controls, the seed and the theme switch, as one injected script. */
export function demoScript() {
  return `<style>
  .demo-bar {
    /* The panel centres its content on --measure, so on any window wider than
       that there is empty margin either side. The bar lives there rather than
       over the conversation. */
    position: fixed; left: 12px; top: 12px; z-index: 50;
    display: flex; flex-wrap: wrap; gap: 6px; width: 194px;
    max-height: calc(100vh - 24px); overflow-y: auto;
    padding: 8px; border-radius: 8px;
    background: rgba(127,127,127,0.14); backdrop-filter: blur(6px);
    font: 12px system-ui, sans-serif;
  }
  .demo-bar button {
    padding: 3px 8px; border: 1px solid rgba(127,127,127,0.5); border-radius: 999px;
    background: transparent; color: inherit; font: inherit; cursor: pointer;
  }
  .demo-bar button:hover { border-color: #ff9a8b; color: #ff9a8b; }
  .demo-bar b { width: 100%; opacity: 0.6; font-weight: 500; }
</style>
<script type="module">
  const THEMES = ${JSON.stringify(THEMES)};
  const SEED = ${JSON.stringify(SEED)};
  const STATES = ${JSON.stringify(STATES)};
  // Injected for the same reason STATES is, and it was NOT - so the History
  // button threw \`ReferenceError: FAKE_SESSIONS is not defined\` on its first
  // line and the opening screen came up with no rows. The list lives in
  // demo.mjs's module scope, which the page cannot see; only what is
  // serialised into this string exists in there. Reported 2026-08-30 as
  // "the history page has been broken for a while", found in the browser
  // console rather than by reading, because the throw is silent from outside.
  const FAKE_SESSIONS = ${JSON.stringify(FAKE_SESSIONS)};
  const FAKE_ARCHIVED = ${JSON.stringify(FAKE_ARCHIVED)};
  const FAKE_GROUPS = ${JSON.stringify(FAKE_GROUPS)};
  const FACES = ${JSON.stringify(FACES)};
  const PREVIEW_FILES = ${JSON.stringify(PREVIEW_FILES)};
  // The same trap again, 2026-10-18: the model catalogue below reads this,
  // and without it the whole start threw and the Settings trigger sat on
  // Loading.
  const EFFORT_LEVELS = ${JSON.stringify(EFFORT_LEVELS)};

  const post = (message) => window.postMessage(message, '*');
  /** Post a queue one frame at a time, the way a real stream arrives. */
  const drip = (queue, ms) => {
    let index = 0;
    const timer = setInterval(() => {
      if (index >= queue.length) {
        clearInterval(timer);
        return;
      }
      post(queue[index]);
      index += 1;
    }, ms);
  };

  /**
   * The handful of clicks that only make sense if the host ANSWERS.
   *
   * The preview shim collects webview-to-host messages in __toHost and replies
   * to nothing, which is right for a shim - what a click asked for is the
   * thing a test wants to read. But a control whose whole effect is the host's
   * reply then looks broken here, and this page is the only place the panel
   * gets looked at without a dev-host window.
   *
   * So the demo plays host for those, and only those. Patched onto the array's
   * push because the app took its copy of the api object before this script
   * ran, so there is nothing left to wrap at the other end.
   *
   * No backticks anywhere in this comment on purpose: the whole overlay is a
   * JS template literal, and one backtick here ends it. That is a rollup parse
   * error in a file the unit suite imports, which is how it was caught.
   */
  const answer = {
    // Dismissing a plan clears the HOST's copy and the pin goes on the plan
    // frame that comes back - see PlanPin.tsx and types.ts. Without this the x
    // would appear to do nothing at all.
    dismissPlan: () => post({ type: 'plan', items: [] }),
    // A file card asks the host for its file and draws nothing but a
    // placeholder until it is answered. The picture goes as bytes, the way
    // the host sends it, so the card makes its own blob URL here too.
    readFilePreview: (message) => {
      const file = PREVIEW_FILES[message.path];
      const preview = !file
        ? { state: 'missing' }
        : file.svg
          ? {
              state: 'image',
              mime: 'image/svg+xml',
              bytes: new TextEncoder().encode(file.svg).buffer,
              size: file.size,
            }
          : file.preview;
      post({ type: 'filePreview', id: message.id, preview });
    },
  };
  const collect = window.__toHost.push.bind(window.__toHost);
  window.__toHost.push = (message) => {
    const reply = answer[message?.type];
    if (reply) {
      reply(message);
    }
    return collect(message);
  };

  const applyTheme = (name) => {
    for (const [key, value] of Object.entries(THEMES[name])) {
      document.documentElement.style.setProperty(key, value);
    }
    document.body.style.background = 'var(--vscode-editor-background)';
    document.body.style.color = 'var(--vscode-foreground)';
    document.body.style.fontFamily = 'var(--vscode-font-family)';
    localStorage.setItem('demo-theme', name);
  };

  const seed = () => {
    for (const payload of SEED) {
      post({ type: 'sdkMessage', payload });
    }
  };

  const start = () => {
    applyTheme(localStorage.getItem('demo-theme') ?? 'dark');
    post({ type: 'workspace', root: '/repo' });
    // The other half of the strip above the composer. The folder comes off the
    // frame above; only the branch and the worktree flag are their own,
    // because those two change while a tab is open.
    //
    // The ordinary case: a main checkout on its own branch, which is what
    // almost every session is. Press 'Worktree' for the other one - it moves
    // the root and the branch together, because a worktree has both of its
    // own.
    post({ type: 'checkout', checkout: { branch: 'master' } });
    // The model catalogue, which the panel would normally get from the CLI.
    // Not decoration: it is what turns the wire id claude-sonnet-5 into
    // Sonnet 5 in a workflow agent's row, and without it that column shows the
    // id and the change looks like it did not land. The alias rows carry
    // resolvedModel because that is the shape the real answer has, and the row
    // matches on either side of it. So does the default row duplicating a real
    // row's resolvedModel, listed first: that is how the CLI builds it, and
    // the workflow rows must say Sonnet 5 here, never Default model.
    post({
      type: 'models',
      // A live CLI's answer, which is what turns the Settings trigger from
      // Loading into the model's name. (No backticks in here: this code sits
      // inside a template string.)
      settled: true,
      models: [
        // The effort fields are the shape the CLI answers in (2.1.302, read
        // 2026-10-18): every model but the old Haiku carries all five levels,
        // and the default row carries them too. Without them the Settings
        // menu had no effort row here, and its trigger no effort meter.
        {
          value: 'default',
          displayName: 'Default model',
          resolvedModel: 'claude-sonnet-5',
          supportsEffort: true,
          supportedEffortLevels: EFFORT_LEVELS,
        },
        // The descriptions are the CLI's own wording from supportedModels()
        // (read 2026-09-23), less the model name it leads with, which the
        // label already says. The names stay the demo's own, because the
        // workflow rows match on them.
        {
          value: 'opus',
          displayName: 'Opus 5',
          resolvedModel: 'claude-opus-5',
          description: 'Best for everyday, complex tasks',
          supportsEffort: true,
          supportedEffortLevels: EFFORT_LEVELS,
          // Opus and Fable answer true and the rest leave it out, as the CLI
          // does (scripts/probe-fast-mode.mjs, 2026-12-17).
          supportsFastMode: true,
        },
        {
          value: 'claude-fable-5-1',
          displayName: 'Fable 5.1',
          resolvedModel: 'claude-fable-5-1',
          description: 'Most capable for your hardest and longest-running tasks',
          supportsEffort: true,
          supportedEffortLevels: EFFORT_LEVELS,
          supportsFastMode: true,
          overflow: true,
        },
        {
          value: 'sonnet',
          displayName: 'Sonnet 5',
          resolvedModel: 'claude-sonnet-5',
          description: 'Efficient for routine tasks',
          supportsEffort: true,
          supportedEffortLevels: EFFORT_LEVELS,
        },
        {
          value: 'haiku',
          displayName: 'Haiku 4.5',
          resolvedModel: 'claude-haiku-4-5-20251001',
          description: 'Fastest for quick answers',
          overflow: true,
        },
        // What the menu's Legacy models heading is for, in its two kinds: the
        // ones the CLI lists and marks overflow itself (2.1.354, read
        // 2026-12-21), and below them an id it does not list, added by hand.
        // Opus 5 and Sonnet 5 above are marked too and stay the current rows
        // here, because the workflow rows match on them.
        {
          value: 'claude-opus-4-8',
          displayName: 'Opus 4.8',
          resolvedModel: 'claude-opus-4-8',
          description: 'For complex work and everyday tasks',
          supportsEffort: true,
          supportedEffortLevels: EFFORT_LEVELS,
          supportsFastMode: true,
          overflow: true,
        },
        {
          value: 'claude-opus-4-7',
          displayName: 'Opus 4.7',
          resolvedModel: 'claude-opus-4-7',
          description: 'For complex work and everyday tasks',
          supportsEffort: true,
          supportedEffortLevels: EFFORT_LEVELS,
          overflow: true,
        },
        { value: 'claude-sonnet-4-6', displayName: 'claude-sonnet-4-6', older: true },
      ],
    });
    // One-shot flags rather than the default: SEED existing "never judged
    // empty" so a normal open or Reload keeps landing on a real transcript.
    // Only the 'History' buttons and the live strip's faces below ask for an
    // empty session instead.
    //
    // A face first - see FACES in demo.mjs for why it cannot be pressed on
    // top of the seed.
    const face = localStorage.getItem('demo-face');
    if (face) {
      localStorage.removeItem('demo-face');
      (FACES[face] ?? []).forEach(post);
      return;
    }
    if (localStorage.getItem('demo-history')) {
      // 'memory' is the opening screen a real new tab gets in a project that
      // has auto-memory, and the point of it has now flipped twice - which is
      // exactly why it is worth being able to press.
      //
      // The line arriving on its own once took the sessions list off the
      // screen entirely (2026-08-27). It was then drawn ABOVE the list, and
      // that was reported the next morning as a busy welcome. So what this
      // button should now show is the plain opening screen - title, sessions,
      // and no fold - with the memory still on its way to the top of the
      // transcript as soon as anything is said.
      const withMemory = localStorage.getItem('demo-history') === 'memory';
      const groups = localStorage.getItem('demo-history') === 'groups' ? FAKE_GROUPS : [];
      const firstTab = {
        missing: STATES.claudeMissing[0],
        signin: STATES.needsSignIn[0],
      }[localStorage.getItem('demo-history')];
      localStorage.removeItem('demo-history');
      if (firstTab) {
        // No sessions either: this is somebody's first tab.
        post(firstTab);
        return;
      }
      post({ type: 'sessions', sessions: FAKE_SESSIONS, archived: FAKE_ARCHIVED, groups });
      if (withMemory) {
        for (const frame of STATES.memoryLoaded) {
          post(frame);
        }
      }
      return;
    }
    seed();
    // The panel asks the (missing, in a preview) host which mentioned paths
    // are real before drawing one as clickable - answered here by hand so the
    // seeded 'presigned-upload.md' mention still demonstrates it, backticked,
    // and 'attachmentStore.test.ts', bare prose picked up by remarkBarePaths.
    // The other seeded mention, 'large-uploads.md', is deliberately left
    // unanswered: that is the other half of the feature, a guess that stays
    // plain text (unstyled, since it was never backticked) because nothing
    // ever confirmed it.
    post({ type: 'pathsExist', paths: ['docs/qa/presigned-upload.md', 'test/attachmentStore.test.ts'] });
  };

  // Wait for the panel's own 'ready', exactly as the host does. Watching the
  // DOM instead does not work: a MutationObserver fires when React commits,
  // which is BEFORE the effect that attaches the message listener runs, so
  // everything posted then is dropped on the floor.
  const waitForReady = () => {
    if (window.__toHost.some((message) => message.type === 'ready')) {
      start();
      return;
    }
    requestAnimationFrame(waitForReady);
  };
  waitForReady();

  const bar = document.createElement('div');
  bar.className = 'demo-bar';
  const add = (label, run) => {
    const button = document.createElement('button');
    button.textContent = label;
    button.onclick = run;
    bar.append(button);
  };
  const heading = (text) => {
    const b = document.createElement('b');
    b.textContent = text;
    bar.append(b);
  };

  heading('Theme');
  add('Dark', () => applyTheme('dark'));
  add('Light', () => applyTheme('light'));

  heading('Transcript');
  add('Web search', () => STATES.websearch.forEach(post));
  add('Edits', () => STATES.edits.forEach(post));
  add('Diagrams', () => STATES.diagrams.forEach(post));
  add('Bookmarks', () => {
    // The panel names a reply by its words, so the list is made the way a
    // reader makes it: the chips are pressed, and what they ask comes back.
    const before = window.__toHost.length;
    [...document.querySelectorAll('.turn-actions .turn-copy')]
      .filter((chip) => chip.textContent === 'Bookmark')
      .slice(0, 4)
      .forEach((chip) => chip.click());
    const asked = window.__toHost.slice(before).filter((message) => message.type === 'setBookmark');
    post({ type: 'bookmarks', bookmarks: asked.map((message) => message.bookmark) });
  });
  add('Quoted draft', () => STATES.quotedDraft.forEach(post));
  add('Reply quote', () => STATES.replyQuote.forEach(post));
  add('Radio', () => STATES.radio.forEach(post));
  add('Radio, no stations', () => STATES.radioEmpty.forEach(post));
  add('Radio, listening first', () => STATES.radioPreview.forEach(post));
  add('Radio, could not play', () => STATES.radioFailed.forEach(post));
  add('Radio, while dictating', () => STATES.radioMuted.forEach(post));
  add('Suggestion', () => STATES.promptSuggestion.forEach(post));
  add('Subagents', () => STATES.subagents.forEach(post));
  add('Agent team', () => STATES.agentTeam.forEach(post));
  add('Terminals', () => STATES.terminals.forEach(post));
  add('Fast mode', () => STATES.fastMode.forEach(post));
  add('Fast mode, credits off', () => STATES.fastModeNoCredits.forEach(post));
  add('Fast mode, with a balance', () => STATES.fastModeBalance.forEach(post));
  add('Fast mode, on Sonnet', () => STATES.fastModeSonnet.forEach(post));
  add('File previews', () => STATES.filePreviews.forEach(post));
  add('Forked skill', () => STATES.forkedSkill.forEach(post));
  add('Stopped', () => STATES.stopped.forEach(post));
  add('Workflow', () => STATES.workflow.forEach(post));
  // After opening review:bugs - see the key.
  add('Agent work', () => STATES.workflowAgentWork.forEach(post));
  add('Waiting', () => STATES.waiting.forEach(post));
  add('CLI warning', () => STATES.cliWarning.forEach(post));
  add('Code Mode refused', () => STATES.codeModeRefused.forEach(post));
  add('Code run failed', () => STATES.codeRunFailed.forEach(post));
  add('MCP card', () => STATES.mcp.forEach(post));
  // Three buttons rather than one script: the in-flight line is the state
  // worth sitting on, and it takes itself away when the next one is pressed.
  add('Compacting', () => STATES.compacting.forEach(post));
  add('Compacted', () => STATES.compacted.forEach(post));
  add('Compacted while idle', () => STATES.compactedIdle.forEach(post));
  add('Compact failed', () => STATES.compactFailed.forEach(post));
  add('Cleared', () => STATES.cleared.forEach(post));
  // Replaces the transcript: 400 blocks, the newest 150 drawn.
  add('Long session', () => STATES.longSession.forEach(post));
  add('Wakeup', () => STATES.wakeup.forEach(post));
  add('Waiting on a command', () => STATES.waitingOn.forEach(post));
  add('Background command', () => STATES.background.forEach(post));
  add('Memory recall', () => STATES.memoryRecall.forEach(post));
  // The panel's own load, at session start, through the same fold.
  add('Memory loaded', () => STATES.memoryLoaded.forEach(post));
  add('Memory write', () => STATES.memoryWrite.forEach(post));
  /**
   * Enough conversation to actually scroll, which the seed alone is not - and
   * without a scroller the Jump-to-bottom button can never appear, so this is
   * the only way to look at it.
   *
   * Built here rather than stored in STATES: thirty near-identical turns are
   * bulk in a file that is read far more often than it is run, and a loop says
   * what they are for.
   */
  add('Long transcript', () => {
    for (let turn = 1; turn <= 30; turn += 1) {
      post({
        type: 'sdkMessage',
        payload: {
          type: 'user',
          parent_tool_use_id: null,
          message: { content: 'Filler turn ' + turn + ': what else touches the upload path?' },
        },
      });
      post({
        type: 'sdkMessage',
        payload: {
          type: 'assistant',
          parent_tool_use_id: null,
          message: {
            content: [
              {
                type: 'text',
                text:
                  'Answer ' +
                  turn +
                  '. Scroll up from here and the arrow should appear over the transcript, centred in its column and just above whatever is pinned below. Clicking it comes back here, and it should then disappear by itself.',
              },
            ],
          },
        },
      });
    }
  });

  /**
   * A reply arriving the way a real one does, so the pacing can be looked at -
   * it is the one thing in the panel that cannot be seen in a still state,
   * since what it draws is the difference between two frames.
   *
   * Fed a word at a time on a timer rather than posted in a burst: the pacer
   * in session/streamBuffer.ts would spread a burst over frames anyway, but at
   * its own speed, and the point here is to watch text ARRIVE at a readable
   * rate.
   * Thinking first, then the reply, then the finished message and the result -
   * which is also the moment the streamed copy is swapped for the real one,
   * and that swap should be invisible.
   *
   * Each piece fades in and is then simply text (session/fade.ts),
   * in the thought and in the reply. The reply has several blocks - a list and
   * a code fence among them - because it is parsed a block at a time
   * (session/streamBlocks.ts), and the swap at the end should still not move
   * a line; the last words should finish fading after it rather than snap.
   */
  add('Streaming', () => {
    const delta = (kind, text) => ({
      type: 'sdkMessage',
      payload: {
        type: 'stream_event',
        event: {
          type: 'content_block_delta',
          delta: kind === 'thinking' ? { type: 'thinking_delta', thinking: text } : { type: 'text_delta', text },
        },
      },
    });
    const THINKING =
      'Right - the pacer releases a share of what is waiting per frame, so a burst ' +
      'drains quickly without landing in one go, and every piece it releases fades ' +
      'in rather than appearing at full strength.';
    // Joined at run time instead of written with an escape: this whole overlay
    // is one template literal, so a backslash-n here would become a real
    // newline in the generated script and end the string it sits in.
    // Built rather than typed, for the same reason as the newline below: a
    // backtick would close the template literal this overlay is written in.
    const tick = String.fromCharCode(96);
    const REPLY = [
      'Here is **the answer**, arriving a few characters at a time.',
      '',
      'Each piece fades in as it lands and is solid a moment later. A backticked ' +
        tick + 'npm test' + tick + ' is parsed on every tick without its block being torn down.',
      '',
      '- finished paragraphs keep their parse',
      '- only the last block is parsed again',
      '',
      tick.repeat(3) + 'ts',
      'const blocks = blockStarts(text);',
      tick.repeat(3),
      '',
      'And the swap to the finished reply should not move a line.',
    ].join(String.fromCharCode(10));
    const queue = [
      { type: 'sdkMessage', payload: { type: 'system', subtype: 'init' } },
      { type: 'sdkMessage', payload: { type: 'stream_event', event: { type: 'content_block_start', content_block: { type: 'thinking' } } } },
    ];
    const words = (text) => text.split(' ').map((word, index) => (index === 0 ? word : ' ' + word));
    for (const word of words(THINKING)) {
      queue.push(delta('thinking', word));
    }
    for (const word of words(REPLY)) {
      queue.push(delta('text', word));
    }
    queue.push({
      type: 'sdkMessage',
      payload: {
        type: 'assistant',
        parent_tool_use_id: null,
        message: { content: [{ type: 'text', text: REPLY }] },
      },
    });
    queue.push({
      type: 'sdkMessage',
      payload: { type: 'result', subtype: 'success', duration_ms: 6_400, total_cost_usd: 0.0031 },
    });
    drip(queue, 55);
  });

  /**
   * A plan being worked through, a step every second and a half, so the
   * pin's motion can be seen: each finished step's check draws itself, the
   * step taking over glows and fades, and the collapsed row's title rises
   * in. The pin stays up a moment after the last tick, then goes. Open it to
   * see the list; the collapsed row shows the title and the glow.
   */
  add('Plan advancing', () => {
    const TITLES = [
      'Reproduce the spike with one large upload',
      'Find where attachments are buffered',
      'Move the transfer to a presigned PUT',
      'Measure the CPU again',
    ];
    const at = (step) => ({
      type: 'plan',
      items: TITLES.map((title, index) => ({
        title,
        status: index < step ? 'completed' : index === step ? 'in_progress' : 'pending',
      })),
    });
    post({ type: 'plan', items: [] });
    drip([0, 1, 2, 3, 4].map(at), 1500);
  });

  /**
   * A working turn under "compact work": a dozen quick calls, each run of
   * them one "N tool calls" row that grows as they land, with narration and
   * an edit between. The window shows the newest five rows and slides the
   * rest up through its fade; when the turn ends the rows fold under the line
   * summing them up, and the answer stays below it.
   */
  add('Compact work', () => {
    const sdk = (payload) => ({ type: 'sdkMessage', payload: { parent_tool_use_id: null, ...payload } });
    const calls = [
      ['Read', { file_path: 'src/upload/handler.ts' }],
      ['Grep', { pattern: 'presign', path: 'src' }],
      'Signing happens after the upload. Looking at where the bytes are kept.',
      ['Read', { file_path: 'src/upload/storage.ts' }],
      ['Bash', { command: 'npm test -- upload', description: 'Run the upload tests' }],
      'The handler buffers the whole file before it signs anything. Moving the signing first.',
      ['Edit', { file_path: 'src/upload/handler.ts', old_string: 'await buffer(req)', new_string: 'await presign(req)' }],
      ['Read', { file_path: 'src/upload/limits.ts' }],
      ['Bash', { command: 'npm test -- upload', description: 'Run the upload tests' }],
      ['Bash', { command: 'npm run build', description: 'Build' }],
      'Tests pass. Checking the memory profile once more.',
      ['Bash', { command: 'node scripts/profile-upload.mjs', description: 'Profile a large upload' }],
      ['Glob', { pattern: 'src/upload/**/*.test.ts' }],
    ];
    const queue = [
      sdk({ type: 'user', message: { role: 'user', content: 'Stop the upload from holding the whole file in memory.' } }),
      sdk({ type: 'system', subtype: 'init' }),
    ];
    calls.forEach((call, index) => {
      if (typeof call === 'string') {
        queue.push(sdk({ type: 'assistant', message: { id: 'cw' + index, content: [{ type: 'text', text: call }] } }));
        return;
      }
      const id = 'demo-work-' + index;
      queue.push(sdk({ type: 'assistant', message: { id: 'cw' + index, content: [{ type: 'tool_use', id, name: call[0], input: call[1] }] } }));
      queue.push(sdk({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } }));
    });
    queue.push(sdk({
      type: 'assistant',
      message: { id: 'cw-end', content: [{ type: 'text', text: 'Done. The upload now signs a URL first and streams the bytes straight to storage, so memory stays flat on a 2 GB file. The upload tests pass and the build is clean.' }] },
    }));
    queue.push(sdk({ type: 'result', subtype: 'success', duration_ms: 48_000, num_turns: 1, total_cost_usd: 0.03 }));
    drip(queue, 450);
  });

  /**
   * A file written the way a real Write arrives: the call opens, its input
   * pours in as pieces of JSON, and only then does the finished call land and
   * replace the live row with the folded edit row. The count and the newest
   * lines should move the whole time, and the swap at the end should not jump.
   * With Compact work on, the row lands in a work window and no draft is drawn:
   * the live strip names the file instead. Switch it off to watch the draft.
   */
  add('Streaming a file', () => {
    const lines = [];
    for (let line = 1; line <= 40; line += 1) {
      lines.push('Line ' + line + ' of the notes, arriving a few characters at a time.');
    }
    // Built rather than escaped, for the reason given in Streaming above.
    const input = { file_path: 'src/upload/NOTES.md', content: lines.join(String.fromCharCode(10)) };
    const json = JSON.stringify(input);
    const event = (body) => ({ type: 'sdkMessage', payload: { type: 'stream_event', parent_tool_use_id: null, event: body } });
    const queue = [
      { type: 'sdkMessage', payload: { type: 'system', subtype: 'init' } },
      event({
        type: 'content_block_start',
        index: 0,
        content_block: { type: 'tool_use', id: 'demo-stream-write', name: 'Write', input: {} },
      }),
    ];
    for (let at = 0; at < json.length; at += 12) {
      queue.push(event({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: json.slice(at, at + 12) } }));
    }
    queue.push({
      type: 'sdkMessage',
      payload: {
        type: 'assistant',
        parent_tool_use_id: null,
        message: { content: [{ type: 'tool_use', id: 'demo-stream-write', name: 'Write', input }] },
      },
    });
    queue.push(event({ type: 'content_block_stop', index: 0 }));
    queue.push({
      type: 'sdkMessage',
      payload: {
        type: 'user',
        parent_tool_use_id: null,
        message: { content: [{ type: 'tool_result', tool_use_id: 'demo-stream-write', content: 'File created successfully.' }] },
      },
    });
    queue.push({
      type: 'sdkMessage',
      payload: { type: 'result', subtype: 'success', duration_ms: 7_200, total_cost_usd: 0.0042 },
    });
    drip(queue, 30);
  });

  heading('Live strip');
  // Each one reloads into an empty session first - see FACES.
  for (const face of Object.keys(FACES)) {
    add(face, () => {
      localStorage.setItem('demo-face', face);
      location.reload();
    });
  }

  heading('Blocking');
  add('Permission', () => STATES.permission.forEach(post));
  add('Questions', () => STATES.questions.forEach(post));
  add('MCP question', () => STATES.mcpQuestion.forEach(post));
  add('Error', () => post({ type: 'sessionError', message: 'The session ended before the turn finished: the CLI exited with code 1.' }));
  // A REFUSED SETTING, which is the same banner for a different reason: the
  // session would not take the mode, the picker has already been put back to
  // the one actually in force, and the turn indicator is untouched. Literal
  // text, because nothing here imports from src/ - keep in sync with
  // REFUSED_MODE_MESSAGE in src/sessionManager/index.ts by hand.
  add('Mode refused', () =>
    post({
      type: 'sessionError',
      message:
        'Claude will not widen a running session’s permissions. Start a new session to use this mode - it is remembered, so the next one will open with it.',
    })
  );
  // The banner under a send that found nothing to run, and the opening screen
  // someone without Claude Code gets, which needs an empty session - see
  // 'demo-history'.
  add('Claude missing', () => STATES.claudeMissing.forEach(post));
  add('Claude missing, new tab', () => {
    localStorage.setItem('demo-history', 'missing');
    location.reload();
  });
  add('Claude installed', () => post({ type: 'claudeMissing' }));

  heading('Sign in');
  // NO BACKTICKS ANYWHERE BELOW: everything from here to the end of the file
  // is inside the template literal demoScript() returns, so one in a comment
  // ends the string and the module stops parsing. It reads as a bug in the
  // demo bar rather than in a comment, and the whole preview 404s.
  //
  // Both posts, in order and back to back, because that is what the host
  // really sends: the failure plain the moment it happens, then the same text
  // again carrying the signIn flag, once "claude auth status --json" has
  // answered. The button therefore appears a beat after the banner does, and
  // whether that second beat shoves the composer under the cursor is the
  // thing to watch.
  add('Signed out', () => STATES.signedOut.forEach(post));
  add('Not signed in, new tab', () => {
    localStorage.setItem('demo-history', 'signin');
    location.reload();
  });
  add('Expired', () => STATES.authExpired.forEach(post));
  add('Waiting', () => STATES.signingIn.forEach(post));
  add('Refused', () => STATES.signInFailed.forEach(post));
  add('Ending soon', () => STATES.signInEnding.forEach(post));
  add('Signed in', () => STATES.signedIn.forEach(post));

  heading('Pins');
  add('Answer style', () => STATES.outputStyle.forEach(post));
  add('Plan', () => STATES.plan.forEach(post));
  add('Plan done', () => STATES.planDone.forEach(post));
  add('Attachments', () => STATES.attachments.forEach(post));
  add('Usage', () => STATES.usage.forEach(post));
  // Three states that were declared and never given a button, found by
  // test/demoScript.test.ts on the day it was written. The pill only
  // self-gates above 80% utilisation, plan mode only draws while the session
  // is in it, and an inbound image only arrives from the phone - so all three
  // were states the preview declared and could not show.
  add('Context full', () => STATES.contextFull.forEach(post));
  add('Plan mode', () => STATES.planMode.forEach(post));
  add('Ultracode', () => STATES.ultracode.forEach(post));
  add('No effort', () => STATES.noEffortModel.forEach(post));
  add('Remote', () => STATES.remote.forEach(post));
  add('Remote images', () => STATES.remoteImages.forEach(post));
  add('Device', () => STATES.device.forEach(post));
  add('Worktree', () => STATES.worktree.forEach(post));
  add('Worktree offer', () => STATES.worktreeOffer.forEach(post));
  add('Nested repo', () => STATES.nestedRepo.forEach(post));
  add('Worktree beside', () => STATES.worktreeBeside.forEach(post));
  add('Unanswered', () => STATES.questionsUnanswered.forEach(post));
  add('Device error', () => STATES.deviceError.forEach(post));

  heading('Microphone');
  add('Dictating', () => STATES.dictating.forEach(post));
  add('More words', () => STATES.dictatingMore.forEach(post));
  // The run after the one 'Run done' ended: what the microphone says next.
  // Posted at epoch 1, so it lands only once the composer has moved on to it.
  add('Next run', () => STATES.dictatingNext.forEach(post));
  // The pair that shows the held Send. Press 'Finishing', then Send, then
  // 'Last words': the message goes out complete instead of a word short.
  add('Finishing', () => STATES.dictatingSettling.forEach(post));
  add('Last words', () => STATES.dictatingSettled.forEach(post));
  // Send with the microphone still on: 'Dictating', then Send, then this.
  add('Run done', () => STATES.dictatingRunDone.forEach(post));
  add('Stop', () => STATES.dictatingStop.forEach(post));
  // Then right-click the microphone.
  add('Its menu', () => STATES.dictationMenu.forEach(post));
  // Both ways the button is absent. The first is the state a fresh panel is
  // actually in, which is why it is worth pressing: the composer without a
  // microphone is what nearly everyone sees.
  add('Switch off', () => STATES.dictationOff.forEach(post));
  add('No recorder', () => STATES.dictationUnavailable.forEach(post));

  heading('Stop');
  // The spinner has to come DOWN on this one - it is the reported hang.
  /**
   * The "in queue" badge on a sent bubble.
   *
   * Alone among the states here it cannot be POSTED, and that is a fact about
   * the feature rather than a gap in the demo: the badge is put on by the
   * panel's own send(), which is also the only place the uuid it keys on is
   * minted. So this button drives the real composer instead - two sends, the
   * first of which makes the panel busy, the second of which therefore has
   * something to wait behind. Which is also exactly how it happens for real.
   *
   * NO BACKTICKS anywhere in this block, comment included: everything from
   * here down is inside the template literal demoScript() returns, so one
   * closes it and the rest of the file becomes code. Third time.
   */
  add('Queued send', () => {
    // The host's half of Edit and x on the waiting bubble, so both work here:
    // while the message is still waiting the CLI says yes, with a
    // command_lifecycle frame saying cancelled beside the answer
    // (scripts/probe-cancel-queued.mjs). Installed once, on the first press.
    if (!window.__answersCancel) {
      window.__answersCancel = true;
      const push = window.__toHost.push.bind(window.__toHost);
      window.__toHost.push = (message) => {
        const length = push(message);
        if (message && message.type === 'cancelQueuedSend') {
          setTimeout(() => {
            post({
              type: 'sdkMessage',
              payload: {
                type: 'command_lifecycle',
                command_uuid: message.uuid,
                state: 'cancelled',
                parent_tool_use_id: null,
              },
            });
            post({ type: 'queuedSendCancelled', uuid: message.uuid, cancelled: true });
          }, 150);
        }
        return length;
      };
    }
    const box = document.querySelector('.composer-input textarea');
    if (!box) {
      return;
    }
    // React owns the value property, so assigning it directly is swallowed on
    // the next render. The prototype setter is the standard way past that.
    const setValue = Object.getOwnPropertyDescriptor(
      window.HTMLTextAreaElement.prototype,
      'value'
    ).set;
    const type = (text) => {
      setValue.call(box, text);
      box.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const enter = () =>
      box.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
      );
    type('first, so the panel is busy');
    enter();
    // After the render the first send caused, or the draft is set on a box
    // React is about to overwrite.
    setTimeout(() => {
      type('and this one waits behind it');
      enter();
    }, 50);
  });
  /**
   * The other half of the button above: the CLI saying it has taken the send.
   *
   * A command_lifecycle frame carrying the uuid of the last send. Measured by
   * scripts/probe-fold-signal.mjs - queued, then started when the message is
   * folded into the running turn, then completed at the end of it. The badge
   * is on exactly while the state is queued, so posting started clears it.
   */
  add('Taken into work', () => {
    const sent = window.__toHost.filter((message) => message.type === 'sendUserMessage');
    const last = sent[sent.length - 1];
    if (!last || !last.uuid) {
      return;
    }
    post({
      type: 'sdkMessage',
      payload: {
        type: 'command_lifecycle',
        command_uuid: last.uuid,
        state: 'started',
        parent_tool_use_id: null,
      },
    });
  });
  add('Nothing survived', () => STATES.interruptFolded.forEach(post));
  // And stay UP on this one, for the turn that is about to start.
  add('Message survived', () => STATES.interruptQueued.forEach(post));
  add('Could not start', () => STATES.couldNotStart.forEach(post));

  heading('Editor');
  // The menu entries and the keystroke all arrive as this one frame, so this
  // is every editor entry point there is to look at.
  add('Ask about lines', () => STATES.prefill.forEach(post));

  heading('Session');
  add('Reload', () => location.reload());
  // A one-shot flag read by start() on the next load, same idiom as the
  // theme choice - the empty state is otherwise unreachable here.
  add('History in groups', () => {
    localStorage.setItem('demo-history', 'groups');
    location.reload();
  });
  add('History', () => {
    localStorage.setItem('demo-history', '1');
    location.reload();
  });
  add('History + memory', () => {
    localStorage.setItem('demo-history', 'memory');
    location.reload();
  });
  add('Clear pins', () => {
    post({ type: 'plan', items: [] });
    post({ type: 'activeFile', file: undefined });
    post({ type: 'permissionWithdrawn', requestId: 'demo-1' });
    post({ type: 'questionWithdrawn', requestId: 'demo-q1' });
    post({ type: 'elicitationWithdrawn', requestId: 'demo-e1' });
    post({ type: 'elicitationWithdrawn', requestId: 'demo-e2' });
    post({ type: 'remote', status: { state: 'off' } });
    post({ type: 'device', status: { state: 'off' } });
    // The banner is state rather than a message, and there is no message for
    // clearing it - an empty one is falsy, which is what takes it off screen.
    post({ type: 'sessionError', message: '' });
  });

  document.body.append(bar);
</script>`;
}
