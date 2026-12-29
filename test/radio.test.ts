import { describe, it, expect } from 'vitest';
import {
  POPULAR_GENRES,
  RADIO_OFF,
  addStation,
  popularByGenre,
  popularUrls,
  endPreview,
  isSounding,
  startPreview,
  nextStation,
  pickPlayer,
  radioView,
  removeStation,
  restoreRadio,
  searchUrls,
  stationsFromSearch,
} from '../src/radio';
import type { RadioState, RadioStation } from '../src/radio';

const a: RadioStation = { id: 'a', name: 'Alpha', url: 'https://a.example/live.mp3' };
const b: RadioStation = { id: 'b', name: 'Bravo', url: 'https://b.example/live.mp3' };
const c: RadioStation = { id: 'c', name: 'Charlie', url: 'https://c.example/live.mp3' };
const with3 = (current: number, playing = true): RadioState => ({
  on: true,
  playing,
  current,
  stations: [a, b, c],
});

describe('nextStation', () => {
  it('goes round the list', () => {
    expect(nextStation(with3(0)).current).toBe(1);
    expect(nextStation(with3(1)).current).toBe(2);
    expect(nextStation(with3(2)).current).toBe(0);
  });
});

describe('addStation', () => {
  it('makes the new station current and plays it', () => {
    const s = addStation({ ...RADIO_OFF, on: true, stations: [a] }, b);
    expect(s.stations).toEqual([a, b]);
    expect(s.current).toBe(1);
    expect(s.playing).toBe(true);
  });

  it('keeps one copy of a station added twice, and switches to it', () => {
    const s = addStation(with3(2, false), { ...a, id: 'other-id' });
    expect(s.stations).toHaveLength(3);
    expect(s.current).toBe(0);
  });

  it('clears an earlier failure', () => {
    expect(addStation({ ...with3(0, false), failed: 'Could not play Alpha' }, b).failed).toBeUndefined();
  });
});

describe('removeStation', () => {
  it('keeps the same station current when one before it goes', () => {
    const s = removeStation(with3(2), 'a');
    expect(s.stations).toEqual([b, c]);
    expect(s.current).toBe(1);
  });

  it('moves to the next one when the current one goes', () => {
    expect(removeStation(with3(1), 'b').current).toBe(1);
    expect(removeStation(with3(2), 'c').current).toBe(0);
  });

  it('keeps a preview when the last station goes', () => {
    const found: RadioStation = { id: 'f', name: 'Found FM', url: 'https://f.example/live.mp3' };
    const s = removeStation(startPreview({ ...RADIO_OFF, on: true, playing: true, stations: [a] }, found), 'a');
    expect(s.preview?.station.id).toBe('f');
  });

  it('stops when the last station goes', () => {
    const s = removeStation({ ...RADIO_OFF, on: true, playing: true, stations: [a] }, 'a');
    expect(s).toMatchObject({ playing: false, current: 0, stations: [] });
  });
});

describe('restoreRadio', () => {
  it('comes back with the list and the switch, but paused', () => {
    expect(restoreRadio({ on: true, playing: true, current: 9, stations: [a] })).toEqual({
      on: true,
      playing: false,
      current: 0,
      stations: [a],
    });
  });

  it('starts off from anything it does not recognise', () => {
    expect(restoreRadio('junk')).toEqual(RADIO_OFF);
    expect(restoreRadio(undefined)).toEqual(RADIO_OFF);
  });

  it('holds a stored station to the same rules as one found in the search', () => {
    const s = restoreRadio({
      on: true,
      current: 0,
      stations: [
        a,
        { id: 'lan', name: 'LAN', url: 'https://192.168.1.10/x.mp3' },
        { id: 'soma', name: 'Soma', url: 'https://ice1.somafm.com/x' },
      ],
    });
    expect(s.stations).toEqual([a]);
  });

  it('drops a stored station that is not a usable one', () => {
    const s = restoreRadio({ on: true, current: 0, stations: [a, { id: 'x', name: 'X', url: 'http://plain.example/' }, 42] });
    expect(s.stations).toEqual([a]);
  });
});

