/**
 * The radio: a strip above the message box that plays the user's own
 * stations, one tab of the window playing and every tab showing it.
 *
 * Nothing here imports `vscode`, so the decisions are checkable: the list
 * and where it is in it, what a directory search answer becomes, and the
 * order in which tabs are tried for the sound (`pickPlayer`; which tab is
 * PREFERRED is `RadioControl`'s call).
 *
 * The stations are the USER's, found by searching the open Radio Browser
 * directory from inside Chatty - Chatty is a player and hands out no station
 * of its own. Two rules come from measurement rather than taste:
 *
 * - HTTPS only. The panel is a secure page and cannot load a plain-http
 *   stream; 5 of the 12 most played "lofi" MP3 stations were plain http
 *   (measured 2026-11-25).
 * - MP3 only. Measured 2026-11-26 in VS Code 1.148's own webview: MP3
 *   answers canPlayType "probably" and three MP3 streams loaded and decoded;
 *   every AAC form (audio/aac, aacp, mp4a.40.2, mp4a.40.5) answers "" and
 *   six AAC/AAC+ streams never left readyState 0. VS Code ships a cut-down
 *   ffmpeg, so only a run settles it - re-run it after a VS Code update before
 *   widening this.
 *
 * SomaFM is left out of every answer: its terms (2026-09-04) refuse
 * third-party clients outright, "even noncommercial ones".
 */

import { withoutBidiControls } from './filePaths';
import { withoutInvisible } from './replyQuote';

/** What a tab's buttons ask of the window's radio. */
export type RadioAction = 'toggle' | 'play' | 'pause' | 'next' | 'manage' | 'remove';

export type RadioStation = {
  /** Radio Browser's `stationuuid`. */
  id: string;
  name: string;
  /** The stream itself, always https. */
  url: string;
  bitrate?: number;
  country?: string;
};

export type RadioState = {
  /** The Settings switch: whether the strip is there at all. */
  on: boolean;
  playing: boolean;
  /** Index into `stations`; 0 when there are none. */
  current: number;
  stations: RadioStation[];
  /**
   * Why a station stopped, said on the strip - and which station, by url: a
   * preview that fails leaves the strip showing a saved station, and the
   * strip must not offer to remove that one for the other's failure.
   */
  failed?: { text: string; url: string };
  /**
   * A station from the search, heard before it is added. Not in `stations`
   * and never stored; `resume` is whether the user's own station was
   * playing when the first preview began, to go back to when it ends.
   */
  preview?: { station: RadioStation; resume: boolean };
};

/** What one tab is told: the shared state, and whether the sound is its own. */
export type RadioView = {
  on: boolean;
  playing: boolean;
  station?: { name: string; url: string };
  index: number;
  count: number;
  /** Exactly one tab of the window has this, while there is a station. */
  playsHere: boolean;
  failed?: string;
  /**
   * Present while a microphone in this window is dictating, so the radio is
   * not what gets transcribed. Muted rather than paused: a live stream resumed
   * from a pause reconnects for seconds, a muted one is simply heard again.
   * Said by the window when it builds the view; never part of the state.
   */
  muted?: true;
  /** Present while `station` is a search result being listened to, not a saved one. */
  preview?: true;
  /** Present when `failed` is about a station other than `station` (a preview's). */
  failedElsewhere?: true;
};

export const RADIO_OFF: RadioState = { on: false, playing: false, current: 0, stations: [] };

/** The directory's server: the only entry its SRV record names (measured 2026-11-25). */
export const RADIO_DIRECTORY = 'de1.api.radio-browser.info';

/** What is stored for the window: the switch, the list and the place in it. */
export type StoredRadio = Pick<RadioState, 'on' | 'current' | 'stations'>;

/**
 * The one projection of the state that is written to storage. Never playing,
 * failed or a preview - those are this window's, and `restoreRadio`
 * is what reads it back.
 */
export function storedRadio(state: RadioState): StoredRadio {
  return { on: state.on, current: state.current, stations: state.stations };
}

/** Whether something is being heard: a station playing, or a preview (whose `playing` stays false). */
export function isSounding(state: RadioState): boolean {
  return state.playing || state.preview !== undefined;
}

