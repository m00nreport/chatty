import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/** The QuickPick, as far as manageStations uses one. */
const quick = vi.hoisted(() => {
  const handlers: Record<string, (arg?: never) => void> = {};
  const pick = {
    items: [] as Array<{
      label: string;
      kind?: number;
      station?: { id: string };
      saved?: boolean;
      buttons?: Array<{ tooltip?: string }>;
    }>,
    busy: false,
    keepScrollPosition: false,
    activeItems: [] as unknown[],
    title: '',
    placeholder: '',
    selectedItems: [] as unknown[],
    onDidChangeValue: (fn: (value: string) => void) => (handlers.change = fn as never),
    onDidTriggerItemButton: (fn: (event: unknown) => void) => (handlers.button = fn as never),
    onDidAccept: (fn: () => void) => (handlers.accept = fn as never),
    onDidHide: (fn: () => void) => (handlers.hide = fn as never),
    show: () => {},
    hide: () => handlers.hide?.(),
    dispose: () => {},
  };
  return {
    pick,
    handlers,
    module: {
      window: { createQuickPick: () => pick },
      ThemeIcon: class {
        constructor(readonly id: string) {}
      },
      QuickPickItemKind: { Separator: -1 },
    },
  };
});

vi.mock('vscode', () => quick.module);

import { manageStations } from '../src/sessionPanel/radioStations';
import type { PopularCache } from '../src/sessionPanel/radioStations';
import { RadioControl } from '../src/sessionPanel/radioControl';
import { POPULAR_GENRES } from '../src/radio';

type Pending = { url: string; init: RequestInit; resolve: (rows: unknown) => void; fail: () => void };
let pending: Pending[] = [];

const row = (id: string) => ({
  stationuuid: id,
  name: 'Found ' + id,
  url_resolved: `https://${id}.example/live.mp3`,
  codec: 'MP3',
  lastcheckok: 1,
  clickcount: 1,
});