describe('searchUrls', () => {
  it('asks by name and by tag, MP3 only, most played first', () => {
    const [byName, byTag] = searchUrls('lo fi');
    expect(byName).toBe(
      'https://de1.api.radio-browser.info/json/stations/search?name=lo%20fi&codec=MP3&hidebroken=true&is_https=true&order=clickcount&reverse=true&limit=100'
    );
    expect(byTag).toContain('/json/stations/search?tag=lo%20fi&codec=MP3');
  });
});

describe('popular stations by genre', () => {
  const row = (id: string, name: string, clickcount = 1) => ({
    stationuuid: id,
    name,
    url_resolved: `https://${id}.example/live.mp3`,
    codec: 'MP3',
    lastcheckok: 1,
    clickcount,
  });

  it('asks for the most played stations named after each genre', () => {
    expect(POPULAR_GENRES.map((genre) => genre.label)).toEqual([
      'Lo-fi', 'Jazz', 'Classical', 'Ambient', 'Chillout', 'Electronic',
      'Synthwave', 'Piano', 'Rock', 'Blues', '80s', 'Soundtrack',
    ]);
    const urls = popularUrls();
    expect(urls).toHaveLength(12);
    expect(urls[0]).toBe(
      'https://de1.api.radio-browser.info/json/stations/search?name=lofi&codec=MP3&hidebroken=true&is_https=true&order=clickcount&reverse=true&limit=60'
    );
  });

  it('keeps ten per genre, most played first', () => {
    const lofi = Array.from({ length: 14 }, (_, i) => row('l' + i, 'Lofi ' + i, 100 - i));
    const [group] = popularByGenre([lofi]);
    expect(group.label).toBe('Lo-fi');
    expect(group.stations.map((s) => s.id)).toEqual(['l0', 'l1', 'l2', 'l3', 'l4', 'l5', 'l6', 'l7', 'l8', 'l9']);
  });

  it('keeps ordinary names a symbol-and-number rule would wrongly drop', () => {
    const names = ['Radio Top 40 Weimar', 'Top 40 Rock', '♫ Lofi Radio', '🎷 Smooth Jazz', '¡Que Buena! Rock', '«Радио Джаз»', '"Jazz" Radio', "'80s Hits"];
    const groups = popularByGenre([names.map((name, i) => row('n' + i, name, 100 - i))]);
    expect(groups[0].stations.map((s) => s.name)).toEqual(names.slice(0, 8));
  });

  it('sees chart spam through invisible characters and fullwidth commas', () => {
    const groups = popularByGenre([
      [
        row('filler', '\u3164# Example Hits', 90),
        row('zw', 'Club T\u200BOP 100 Charts', 80),
        row('full', 'Lofi，Chill，Study，Hip Hop', 70),
        row('ok', 'Lofi Cafe', 1),
      ],
    ]);
    expect(groups[0].stations.map((s) => s.id)).toEqual(['ok']);
  });

  it('leaves out chart spam: names opening with symbols, and TOP 100 lists', () => {
    const groups = popularByGenre([
      [
        row('hash', '# Example Hits 70s 80s 90s', 90),
        row('star', '* TOP 100 CLUB CHARTS * | DJ Mix', 80),
        row('dash', '-- PLEASE LISTEN --', 70),
        row('under', '__EXAMPLE OLDIES__', 60),
        row('top', 'TOP 200 DJ Charts - Just Music', 50),
        row('bracket', '[laut.fm] lofi', 40),
        row('digit', '100% Acid Jazz', 30),
      ],
    ]);
    expect(groups[0].stations.map((s) => s.id)).toEqual(['bracket', 'digit']);
  });

  it('shows a station under the first genre it turns up in, and not again', () => {
    const both = row('both', 'Smooth Jazz Chill', 50);
    const groups = popularByGenre([[], [both], [], [], [both, row('c', 'Chill Only')], []]);
    expect(groups.map((g) => [g.label, g.stations.map((s) => s.id)])).toEqual([
      ['Jazz', ['both']],
      ['Chillout', ['c']],
    ]);
  });

  it('leaves out names stuffed with keywords', () => {
    const groups = popularByGenre([
      [
        row('stuffed', 'LO-FI Radio - Lofi, Chill, Study, Hip Hop', 90),
        row('pipes', '#CLUB CHARTS -> TOP 100 || IMMER AKTUELL', 80),
        row('plain', 'Lofi Cafe', 1),
      ],
    ]);
    expect(groups[0].stations.map((s) => s.id)).toEqual(['plain']);
  });

  it('drops a genre with nothing playable, and survives an answer that is not a list', () => {
    expect(popularByGenre([{ error: 'down' }, [row('j', 'Jazz FM')]]).map((g) => g.label)).toEqual(['Jazz']);
  });
});

