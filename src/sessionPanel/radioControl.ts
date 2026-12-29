/**
 * One radio per VS Code window, shared by every Chatty tab in it.
 *
 * Every tab draws the same strip and may press any of its buttons; exactly
 * one tab makes the sound (`playsHere`), because N tabs playing one stream
 * is an echo and N times the traffic. The tab where Play, Listen or a station
 * is picked takes the sound, even from another tab: VS Code lets a panel
 * start audio only after a click in THAT panel, and the pressing tab is the
 * one certain to have had one. When the playing tab closes, the sound moves
 * to another open tab rather than stopping.
 *
 * No `vscode` import, so it is testable with fake tabs: what it needs from
 * the window arrives as `RadioHost`. The station search is the QuickPick in
 * `radioStations.ts`, reached through `manage`.
 */
import {
  addStation,
  endPreview,
  isSounding,
  startPreview,
  nextStation,
  pickPlayer,
  radioView,
  removeStation,
  restoreRadio,
  storedRadio,
} from '../radio';
import type { RadioAction, RadioState, RadioStation, RadioView, StoredRadio } from '../radio';

export type RadioHost<P> = {
  /** What was stored, or nothing. */
  load(): unknown;
  /** Write what is stored for the window - `storedRadio`, nothing more. */
  save(stored: StoredRadio): void;
  /** The tabs open right now. */
  panels(): readonly P[];
  post(panel: P, view: RadioView): void;
  /** Open the station list, for the tab that asked. */
  manage(from: P): void;
};

/** What is stored, as one comparable string. */
function persisted(state: RadioState): string {
  return JSON.stringify(storedRadio(state));
}

export class RadioControl<P> {
  private radio: RadioState;
  private player: P | undefined;
  private readonly dictating = new Set<P>();
  /** What this window last read or wrote, to tell its own change from another's. */
  private saved: string;

  constructor(private readonly host: RadioHost<P>) {
    this.radio = restoreRadio(host.load());
    this.saved = persisted(this.radio);
  }

  /**
   * Take up what another VS Code window saved since. Each window has its own
   * radio but one list, and a window holding an old copy used to write it
   * back over the other's on its next change - a dictation was enough.
   *
   * The list and the place in it, NOT the switch: this window's strip shows
   * this window's switch, and adopting another window's "off" made x here
   * flip it back on, and Next here hide the strip mid-press.
   */
  private refresh(): void {
    const stored = restoreRadio(this.host.load());
    const now = persisted(stored);
    if (now === this.saved) {
      return;
    }
    const { playing, failed, preview } = this.radio;
    this.radio = {
      ...stored,
      on: this.radio.on,
      playing: playing && stored.stations.length > 0,
      ...(failed ? { failed } : {}),
      ...(preview ? { preview } : {}),
    };
    this.saved = now;
  }

  get state(): RadioState {
    return this.radio;
  }

  /** A tab came up: it is told where things stand, and nothing changes. */
  opened(panel: P): void {
    this.host.post(panel, this.viewFor(panel));
  }

  /**
   * A button on a tab's strip. `url` names the station that strip showed,
   * for Remove: read after `refresh()`, the place in the list may be another
   * window's, and removing "the current one" then deleted a station this tab
   * never showed.
   */
  act(from: P, action: RadioAction, url?: string): void {
    // Read before refresh(): Next pressed over a preview plays the next
    // station, whatever was playing before the preview.
    const previewing = this.radio.preview !== undefined;
    this.refresh();
    // Any button on the strip ends a preview first, and then does what it
    // says to the user's own list: Pause leaves it quiet, Play and Next play.
    if (previewing && action !== 'manage') {
      this.radio = endPreview(this.radio);
    }
    switch (action) {
      case 'manage':
        this.host.manage(from);
        return;
      case 'toggle':
        this.radio = this.radio.on
          ? { ...this.radio, on: false, playing: false }
          : { ...this.radio, on: true };
        break;
      case 'play': {
        if (this.radio.stations.length === 0) {
          // Nothing to play yet: Play on an empty list means "find me one".
          this.host.manage(from);
          return;
        }
        const { failed: _failed, ...rest } = this.radio;
        this.radio = { ...rest, playing: true };
        this.soundTo(from);
        break;
      }
      case 'pause':
        this.radio = { ...this.radio, playing: false };
        break;
      case 'next':
        this.radio = nextStation(this.radio);
        if (previewing && this.radio.stations.length > 0) {
          this.radio = { ...this.radio, playing: true };
          this.soundTo(from);
        }
        break;
      case 'remove': {
        // The station that strip shows, by its url - the key the list is
        // deduplicated by, so it names one station where an id may not.
        const shown = this.radio.stations.find((station) => station.url === url);
        if (shown) {
          this.radio = removeStation(this.radio, shown.id);
        }
        break;
      }
    }
    this.commit();
  }