export function radioView(state: RadioState, playsHere: boolean, muted = false): RadioView {
  const station = state.preview?.station ?? state.stations[state.current];
  return {
    on: state.on,
    playing: isSounding(state),
    ...(station ? { station: { name: station.name, url: station.url } } : {}),
    index: state.current,
    count: state.stations.length,
    playsHere,
    ...(state.failed ? { failed: state.failed.text } : {}),
    ...(state.failed && state.failed.url !== station?.url ? { failedElsewhere: true as const } : {}),
    ...(muted ? { muted: true as const } : {}),
    ...(state.preview ? { preview: true as const } : {}),
  };
}

/**
 * Listen to a search result before adding it. A second preview replaces the
 * first and keeps what to go back to from before the first.
 */
export function startPreview(state: RadioState, station: RadioStation): RadioState {
  const { failed: _failed, ...rest } = state;
  const resume = state.preview ? state.preview.resume : state.playing;
  return { ...rest, playing: false, preview: { station, resume } };
}

/** The preview is over: the user's own station plays again if it was playing. */
export function endPreview(state: RadioState): RadioState {
  if (!state.preview) {
    return state;
  }
  const { preview, ...rest } = state;
  return { ...rest, playing: preview.resume && state.stations.length > 0 };
}

/** The next station, round the list; whatever was playing keeps playing. */
export function nextStation(state: RadioState): RadioState {
  const count = state.stations.length;
  if (count === 0) {
    return state;
  }
  const { failed: _failed, ...rest } = state;
  return { ...rest, current: (state.current + 1) % count };
}

/**
 * A station picked in the search: it becomes current and plays, which is
 * what picking a station means. One already in the list is switched to
 * rather than added twice.
 */
export function addStation(state: RadioState, station: RadioStation): RadioState {
  const { failed: _failed, preview: _preview, ...rest } = state;
  const at = state.stations.findIndex((saved) => saved.url === station.url);
  if (at >= 0) {
    return { ...rest, current: at, playing: true };
  }
  return { ...rest, stations: [...state.stations, station], current: state.stations.length, playing: true };
}

/**
 * Take a station out of the list. The one that was current stays current
 * when another goes; when the current one goes, the next takes its place;
 * when the last one goes, the radio stops.
 */
export function removeStation(state: RadioState, id: string): RadioState {
  const at = state.stations.findIndex((station) => station.id === id);
  if (at < 0) {
    return state;
  }
  const stations = state.stations.filter((_, index) => index !== at);
  if (stations.length === 0) {
    // Only the list empties: a station being listened to belongs to this
    // moment, not to the list.
    const { failed: _failed, ...keep } = state;
    return { ...keep, playing: false, current: 0, stations };
  }
  const current = at < state.current ? state.current - 1 : state.current % stations.length;
  const { failed: _failed, ...rest } = state;
  return { ...rest, stations, current };
}

/**
 * Whether the panel may be pointed at this address: HTTPS, no credentials,
 * a public host name, not SomaFM, not absurdly long.
 *
 * The address comes from a community directory and the panel loads it the
 * moment a station is picked, so a row naming `https://192.168.1.1/...` or
 * `https://printer.local/...` would make the user's machine send a request
 * into their own network. IP literals, localhost, `.local`/`.internal` and
 * single-label names are refused outright - a real station has a domain.
 * One rule for search answers and for what is read back from storage.
 */
export function playableUrl(url: string): boolean {
  if (url.length > 2048) {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    return false;
  }
  // A trailing dot is the same host to DNS and a different string to every
  // check below: `localhost.` would pass them all. Numeric IPv4 forms
  // (`2130706433`, `0x7f.1`) need nothing here - URL already rewrites
  // them to dotted quads.
  const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  const ipLiteral = /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith('[');
  const privateName =
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.lan') ||
    host.endsWith('.home.arpa') ||
    // Names routers and offices hand out - fritz.box on every AVM router.
    // .box is also a rare public TLD; a station there is worth losing next to
    // a LAN box. A list, not the Public Suffix List: a name check is
    // best-effort whatever it holds, because the browser resolves the name
    // and follows redirects after it.
    /\.(home|corp|intranet|private|localdomain|box)$/.test(host) ||
    !host.includes('.');
  const somaFm = host === 'somafm.com' || host.endsWith('.somafm.com');
  return !ipLiteral && !privateName && !somaFm;
}

