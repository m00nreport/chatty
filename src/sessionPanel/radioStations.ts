/**
 * The station list: a QuickPick over the open Radio Browser directory. With
 * nothing typed it shows the user's saved stations (each with Remove) and
 * the popular genres; typing searches by name and tag. Every station found
 * has Listen (heard before it is added) and + (add it, as picking it does).
 *
 * In the host rather than the panel because the panel's Content Security
 * Policy has no `connect-src`, and widening it for one directory would open
 * the panel to every host. What the answers become is `stationsFromSearch`
 * in `radio.ts`; this file is only the box and the request.
 */
import * as vscode from 'vscode';
import { RADIO_DIRECTORY, popularByGenre, popularUrls, searchUrls, stationsFromSearch } from '../radio';
import type { RadioStation } from '../radio';
import type { RadioControl } from './radioControl';

/** The directory's other name, tried when the usual server does not answer. */
const FALLBACK_DIRECTORY = 'all.api.radio-browser.info';

/** Long enough for a word to be typed, short enough to feel live. */
const TYPING_PAUSE_MS = 300;

/**
 * How long one server gets before the other is asked. Per server rather than
 * for the whole request, or a server that hangs would use up the time the
 * fallback was there for.
 */
const SERVER_TIMEOUT_MS = 4000;

/** How long the popular list is reused before it is asked for again. */
const POPULAR_FOR_MS = 30 * 60 * 1000;

/**
 * The popular stations, kept by the caller for the whole window: the list is
 * opened often and the directory's top changes slowly, so it is asked for
 * once and reused rather than one request per genre on every +.
 */
export type PopularCache = {
  groups?: Array<{ label: string; stations: RadioStation[] }>;
  at?: number;
};

type Item = vscode.QuickPickItem & { station?: RadioStation; saved?: boolean };

/**
 * The directory's answers to `urls`, from the usual server or else the other.
 *
 * `redirect: 'error'`: the directory's JSON API has no reason to redirect,
 * and this request runs in the extension host, outside any CSP - a redirect
 * followed here could send the user's machine to an address on their own
 * network as soon as the list opens. A redirected answer fails like any
 * other, and the next server is asked.
 */
async function ask(
  urls: (server: string) => string[],
  userAgent: string,
  signal: AbortSignal,
  partial = false
): Promise<unknown[]> {
  let last: unknown = new Error('The station directory did not answer.');
  for (const server of [RADIO_DIRECTORY, FALLBACK_DIRECTORY]) {
    if (signal.aborted) {
      break;
    }
    const attempt = new AbortController();
    const giveUp = () => attempt.abort();
    signal.addEventListener('abort', giveUp, { once: true });
    const timer = setTimeout(giveUp, SERVER_TIMEOUT_MS);
    try {
      const requests = urls(server).map(async (url) => {
        const response = await fetch(url, {
          headers: { 'User-Agent': userAgent },
          signal: attempt.signal,
          redirect: 'error',
        });
        if (!response.ok) {
          throw new Error(`The station directory answered ${response.status}.`);
        }
        return (await response.json()) as unknown;
      });
      if (!partial) {
        return await Promise.all(requests);
      }
      // The popular list: a genre that failed is an empty genre, not a reason
      // to drop the eleven that answered. Only all of them failing moves on.
      const settled = await Promise.allSettled(requests);
      const failed = settled.find((result) => result.status === 'rejected');
      if (failed && settled.every((result) => result.status === 'rejected')) {
        throw failed.reason;
      }
      return settled.map((result) => (result.status === 'fulfilled' ? result.value : null));
    } catch (error) {
      last = error;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', giveUp);
    }
  }
  throw last;
}

function describe(station: RadioStation): string {
  return [station.bitrate ? `${station.bitrate} kbps` : '', station.country ?? ''].filter(Boolean).join(' · ');
}

async function search(query: string, userAgent: string, signal: AbortSignal): Promise<RadioStation[]> {
  return stationsFromSearch(...(await ask((server) => searchUrls(query, server), userAgent, signal)));
}