beforeEach(() => {
  vi.useFakeTimers();
  pending = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(
      (url: string, init: { signal: AbortSignal }) =>
        new Promise((resolve, reject) => {
          init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
          pending.push({
            url,
            init,
            resolve: (rows) => resolve({ ok: true, json: async () => rows }),
            fail: () => resolve({ ok: false, status: 503, json: async () => null }),
          });
        })
    )
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function open(saved: Array<{ id: string; name: string; url: string }> = [], cache: PopularCache = {}) {
  const radio = new RadioControl<string>({
    load: () => ({ on: true, current: 0, stations: saved }),
    save: () => {},
    panels: () => ['A'],
    post: () => {},
    manage: () => {},
  });
  manageStations(radio, 'A', 'Chatty/test', cache);
  return radio;
}

const type = async (value: string) => {
  quick.handlers.change(value as never);
  await vi.advanceTimersByTimeAsync(300);
};

describe('the station list', () => {
  it('shows no error for a search abandoned for a newer one', async () => {
    open();
    await type('lofi');
    expect(pending.length).toBeGreaterThan(0);
    await type('jazz');
    await vi.advanceTimersByTimeAsync(0);
    expect(quick.pick.items.map((item) => item.label).join(' ')).not.toContain('Could not reach');
  });

  it('shows no error when the search is cleared while one is running', async () => {
    open();
    await type('lofi');
    quick.handlers.change('' as never);
    await vi.advanceTimersByTimeAsync(0);
    expect(quick.pick.items.map((item) => item.label).join(' ')).not.toContain('Could not reach');
  });

  it('puts the results first while searching, so Enter takes a result', async () => {
    open([{ id: 'saved', name: 'Saved FM', url: 'https://saved.example/live.mp3' }]);
    await type('jazz');
    for (const request of pending) {
      request.resolve([row('one'), row('two')]);
    }
    await vi.advanceTimersByTimeAsync(0);
    const first = quick.pick.items.find((item) => item.kind !== -1);
    expect(first?.station?.id).toBe('one');
  });
});

async function found(radio: ReturnType<typeof open>) {
  await type('jazz');
  for (const request of pending) {
    request.resolve([row('one'), row('two')]);
  }
  await vi.advanceTimersByTimeAsync(0);
  return radio;
}

const item = (id: string) => quick.pick.items.find((entry) => entry.station?.id === id && !entry.saved)!;
const press = (id: string) => {
  const entry = item(id);
  quick.handlers.button({ item: entry, button: entry.buttons![0] } as never);
};

describe('listening before adding', () => {
  it('offers a listen button on every station found', async () => {
    await found(open());
    expect(item('one').buttons?.[0].tooltip).toBe('Listen');
    expect(item('two').buttons?.[0].tooltip).toBe('Listen');
  });

  it('plays a found station without adding it', async () => {
    const radio = await found(open());
    press('one');
    expect(radio.state.preview?.station.id).toBe('one');
    expect(radio.state.stations).toHaveLength(0);
    expect(item('one').buttons?.[0].tooltip).toBe('Stop listening');
  });

  it('stops listening from the same button', async () => {
    const radio = await found(open());
    press('one');
    press('one');
    expect(radio.state.preview).toBeUndefined();
    expect(item('one').buttons?.[0].tooltip).toBe('Listen');
  });

  it('stops when the list closes without a pick', async () => {
    const radio = await found(open());
    press('two');
    quick.handlers.hide();
    expect(radio.state.preview).toBeUndefined();
  });

  it('keeps it playing when the station listened to is then added', async () => {
    const radio = await found(open());
    press('one');
    quick.pick.selectedItems = [item('one')];
    quick.handlers.accept();
    expect(radio.state.preview).toBeUndefined();
    expect(radio.state.stations.map((s) => s.id)).toEqual(['one']);
    expect(radio.state.playing).toBe(true);
  });
});

/** The genre requests, one per POPULAR_GENRES entry, are the ones that ask by name with is_https. */
const popularRequests = () => pending.filter((request) => request.url.includes('is_https=true'));

async function answerPopular() {
  for (const request of popularRequests()) {
    const term = new URL(request.url).searchParams.get('name');
    request.resolve([{ ...row(term + '1'), name: term + ' one' }, { ...row(term + '2'), name: term + ' two' }]);
  }
  await vi.advanceTimersByTimeAsync(0);
}

const labels = () => quick.pick.items.map((entry) => entry.label);

describe('popular stations before anything is typed', () => {
  it('shows a few genres with stations to listen to', async () => {
    open();
    expect(popularRequests()).toHaveLength(12);
    await answerPopular();
    expect(labels()).toEqual(expect.arrayContaining(POPULAR_GENRES.map((genre) => genre.label)));
    const first = quick.pick.items.find((entry) => entry.station?.id === 'lofi1');
    expect(first?.buttons?.[0].tooltip).toBe('Listen');
  });

  it('asks the directory once per window, not every time the list opens', async () => {
    const cache: PopularCache = {};
    open([], cache);
    await answerPopular();
    pending = [];
    open([], cache);
    expect(popularRequests()).toHaveLength(0);
    expect(labels()).toContain('Lo-fi');
  });

  it('steps aside while searching and comes back when the box is cleared', async () => {
    open();
    await answerPopular();
    await type('jazz');
    expect(labels()).not.toContain('Lo-fi');
    const before = popularRequests().length;
    await type('');
    expect(labels()).toContain('Lo-fi');
    expect(popularRequests()).toHaveLength(before);
  });

  it('keeps your own stations above them', async () => {
    open([{ id: 'saved', name: 'Saved FM', url: 'https://saved.example/live.mp3' }]);
    await answerPopular();
    expect(labels().indexOf('Your stations')).toBeLessThan(labels().indexOf('Lo-fi'));
  });
});

describe('the buttons on a station found', () => {
  it('keeps the list where it is when a station is played or paused', async () => {
    await found(open());
    expect(quick.pick.keepScrollPosition).toBe(true);
    press('two');
    expect((quick.pick.activeItems[0] as { station?: { id: string } }).station?.id).toBe('two');
    press('two');
    expect((quick.pick.activeItems[0] as { station?: { id: string } }).station?.id).toBe('two');
  });

  it('adds the station with +, the same as picking it', async () => {
    const radio = await found(open());
    const entry = item('two');
    expect(entry.buttons?.[1].tooltip).toBe('Add to your stations');
    quick.handlers.button({ item: entry, button: entry.buttons![1] } as never);
    expect(radio.state.stations.map((s) => s.id)).toEqual(['two']);
    expect(radio.state.playing).toBe(true);
  });

  it('offers no + on a station already saved', async () => {
    open([{ id: 'saved', name: 'Saved FM', url: 'https://saved.example/live.mp3' }]);
    const saved = quick.pick.items.find((entry) => entry.saved);
    expect(saved?.buttons?.map((b) => b.tooltip)).toEqual(['Remove this station']);
  });
});

describe('asking the directory', () => {
  it('refuses to follow a redirect anywhere', () => {
    open();
    expect(pending.length).toBeGreaterThan(0);
    for (const request of pending) {
      expect(request.init.redirect).toBe('error');
    }
  });

  it('tries the other server when the first one hangs', async () => {
    open();
    const first = pending.length;
    expect(pending.every((request) => request.url.startsWith('https://de1.'))).toBe(true);
    await vi.advanceTimersByTimeAsync(4500);
    const later = pending.slice(first);
    expect(later.length).toBeGreaterThan(0);
    expect(later.every((request) => request.url.startsWith('https://all.api.'))).toBe(true);
  });
});

describe('popular stations when one genre fails', () => {
  it('shows the genres that answered, without asking again', async () => {
    open();
    const requests = popularRequests();
    requests[requests.length - 1].fail();
    for (const request of requests.slice(0, -1)) {
      const term = new URL(request.url).searchParams.get('name');
      request.resolve([{ ...row(term + '1'), name: term + ' one' }]);
    }
    await vi.advanceTimersByTimeAsync(0);
    expect(labels()).toContain('Lo-fi');
    expect(labels().join(' ')).not.toContain('Could not load');
    expect(pending.filter((request) => request.url.startsWith('https://all.api.'))).toHaveLength(0);
  });
});