function isStation(value: unknown): value is RadioStation {
  const station = value as RadioStation;
  return (
    typeof station === 'object' &&
    station !== null &&
    typeof station.id === 'string' &&
    typeof station.name === 'string' &&
    typeof station.url === 'string' &&
    playableUrl(station.url)
  );
}

/**
 * What was stored, read back after a reload: the switch and the list
 * survive, playback does not - music starting by itself when a window
 * reloads is a surprise nobody asked for.
 */
export function restoreRadio(stored: unknown): RadioState {
  if (typeof stored !== 'object' || stored === null) {
    return RADIO_OFF;
  }
  const saved = stored as Partial<RadioState>;
  const stations = Array.isArray(saved.stations) ? saved.stations.filter(isStation) : [];
  const current =
    Number.isInteger(saved.current) && (saved.current as number) >= 0 && (saved.current as number) < stations.length
      ? (saved.current as number)
      : 0;
  return { on: saved.on === true, playing: false, current, stations };
}

/**
 * One directory search, most played first, already narrowed to what the panel
 * can play (MP3, working, HTTPS) - the same narrowing for a typed search and
 * for the popular genres, which had drifted apart when written twice.
 */
function directoryQuery(server: string, by: 'name' | 'tag', term: string, limit: number): string {
  const filters = `codec=MP3&hidebroken=true&is_https=true&order=clickcount&reverse=true&limit=${limit}`;
  return `https://${server}/json/stations/search?${by}=${encodeURIComponent(term)}&${filters}`;
}

/** How many stations one typed search shows at most - and the cap `stationsFromSearch` puts on any answer. */
const SEARCH_LIMIT = 100;

/** The two directory searches one query makes: by station name and by tag. */
export function searchUrls(query: string, server: string = RADIO_DIRECTORY): string[] {
  const term = query.trim();
  return [directoryQuery(server, 'name', term, SEARCH_LIMIT), directoryQuery(server, 'tag', term, SEARCH_LIMIT)];
}

/**
 * What the station list shows before anything is typed: a few broad genres,
 * the same for every install, `PER_GENRE` most-played stations each.
 *
 * Searched by NAME, not by tag. Tags are set by whoever added the station,
 * and measured on 2026-11-25 the most played stream tagged "classical" or
 * "lofi" was often a talk station; by name the same genres came back as what
 * they say. The global top was no better.
 */
export const POPULAR_GENRES = [
  { label: 'Lo-fi', term: 'lofi' },
  { label: 'Jazz', term: 'jazz' },
  { label: 'Classical', term: 'classical' },
  { label: 'Ambient', term: 'ambient' },
  { label: 'Chillout', term: 'chill' },
  { label: 'Electronic', term: 'electronic' },
  // Added 2026-11-26 after measuring each by name: these came back as what
  // they say. Pop did not (almost all J-Pop and K-Pop) and hip hop's top was
  // chart spam, so neither is here.
  { label: 'Synthwave', term: 'synthwave' },
  { label: 'Piano', term: 'piano' },
  { label: 'Rock', term: 'rock' },
  { label: 'Blues', term: 'blues' },
  { label: '80s', term: '80s' },
  { label: 'Soundtrack', term: 'soundtrack' },
] as const;

/** Ten a genre: the owner found five too few to choose from. */
const PER_GENRE = 10;

/**
 * Rows asked for per genre: more than `PER_GENRE`, because chart spam and
 * the stations already shown under an earlier genre are dropped after.
 * Below `SEARCH_LIMIT`, which `stationsFromSearch` caps every answer at.
 */
const POPULAR_ASKED = PER_GENRE * 6;

/** One search per genre, in `POPULAR_GENRES` order. */
export function popularUrls(server: string = RADIO_DIRECTORY): string[] {
  return POPULAR_GENRES.map((genre) => directoryQuery(server, 'name', genre.term, POPULAR_ASKED));
}

/**
 * A station fishing for the top of every genre: a name stuffed with search
 * words ("Lofi, Chill, Study, Hip Hop", a "||" tail), one opening with an
 * ASCII sort-to-top mark ("# Example Hits", "* TOP 100 *", "-- ... --"), or a
 * TOP-100-style chart list. Narrow on purpose: "Top 40 Rock", "♫ Lofi
 * Radio", "¡Que Buena!" and a quoted name are stations, and a wider rule
 * dropped them. Names reach this already cleaned of invisible characters,
 * so a zero-width space cannot hide a mark.
 */