describe('stationsFromSearch', () => {
  const row = (over: Record<string, unknown>) => ({
    stationuuid: 'u1',
    name: 'Lofi',
    url_resolved: 'https://lofi.example/radio.mp3',
    codec: 'MP3',
    bitrate: 128,
    countrycode: 'DE',
    lastcheckok: 1,
    clickcount: 10,
    ...over,
  });

  it('keeps only working HTTPS MP3 streams', () => {
    const found = stationsFromSearch([
      row({ stationuuid: 'ok' }),
      row({ stationuuid: 'http', url_resolved: 'http://plain.example/radio.mp3' }),
      row({ stationuuid: 'aac', codec: 'AAC', url_resolved: 'https://aac.example/x' }),
      row({ stationuuid: 'dead', lastcheckok: 0, url_resolved: 'https://dead.example/x' }),
    ]);
    expect(found.map((s) => s.id)).toEqual(['ok']);
    expect(found[0]).toEqual({ id: 'ok', name: 'Lofi', url: 'https://lofi.example/radio.mp3', bitrate: 128, country: 'DE' });
  });

  it('draws a station name as plain text: no icon syntax, no bidi controls', () => {
    const [found] = stationsFromSearch([row({ name: '$(verified-filled) BBC \u202EJazz', countrycode: 'GB' })]);
    expect(found.name).toBe('(verified-filled) BBC Jazz');
  });

  it('does not let a doubled dollar bring the icon syntax back', () => {
    const [found] = stationsFromSearch([row({ name: 'Lofi $$(verified-filled) Official' })]);
    expect(found.name).toBe('Lofi (verified-filled) Official');
  });

  it('drops invisible characters from a name, keeping the joiners words need', () => {
    const [found] = stationsFromSearch([row({ name: '\u200BJazz\u2060 FM \u0645\u06CC\u200C\u062E' })]);
    expect(found.name).toBe('Jazz FM \u0645\u06CC\u200C\u062E');
  });

  it('keeps a country only when it is a two-letter code', () => {
    const [found] = stationsFromSearch([row({ countrycode: '$(warning) XX' })]);
    expect(found).not.toHaveProperty('country');
  });

  it('leaves out SomaFM, which refuses third-party players', () => {
    const found = stationsFromSearch([
      row({ stationuuid: 'soma', url_resolved: 'https://ice1.somafm.com/groovesalad-128-mp3' }),
      row({ stationuuid: 'soma2', url_resolved: 'https://somafm.com/x.mp3' }),
      row({ stationuuid: 'lookalike', url_resolved: 'https://notsomafm.com/x.mp3' }),
    ]);
    expect(found.map((s) => s.id)).toEqual(['lookalike']);
  });

  it('merges the two answers, once each, most played first', () => {
    const found = stationsFromSearch(
      [row({ stationuuid: 'x', url_resolved: 'https://x.example/a', clickcount: 5 })],
      [
        row({ stationuuid: 'y', url_resolved: 'https://y.example/a', clickcount: 50 }),
        row({ stationuuid: 'x2', url_resolved: 'https://x.example/a', clickcount: 5 }),
      ]
    );
    expect(found.map((s) => s.id)).toEqual(['y', 'x']);
  });

  it('leaves out anything that is not a public HTTPS address', () => {
    const urls = [
      'https://192.168.1.10/stream.mp3',
      'https://10.0.0.5/stream.mp3',
      'https://[::1]/stream.mp3',
      'https://localhost/stream.mp3',
      'https://printer.local/stream.mp3',
      'https://user:secret@radio.example/stream.mp3',
      'https://intranet/stream.mp3',
      'https://localhost./stream.mp3',
      'https://printer.local./stream.mp3',
      'https://2130706433/stream.mp3',
      'https://0x7f.1/stream.mp3',
      'https://router.home.arpa/stream.mp3',
      'https://nas.lan/stream.mp3',
      'https://fritz.box/stream.mp3',
      'https://media.home/stream.mp3',
      'https://files.corp/stream.mp3',
      'https://wiki.intranet/stream.mp3',
      'https://srv.localdomain/stream.mp3',
      'https://x.private/stream.mp3',
      'https://radio.example/' + 'x'.repeat(2100),
    ];
    const found = stationsFromSearch(urls.map((url, i) => row({ stationuuid: 'bad' + i, url_resolved: url })));
    expect(found).toEqual([]);
  });

  it('keeps up to a hundred stations from a search', () => {
    const many = Array.from({ length: 150 }, (_, i) =>
      row({ stationuuid: 's' + i, name: 'Station ' + i, url_resolved: `https://s${i}.example/live.mp3`, clickcount: 1000 - i })
    );
    expect(stationsFromSearch(many)).toHaveLength(100);
  });

  it('ignores an answer that is not a list', () => {
    expect(stationsFromSearch({ error: 'down' }, null)).toEqual([]);
  });
});