  /** A station picked in the search, from the tab that searched: it plays. */
  add(station: RadioStation, from: P): void {
    this.refresh();
    this.radio = addStation(this.radio, station);
    this.soundTo(from);
    this.commit();
  }

  /**
   * Listen to a search result before adding it, in the tab that searched -
   * the one whose + press unlocked its audio. Nothing is stored.
   */
  preview(station: RadioStation, from: P): void {
    this.radio = startPreview(this.radio, station);
    this.soundTo(from);
    this.commit();
  }

  /** The search closed without adding the station: back to what was playing. */
  stopPreview(): void {
    if (this.radio.preview) {
      this.radio = endPreview(this.radio);
      this.commit();
    }
  }

  remove(id: string): void {
    this.refresh();
    this.radio = removeStation(this.radio, id);
    this.commit();
  }

  /**
   * The playing tab could not play the station. Believed only from that tab
   * and only about the station that is current: a late error from a stream
   * that was already switched away from is not news.
   *
   * `blocked`: the stream is fine but this tab may not start sound without
   * a click in it - a tab the sound was handed to, or one that picked a
   * station in the search box, which is outside the panel. Paused, and the
   * strip asks for the Play that will supply the click.
   */
  failed(from: P, url: string, blocked = false): void {
    const preview = this.radio.preview?.station;
    if (preview) {
      // A preview that will not play ends quietly, saying which one it was.
      if (from === this.player && preview.url === url) {
        this.radio = {
          ...endPreview(this.radio),
          playing: false,
          failed: { text: `Could not play ${preview.name}`, url: preview.url },
        };
        this.commit();
      }
      return;
    }
    const station = this.radio.stations[this.radio.current];
    if (from !== this.player || !station || station.url !== url) {
      return;
    }
    const why = blocked ? `Press Play to listen to ${station.name}` : `Could not play ${station.name}`;
    this.radio = { ...this.radio, playing: false, failed: { text: why, url: station.url } };
    this.commit();
  }

  /** A tab's microphone started or stopped; the radio is muted while any is on. */
  dictation(panel: P, on: boolean): void {
    if (this.setDictating(panel, on)) {
      this.commit();
    }
  }

  /** A tab closed: its microphone is off, and its sound moves elsewhere. */
  closed(panel: P): void {
    let changed = this.setDictating(panel, false);
    if (panel === this.player) {
      const sounding = isSounding(this.radio);
      this.player = sounding ? pickPlayer(this.host.panels()) : undefined;
      if (this.player === undefined && sounding) {
        this.radio = { ...endPreview(this.radio), playing: false };
      }
      changed = true;
    }
    if (changed) {
      this.commit();
    }
  }

  /** The sound goes to the tab that was just pressed in - see the header. */
  private soundTo(from: P): void {
    this.player = pickPlayer(this.host.panels(), from, this.player);
  }

  /** Record a microphone; true when that changed whether the radio is muted. */
  private setDictating(panel: P, on: boolean): boolean {
    const was = this.dictating.size > 0;
    if (on) {
      this.dictating.add(panel);
    } else {
      this.dictating.delete(panel);
    }
    return was !== this.dictating.size > 0;
  }

  /** What one tab is told; muted while any tab in this window dictates. */
  private viewFor(panel: P): RadioView {
    return radioView(this.radio, panel === this.player, this.dictating.size > 0);
  }

  private commit(): void {
    const now = persisted(this.radio);
    if (now !== this.saved) {
      this.host.save(storedRadio(this.radio));
      this.saved = now;
    }
    for (const panel of this.host.panels()) {
      this.host.post(panel, this.viewFor(panel));
    }
  }
}