function chartSpam(name: string): boolean {
  return (
    name.includes('||') ||
    (name.match(/[,，]/g) ?? []).length >= 3 ||
    /^[#*\-_=~+!|>.]/.test(name) ||
    /\btop\s*\d{3}\b/i.test(name)
  );
}

/**
 * The answers to `popularUrls` as genres to show: playable stations only,
 * no chart spam, each under the first genre it turns up in, `PER_GENRE` a
 * genre, empty genres left out.
 */
export function popularByGenre(answers: unknown[]): Array<{ label: string; stations: RadioStation[] }> {
  const shown = new Set<string>();
  const groups: Array<{ label: string; stations: RadioStation[] }> = [];
  POPULAR_GENRES.forEach((genre, index) => {
    const stations = stationsFromSearch(answers[index])
      .filter((station) => !chartSpam(station.name) && !shown.has(station.url))
      .slice(0, PER_GENRE);
    for (const station of stations) {
      shown.add(station.url);
    }
    if (stations.length > 0) {
      groups.push({ label: genre.label, stations });
    }
  });
  return groups;
}

type DirectoryRow = {
  stationuuid?: unknown;
  name?: unknown;
  url_resolved?: unknown;
  codec?: unknown;
  bitrate?: unknown;
  countrycode?: unknown;
  lastcheckok?: unknown;
  clickcount?: unknown;
};

/**
 * The directory's answers as stations the panel can play: working, HTTPS,
 * MP3, not SomaFM, once each, most played first.
 */
export function stationsFromSearch(...answers: unknown[]): RadioStation[] {
  const rows = answers.flatMap((answer) => (Array.isArray(answer) ? (answer as DirectoryRow[]) : []));
  const playable = rows.filter(
    (row) =>
      typeof row === 'object' &&
      row !== null &&
      typeof row.url_resolved === 'string' &&
      playableUrl(row.url_resolved) &&
      typeof row.codec === 'string' &&
      row.codec.toUpperCase() === 'MP3' &&
      row.lastcheckok === 1 &&
      typeof row.stationuuid === 'string'
  );
  const byPlays = [...playable].sort((x, y) => Number(y.clickcount ?? 0) - Number(x.clickcount ?? 0));
  const seen = new Set<string>();
  const stations: RadioStation[] = [];
  for (const row of byPlays) {
    const url = row.url_resolved as string;
    if (seen.has(url)) {
      continue;
    }
    seen.add(url);
    // Drawn as plain text in a VS Code list: a name from the directory may not
    // draw an icon (`$(...)`, which could pass for Chatty's own rows) or turn
    // itself around with bidi controls.
    // Invisible characters first: they would hide a mark from `chartSpam`
    // and reach the stored name. A run of dollars goes with the paren, or
    // "$$(" would leave one "$(" behind.
    const cleaned =
      typeof row.name === 'string' ? withoutInvisible(withoutBidiControls(row.name)).replace(/\$+\(/g, '(').trim() : '';
    const name = cleaned ? cleaned.slice(0, 200) : 'Untitled station';
    stations.push({
      id: row.stationuuid as string,
      name,
      url,
      ...(typeof row.bitrate === 'number' && row.bitrate > 0 ? { bitrate: row.bitrate } : {}),
      ...(typeof row.countrycode === 'string' && /^[A-Z]{2}$/.test(row.countrycode) ? { country: row.countrycode } : {}),
    });
  }
  return stations.slice(0, SEARCH_LIMIT);
}

/**
 * The tab to make the sound: the first of `preferred` that is still open,
 * otherwise the one looked at most recently - `open` runs from least to most
 * recent - which is the likeliest to have had the click VS Code wants before
 * a panel may start audio.
 */
export function pickPlayer<T>(open: readonly T[], ...preferred: Array<T | undefined>): T | undefined {
  for (const tab of preferred) {
    if (tab !== undefined && open.includes(tab)) {
      return tab;
    }
  }
  return open[open.length - 1];
}