describe('pickPlayer', () => {
  it('takes the first preferred tab that is still open', () => {
    expect(pickPlayer(['a', 'b'], 'b', 'a')).toBe('b');
    expect(pickPlayer(['a', 'b'], 'c', 'a')).toBe('a');
  });

  it('falls back to the tab looked at most recently, the likeliest to have had a click', () => {
    expect(pickPlayer(['oldest', 'middle', 'newest'], 'gone')).toBe('newest');
    expect(pickPlayer([], 'a')).toBeUndefined();
  });
});

describe('previewing a station before adding it', () => {
  const found: RadioStation = { id: 'f', name: 'Found FM', url: 'https://f.example/live.mp3' };

  it('plays the found station without adding it', () => {
    const s = startPreview(with3(0, false), found);
    expect(s.stations).toHaveLength(3);
    expect(radioView(s, true)).toMatchObject({ playing: true, preview: true, station: { name: 'Found FM', url: found.url } });
  });

  it('goes back to the station that was playing when the preview ends', () => {
    const s = endPreview(startPreview(with3(1, true), found));
    expect(s.preview).toBeUndefined();
    expect(radioView(s, true)).toMatchObject({ playing: true, station: { name: 'Bravo' } });
  });

  it('stays quiet afterwards when nothing was playing before', () => {
    expect(endPreview(startPreview(with3(1, false), found)).playing).toBe(false);
  });

  it('remembers what was playing before the FIRST preview, not the previous one', () => {
    const second = startPreview(startPreview(with3(0, true), found), { ...found, id: 'g', url: 'https://g.example/x.mp3' });
    expect(endPreview(second).playing).toBe(true);
  });

  it('ends when the station is added, which then plays', () => {
    const s = addStation(startPreview(with3(0, false), found), found);
    expect(s.preview).toBeUndefined();
    expect(radioView(s, true)).toMatchObject({ playing: true, station: { name: 'Found FM' } });
  });

  it('is never brought back by a reload', () => {
    expect(restoreRadio(startPreview(with3(0, true), found))).not.toHaveProperty('preview');
  });
});

describe('muting for dictation', () => {
  it('is said by the view, from what the window knows, and never stored', () => {
    expect(radioView(with3(0), true, true).muted).toBe(true);
    expect(radioView(with3(0), true).muted).toBeUndefined();
    expect(with3(0)).not.toHaveProperty('ducked');
  });
});

describe('isSounding', () => {
  it('is true while a station plays or a preview does', () => {
    const found: RadioStation = { id: 'f', name: 'Found FM', url: 'https://f.example/live.mp3' };
    expect(isSounding(with3(0, true))).toBe(true);
    expect(isSounding(with3(0, false))).toBe(false);
    expect(isSounding(startPreview(with3(0, false), found))).toBe(true);
  });
});

describe('radioView', () => {
  it('says what to draw, and where the sound comes from', () => {
    expect(radioView(with3(1), true)).toEqual({
      on: true,
      playing: true,
      station: { name: 'Bravo', url: b.url },
      index: 1,
      count: 3,
      playsHere: true,
    });
  });

  it('names no station when there are none', () => {
    expect(radioView({ ...RADIO_OFF, on: true }, false).station).toBeUndefined();
  });
});
