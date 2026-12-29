import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/**
 * The Russian model pin and its fallback, driven through a fake socket.
 *
 * Why there is a pin at all is `PINNED_VERSIONS` in `src/dictation/protocol.ts`.
 * What these hold is the promise that goes with it: a build Deepgram has
 * retired costs one refused handshake, never the microphone, and never the
 * words said while the second socket was connecting.
 */

const { sockets } = vi.hoisted(() => ({ sockets: [] as FakeSocket[] }));

type FakeSocket = {
  url: string;
  readyState: number;
  sent: unknown[];
  emit: (event: string, ...args: unknown[]) => boolean;
  close: () => void;
};

vi.mock('ws', async () => {
  const { EventEmitter } = await import('node:events');
  class Socket extends EventEmitter {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;
    readyState = 0;
    sent: unknown[] = [];
    constructor(public url: string) {
      super();
      sockets.push(this as unknown as FakeSocket);
    }
    send(data: unknown) {
      this.sent.push(data);
    }
    close() {
      this.readyState = 3;
      this.emit('close');
    }
  }
  return { default: Socket };
});

/** What `ws` does with an upgrade the server answers with `status`. */
function refuse(socket: FakeSocket, status: number) {
  socket.emit('error', new Error(`Unexpected server response: ${status}`));
  socket.readyState = 3;
  socket.emit('close');
}

function open(socket: FakeSocket) {
  socket.readyState = 1;
  socket.emit('open');
}

const version = (socket: FakeSocket) => new URL(socket.url).searchParams.get('version');

let dictation: typeof import('../src/dictation');

beforeEach(async () => {
  vi.useFakeTimers();
  sockets.length = 0;
  // A fresh module per test: the refused builds are remembered per process.
  vi.resetModules();
  dictation = await import('../src/dictation');
});

afterEach(() => {
  vi.useRealTimers();
});

function start(language: string) {
  const said: string[] = [];
  const sink: { push?: (chunk: Buffer) => void } = {};
  const recorder = {
    backend: 'fake',
    stop: () => {},
    retarget: (onChunk: (chunk: Buffer) => void) => {
      sink.push = onChunk;
    },
  };
  const stream = new dictation.Dictation(
    {
      onText: (text, final) => said.push(`${final ? 'final' : 'text'}:${text}`),
      onError: (message) => said.push(`error:${message}`),
      onSettling: () => said.push('settling'),
      onFinal: (_epoch, text) => said.push(`done:${text}`),
      onPause: () => said.push('pause'),
      onEnd: () => said.push('end'),
    },
    { language, keyterms: [], key: 'dg-key', recorder }
  );
  stream.start();
  return { stream, said, speak: (chunk: Buffer) => sink.push?.(chunk) };
}

const results = (transcript: string) =>
  JSON.stringify({ type: 'Results', is_final: true, channel: { alternatives: [{ transcript }] } });

describe('which build of the model a stream asks for', () => {
  it('pins Russian, in any spelling of the code, and nothing else', () => {
    expect(dictation.pinnedVersion('ru')).toBe('2026-08-03.26753');
    expect(dictation.pinnedVersion('ru-RU')).toBe('2026-08-03.26753');
    expect(dictation.pinnedVersion('en')).toBeUndefined();
    expect(dictation.pinnedVersion('multi')).toBeUndefined();
  });

  it('puts the build in the query only when there is one', () => {
    expect(new URLSearchParams(dictation.deepgramQuery('ru', [], '2026-08-03.26753')).get('version')).toBe(
      '2026-08-03.26753'
    );
    expect(new URLSearchParams(dictation.deepgramQuery('ru', [])).has('version')).toBe(false);
  });

  it('opens a Russian stream on the pinned build and an English one on the newest', () => {
    start('ru');
    start('en');
    expect(version(sockets[0])).toBe('2026-08-03.26753');
    expect(version(sockets[1])).toBeNull();
  });
});

describe('a pinned build Deepgram no longer serves', () => {
  it('reopens on the newest, with the audio said meanwhile, and says nothing about it', () => {
    const { said, speak } = start('ru');
    const words = Buffer.from([1, 0, 2, 0]);
    speak(words);
    refuse(sockets[0], 400);

    expect(sockets).toHaveLength(2);
    expect(version(sockets[1])).toBeNull();
    expect(said).toEqual([]);

    open(sockets[1]);
    expect(sockets[1].sent).toContain(words);
  });

  it('is asked for once: the next stream goes straight to the newest', () => {
    start('ru');
    refuse(sockets[0], 400);
    open(sockets[1]);
    start('ru');
    expect(sockets).toHaveLength(3);
    expect(version(sockets[2])).toBeNull();
  });

  it('is not blamed when the newest refuses the same query too', () => {
    // A 400 for some other reason refuses both. Recording the pin as retired
    // then would take it away for the rest of the VS Code session.
    start('ru');
    refuse(sockets[0], 400);
    refuse(sockets[1], 400);
    start('ru');
    expect(version(sockets[2])).toBe('2026-08-03.26753');
  });

  it('is not retried for any other refusal: a bad key is still a bad key', () => {
    const { said } = start('ru');
    refuse(sockets[0], 401);
    expect(sockets).toHaveLength(1);
    expect(said.some((event) => event.startsWith('error:'))).toBe(true);
  });

  it('falls back once: a 400 on the newest is the language sentence, as without a pin', () => {
    const { said } = start('ru');
    refuse(sockets[0], 400);
    refuse(sockets[1], 400);
    expect(sockets).toHaveLength(2);
    expect(said.find((event) => event.startsWith('error:'))).toMatch(/language/i);
  });

  it('keeps a stop made while connecting waiting for the replacement and its last words', async () => {
    const { stream, said, speak } = start('ru');
    speak(Buffer.from([1, 0]));
    let stopped = false;
    void stream.stop().then(() => {
      stopped = true;
    });
    refuse(sockets[0], 400);
    await Promise.resolve();
    expect(stopped).toBe(false);

    open(sockets[1]);
    expect(sockets[1].sent.at(-1)).toBe(JSON.stringify({ type: 'CloseStream' }));
    sockets[1].emit('message', results('pull request'));
    sockets[1].readyState = 3;
    sockets[1].emit('close');
    await vi.waitFor(() => expect(stopped).toBe(true));
    expect(said).toEqual(['settling', 'final:pull request', 'done:pull request', 'end']);
  });
});
