import { describe, it, expect, vi } from 'vitest';
import { RadioControl } from '../src/sessionPanel/radioControl';
import type { RadioState, RadioStation, RadioView } from '../src/radio';

const alpha: RadioStation = { id: 'a', name: 'Alpha', url: 'https://a.example/live.mp3' };
const bravo: RadioStation = { id: 'b', name: 'Bravo', url: 'https://b.example/live.mp3' };

/** Two tabs, a store and a record of what each tab was last told. */
function setup(stored: unknown = { on: true, current: 0, stations: [alpha, bravo] }) {
  let open = ['A', 'B'];
  const told = new Map<string, RadioView>();
  const host = {
    load: () => stored,
    save: vi.fn((_s: RadioState) => {}),
    panels: () => open,
    post: vi.fn((tab: string, view: RadioView) => told.set(tab, view)),
    manage: vi.fn((_from: string) => {}),
  };
  const radio = new RadioControl<string>(host);
  return { radio, host, told, close: (tab: string) => { open = open.filter((t) => t !== tab); radio.closed(tab); } };
}

describe('RadioControl', () => {
  it('starts as it was stored, paused, and tells a tab when it opens', () => {
    const { radio, told } = setup();
    radio.opened('A');
    expect(told.get('A')).toMatchObject({ on: true, playing: false, count: 2, playsHere: false });
  });

  it('makes the tab where Play was pressed the one that plays', () => {
    const { radio, told } = setup();
    radio.act('B', 'play');
    expect(told.get('B')).toMatchObject({ playing: true, playsHere: true });
    expect(told.get('A')).toMatchObject({ playing: true, playsHere: false });
  });

  it('keeps the sound where it is when another tab presses Next', () => {
    const { radio, told } = setup();
    radio.act('B', 'play');
    radio.act('A', 'next');
    expect(told.get('B')).toMatchObject({ playsHere: true, index: 1 });
    expect(told.get('A')).toMatchObject({ playsHere: false, index: 1 });
  });

  it('hands the sound to another tab when the playing one closes', () => {
    const { radio, told, close } = setup();
    radio.act('B', 'play');
    close('B');
    expect(told.get('A')).toMatchObject({ playing: true, playsHere: true });
  });

  it('stops when the playing tab closes and no other is open', () => {
    const { radio, close } = setup();
    radio.act('A', 'play');
    close('B');
    close('A');
    expect(radio.state.playing).toBe(false);
  });

  it('says which station failed, and only believes the tab that plays it', () => {
    const { radio, told } = setup();
    radio.act('B', 'play');
    radio.failed('A', alpha.url);
    expect(radio.state.playing).toBe(true);
    radio.failed('B', 'https://some.other/stream');
    expect(radio.state.playing).toBe(true);
    radio.failed('B', alpha.url);
    expect(told.get('A')).toMatchObject({ playing: false, failed: 'Could not play Alpha' });
  });

  it('switching off stops the music and is remembered', () => {
    const { radio, host } = setup();
    radio.act('A', 'play');
    radio.act('A', 'toggle');
    expect(radio.state).toMatchObject({ on: false, playing: false });
    expect(host.save).toHaveBeenLastCalledWith(expect.objectContaining({ on: false }));
  });

  it('saves once and tells every tab once per change', () => {
    const { radio, host } = setup();
    radio.act('A', 'next');
    expect(host.save).toHaveBeenCalledTimes(1);
    expect(host.post).toHaveBeenCalledTimes(2);
  });

  it('opens the station list instead of playing nothing', () => {
    const { radio, host } = setup({ on: true, current: 0, stations: [] });
    radio.act('A', 'play');
    expect(host.manage).toHaveBeenCalledWith('A');
    expect(radio.state.playing).toBe(false);
  });

  it('plays a station picked in the search from the tab that searched', () => {
    const { radio, told } = setup({ on: true, current: 0, stations: [] });
    radio.add(alpha, 'B');
    expect(told.get('B')).toMatchObject({ playing: true, playsHere: true, station: { name: 'Alpha' } });
  });

  it('mutes while any tab dictates, and only then', () => {
    const { radio, told, close } = setup();
    radio.act('A', 'play');
    radio.dictation('B', true);
    expect(told.get('A')?.muted).toBe(true);
    radio.dictation('B', true);
    radio.dictation('A', true);
    radio.dictation('A', false);
    expect(told.get('A')?.muted).toBe(true);
    close('B');
    expect(told.get('A')?.muted).toBeUndefined();
  });

  it('moves the sound to the tab where Play was pressed, which is the one that had the click', () => {
    const { radio, told } = setup();
    radio.act('A', 'play');
    radio.act('A', 'pause');
    radio.act('B', 'play');
    expect(told.get('B')).toMatchObject({ playing: true, playsHere: true });
    expect(told.get('A')).toMatchObject({ playsHere: false });
  });

  it('pauses and asks for Play when the tab may not start the sound without a click', () => {
    const { radio, told } = setup();
    radio.act('A', 'play');
    radio.failed('A', alpha.url, true);
    expect(told.get('B')).toMatchObject({ playing: false, failed: 'Press Play to listen to Alpha' });
  });

  it('saves only when the list, the switch or the place in the list changed', () => {
    const { radio, host } = setup();
    radio.act('A', 'play');
    host.save.mockClear();
    radio.dictation('A', true);
    radio.failed('A', alpha.url);
    radio.act('A', 'pause');
    expect(host.save).not.toHaveBeenCalled();
  });

  it('does not throw away what another window saved', () => {
    const store: { value: unknown } = { value: { on: true, current: 0, stations: [alpha] } };
    const windowHost = () => ({
      load: () => store.value,
      save: (s: RadioState) => {
        store.value = { on: s.on, current: s.current, stations: s.stations };
      },
      panels: () => ['A'],
      post: () => {},
      manage: () => {},
    });
    const first = new RadioControl<string>(windowHost());
    const second = new RadioControl<string>(windowHost());
    first.add(bravo, 'A');
    second.dictation('A', true);
    second.add({ id: 'c', name: 'Charlie', url: 'https://c.example/live.mp3' }, 'A');
    expect((store.value as RadioState).stations.map((s) => s.id)).toEqual(['a', 'b', 'c']);
  });

  it('previews a found station in the tab that searched, and keeps it out of the list', () => {
    const { radio, told, host } = setup();
    radio.act('A', 'play');
    host.save.mockClear();
    const found = { id: 'f', name: 'Found FM', url: 'https://f.example/live.mp3' };
    radio.preview(found, 'B');
    expect(told.get('B')).toMatchObject({ playsHere: true, playing: true, preview: true, station: { name: 'Found FM' } });
    expect(host.save).not.toHaveBeenCalled();
    radio.stopPreview();
    expect(told.get('B')).toMatchObject({ playing: true, station: { name: 'Alpha' } });
    expect(told.get('B')?.preview).toBeUndefined();
  });

  it('stops the preview, and plays nothing, when Pause is pressed during it', () => {
    const { radio } = setup();
    radio.act('A', 'play');
    radio.preview({ id: 'f', name: 'Found FM', url: 'https://f.example/live.mp3' }, 'A');
    radio.act('A', 'pause');
    expect(radio.state).toMatchObject({ playing: false });
    expect(radio.state.preview).toBeUndefined();
  });

  it('says which preview failed', () => {
    const { radio, told } = setup();
    const found = { id: 'f', name: 'Found FM', url: 'https://f.example/live.mp3' };
    radio.preview(found, 'A');
    radio.failed('A', found.url);
    expect(told.get('A')).toMatchObject({ playing: false, failed: 'Could not play Found FM' });
    expect(told.get('A')?.preview).toBeUndefined();
  });

  it('switches off in this window even after another window switched off', () => {
    const store: { value: unknown } = { value: { on: true, current: 0, stations: [alpha, bravo] } };
    const told = new Map<string, RadioView>();
    const windowHost = (tab: string) => ({
      load: () => store.value,
      save: (s: RadioState) => {
        store.value = { on: s.on, current: s.current, stations: s.stations };
      },
      panels: () => [tab],
      post: (t: string, v: RadioView) => told.set(t, v),
      manage: () => {},
    });
    const a = new RadioControl<string>(windowHost('A'));
    const b = new RadioControl<string>(windowHost('B'));
    a.act('A', 'play');
    b.act('B', 'toggle');
    a.act('A', 'next');
    expect(told.get('A')).toMatchObject({ on: true, playing: true });
    a.act('A', 'toggle');
    expect(told.get('A')).toMatchObject({ on: false, playing: false });
  });

  it('hands a preview on when the tab playing it closes', () => {
    const { radio, told, close } = setup();
    radio.preview({ id: 'f', name: 'Found FM', url: 'https://f.example/live.mp3' }, 'A');
    close('A');
    expect(told.get('B')).toMatchObject({ playsHere: true, preview: true });
  });

  it('plays a picked station in the tab that searched, even when another tab had the sound', () => {
    const { radio, told } = setup();
    radio.act('A', 'play');
    radio.add({ id: 'c', name: 'Charlie', url: 'https://c.example/live.mp3' }, 'B');
    expect(told.get('B')).toMatchObject({ playsHere: true, station: { name: 'Charlie' } });
  });

  it('removes the station on the strip and plays the next one', () => {
    const { radio, told } = setup();
    radio.act('A', 'play');
    radio.act('B', 'remove', alpha.url);
    expect(radio.state.stations.map((s) => s.id)).toEqual(['b']);
    expect(told.get('A')).toMatchObject({ playing: true, station: { name: 'Bravo' } });
  });

  it('removes the station the pressing tab showed, even after another window moved on', () => {
    const store: { value: unknown } = { value: { on: true, current: 0, stations: [alpha, bravo] } };
    const host = () => ({
      load: () => store.value,
      save: (s: { on: boolean; current: number; stations: RadioStation[] }) => {
        store.value = s;
      },
      panels: () => ['T'],
      post: () => {},
      manage: () => {},
    });
    const first = new RadioControl<string>(host());
    const second = new RadioControl<string>(host());
    first.act('T', 'play');
    second.act('T', 'next');
    first.act('T', 'remove', alpha.url);
    expect((store.value as RadioState).stations.map((s) => s.id)).toEqual(['b']);
  });

  it('plays the next station when Next is pressed during a preview', () => {
    const { radio, told } = setup();
    radio.preview({ id: 'f', name: 'Found FM', url: 'https://f.example/live.mp3' }, 'A');
    radio.act('A', 'next');
    expect(told.get('A')).toMatchObject({ playing: true, playsHere: true, station: { name: 'Bravo' } });
  });

  it('hands the sound to the tab looked at most recently when the playing one closes', () => {
    let open = ['oldest', 'recent', 'player'];
    const told = new Map<string, RadioView>();
    const radio = new RadioControl<string>({
      load: () => ({ on: true, current: 0, stations: [alpha] }),
      save: () => {},
      panels: () => open,
      post: (tab, view) => told.set(tab, view),
      manage: () => {},
    });
    radio.act('player', 'play');
    open = ['oldest', 'recent'];
    radio.closed('player');
    expect(told.get('recent')?.playsHere).toBe(true);
    expect(told.get('oldest')?.playsHere).toBe(false);
  });

  it('marks a failure that names a station other than the one shown, so Remove is not offered for it', () => {
    const { radio, told } = setup();
    const found = { id: 'f', name: 'Found FM', url: 'https://f.example/live.mp3' };
    radio.preview(found, 'A');
    radio.failed('A', found.url);
    expect(told.get('A')).toMatchObject({ station: { name: 'Alpha' }, failed: 'Could not play Found FM', failedElsewhere: true });
  });

  it('does not mark a failure of the station shown', () => {
    const { radio, told } = setup();
    radio.act('A', 'play');
    radio.failed('A', alpha.url);
    expect(told.get('A')?.failedElsewhere).toBeUndefined();
  });

  it('tells nobody anything when the dictation state did not change', () => {
    const { radio, host } = setup();
    radio.dictation('A', false);
    expect(host.post).not.toHaveBeenCalled();
  });
});