/** Open the list for the tab `from`. Listening, or picking, plays there. */
export function manageStations<P>(radio: RadioControl<P>, from: P, userAgent: string, popular: PopularCache): void {
  // Made here, not when the module loads: nothing about the radio should run
  // until somebody opens the list.
  const remove: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon('trash'), tooltip: 'Remove this station' };
  // Listen before adding: the found station plays in the tab whose + opened
  // this list (its audio is unlocked by that press), and stops when the list
  // closes without it being picked.
  const listen: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon('play'), tooltip: 'Listen' };
  const stopListening: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon('debug-stop'), tooltip: 'Stop listening' };
  // The same as picking the row - there for anyone who would not guess that
  // picking a row is how a station is added.
  const addStationButton: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon('add'), tooltip: 'Add to your stations' };
  const pick = vscode.window.createQuickPick<Item>();
  // Pressing Listen or Stop redraws the list, and a redraw scrolled it back
  // to the top under the pointer.
  pick.keepScrollPosition = true;
  pick.title = 'Radio stations';
  pick.placeholder = 'Search for a station: lofi, jazz, ambient... ▶ to listen, Enter to add';
  let results: RadioStation[] = [];
  let accepted = false;
  let status: Item | undefined;
  let typing: ReturnType<typeof setTimeout> | undefined;
  let inFlight: AbortController | undefined;
  let query = '';
  /** Stop the request in flight; its rejection is then nobody's to report. */
  const abandon = () => {
    inFlight?.abort();
    inFlight = undefined;
  };
  let popularRequest: AbortController | undefined;
  /** The spinner, from the two requests that can be running rather than set by hand. */
  const syncBusy = () => {
    pick.busy = inFlight !== undefined || popularRequest !== undefined;
  };
  /** Picking a station and its + do the same: add it, it plays, the list closes. */
  const addAndClose = (station: RadioStation) => {
    accepted = true;
    radio.add(station, from);
    pick.hide();
  };

  const savedItems = (): Item[] => {
    const { stations, current } = radio.state;
    // Only while nothing is being searched for: listed above the results, a
    // saved station was what Enter took after typing a search.
    if (stations.length === 0 || query.length >= 2) {
      return [];
    }
    return [
      { label: 'Your stations', kind: vscode.QuickPickItemKind.Separator },
      ...stations.map((station, index) => ({
        label: station.name,
        description: index === current ? 'current' : describe(station),
        station,
        saved: true,
        buttons: [remove],
        // A single typed letter would otherwise filter them by label before a
        // search starts (from two letters on they are not listed at all).
        alwaysShow: true,
      })),
    ];
  };

  /** Drawn afresh each time, so the station being listened to shows Stop. */
  const stationItem = (station: RadioStation): Item => ({
    label: station.name,
    description: describe(station),
    station,
    buttons: [station.url === radio.state.preview?.station.url ? stopListening : listen, addStationButton],
    alwaysShow: true,
  });

  let popularFailed = false;
  /** The genres, while nothing is being searched for. */
  const popularItems = (): Item[] => {
    if (query.length >= 2) {
      return [];
    }
    if (popularFailed && !popular.groups) {
      return [{ label: '$(warning) Could not load popular stations', detail: 'Type to search instead.', alwaysShow: true }];
    }
    return (popular.groups ?? []).flatMap((group) => [
      { label: group.label, kind: vscode.QuickPickItemKind.Separator },
      ...group.stations.map(stationItem),
    ]);
  };

  /**
   * Draw the list again, keeping the highlight on the same station - the one
   * a button was just pressed on, or else whichever was highlighted.
   */
  const redraw = (focus?: Item) => {
    const keep = focus ?? pick.activeItems[0];
    pick.items = [
      ...savedItems(),
      ...popularItems(),
      ...(status ? [status] : []),
      ...(results.length > 0 ? [{ label: 'Found', kind: vscode.QuickPickItemKind.Separator }, ...results.map(stationItem)] : []),
    ];
    const again = keep?.station
      ? pick.items.find((entry) => entry.station?.url === keep.station?.url && entry.saved === keep.saved)
      : undefined;
    if (again) {
      pick.activeItems = [again];
    }
  };

  // The popular list: from the window's copy while it is fresh, otherwise
  // asked for once, here, and kept for the next opening.
  if (!popular.groups || Date.now() - (popular.at ?? 0) > POPULAR_FOR_MS) {
    const controller = new AbortController();
    popularRequest = controller;
    syncBusy();
    ask((server) => popularUrls(server), userAgent, controller.signal, true)
      .then((answers) => {
        popular.groups = popularByGenre(answers);
        popular.at = Date.now();
      })
      .catch(() => {
        // Closing the list forgets the request before aborting it; a timeout
        // or a network error leaves it current, and that is a failure to say.
        popularFailed = popularRequest === controller;
      })
      .finally(() => {
        if (popularRequest === controller) {
          popularRequest = undefined;
          syncBusy();
          redraw();
        }
      });
  }

  pick.onDidChangeValue((value) => {
    clearTimeout(typing);
    abandon();
    query = value.trim();
    if (query.length < 2) {
      results = [];
      status = undefined;
      syncBusy();
      redraw();
      return;
    }
    // The popular genres and an older answer step aside at once; what this
    // query finds draws when it comes.
    results = [];
    status = undefined;
    redraw();
    typing = setTimeout(() => {
      const controller = new AbortController();
      inFlight = controller;
      syncBusy();
      search(query, userAgent, controller.signal)
        .then((found) => {
          // An answer to an older query is dropped: only the newest may draw.
          if (inFlight !== controller) {
            return;
          }
          results = found;
          status = found.length === 0 ? { label: 'No playable stations found', alwaysShow: true } : undefined;
        })
        .catch(() => {
          if (inFlight !== controller) {
            return;
          }
          results = [];
          status = {
            label: '$(warning) Could not reach the station directory',
            detail: 'Radio Browser did not answer. Check the connection and type again.',
            alwaysShow: true,
          };
        })
        .finally(() => {
          if (inFlight === controller) {
            inFlight = undefined;
            syncBusy();
            redraw();
          }
        });
    }, TYPING_PAUSE_MS);
  });

  pick.onDidTriggerItemButton(({ item, button }) => {
    if (!item.station) {
      return;
    }
    if (button === addStationButton) {
      addAndClose(item.station);
      return;
    }
    if (button === remove) {
      radio.remove(item.station.id);
      redraw();
      return;
    }
    if (button === listen) {
      radio.preview(item.station, from);
    } else if (button === stopListening) {
      radio.stopPreview();
    }
    redraw(item);
  });

  pick.onDidAccept(() => {
    const chosen = pick.selectedItems[0];
    if (chosen?.station) {
      addAndClose(chosen.station);
    }
  });

  pick.onDidHide(() => {
    clearTimeout(typing);
    abandon();
    const loading = popularRequest;
    popularRequest = undefined;
    loading?.abort();
    // Closed without a pick: a station only listened to stops, and what was
    // playing before comes back.
    if (!accepted) {
      radio.stopPreview();
    }
    pick.dispose();
  });

  redraw();
  pick.show();
}
