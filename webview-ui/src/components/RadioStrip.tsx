/**
 * The radio, as a strip above the message box (`src/radio.ts`).
 *
 * Every tab draws it from the same state and any of them may press its
 * buttons; the window's radio (`radioControl.ts`) decides. Only the tab told
 * `playsHere` gives its `<audio>` a source, so one stream is heard however
 * many tabs are open.
 *
 * Every tab HAS the element, though, and every press on the strip unlocks it.
 * VS Code opens its windows with autoplayPolicy "user-gesture-required": an
 * element may start sound only if it was played or loaded during a click in
 * its own panel, or within seconds of one (measured in Chromium with that
 * flag: unlocked by load() in a click, it played 6 s later; another element
 * after the same click did not). A station picked in the search box is picked
 * OUTSIDE the panel, and a tab the sound is handed to has had no click at
 * all, so the element has to be unlocked earlier, while there was one.
 */
import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import type { RadioAction, RadioView } from '../../../src/radio';
import { CloseIcon, ICON_SIZE, NextIcon, PauseIcon, PlayIcon, PlusIcon, TrashIcon } from './icons';

type Props = {
  radio: RadioView;
  /** `url`: the station this strip shows, for Remove - see `RadioControl.act`. */
  onAction: (action: RadioAction, url?: string) => void;
  /**
   * The stream would not play here; the window stops and says so.
   * `blocked`: VS Code would not let this tab start sound without a click.
   */
  onFailed: (url: string, blocked: boolean) => void;
};

/**
 * The strip's one `<audio>`, in every tab. It is given a source only while
 * this tab plays.
 *
 * Play loads the stream afresh rather than resuming: a live stream paused and
 * resumed plays from a stale buffer, seconds or minutes behind. Pause drops
 * the source, so a paused radio downloads nothing.
 */
function useRadioAudio(radio: RadioView, onFailed: (url: string, blocked: boolean) => void) {
  const audio = useRef<HTMLAudioElement>(null);
  const unlocked = useRef(false);
  const failed = useRef(onFailed);
  failed.current = onFailed;
  const url = radio.station?.url;
  const sounding = radio.playsHere && radio.playing && url !== undefined;

  useEffect(() => {
    const element = audio.current;
    if (!element) {
      return;
    }
    if (!sounding || !url) {
      if (element.getAttribute('src')) {
        element.pause();
        element.removeAttribute('src');
        element.load();
      }
      return;
    }
    element.src = url;
    element.play().then(
      () => {
        unlocked.current = true;
      },
      (error: unknown) => {
        const name = (error as { name?: string } | null)?.name;
        // A pause or a station change while play() was pending rejects it
        // with AbortError; that is this effect moving on, not the stream.
        if (name !== 'AbortError') {
          failed.current(url, name === 'NotAllowedError');
        }
      }
    );
  }, [sounding, url]);

  useEffect(() => {
    if (audio.current) {
      audio.current.muted = radio.muted === true;
    }
  }, [radio.muted]);

  /** Called inside a click: the one moment VS Code lets this element be unlocked. */
  const unlock = () => {
    const element = audio.current;
    if (element && !unlocked.current && !element.getAttribute('src')) {
      element.load();
      unlocked.current = true;
    }
  };

  const element = (
    <audio
      ref={audio}
      preload="none"
      onError={(event) => {
        // An emptied element (paused, src removed) is not a failure.
        if (url && event.currentTarget.getAttribute('src')) {
          failed.current(url, false);
        }
      }}
    />
  );
  return { element, unlock };
}

export function RadioStrip({ radio, onAction, onFailed }: Props) {
  const { station } = radio;
  const { element, unlock } = useRadioAudio(radio, onFailed);
  /** Every button goes through here, so any press in this tab unlocks its audio. */
  const press = (action: RadioAction) => {
    unlock();
    onAction(action, action === 'remove' ? station?.url : undefined);
  };
  /** One strip button: a drawn icon, its label for screen readers and its tooltip. */
  const StripButton = ({ label, tooltip = label, action, children }: {
    label: string;
    tooltip?: string;
    action: RadioAction;
    children: ReactNode;
  }) => (
    <button type="button" className="radio-button" aria-label={label} data-tooltip={tooltip} onClick={() => press(action)}>
      {children}
    </button>
  );
  // The station shown is the user's own, so its place in the list and Remove
  // mean something - not a preview, and not when the failure on the strip is
  // about a preview that would not play (`failedElsewhere`).
  const ownStation = station !== undefined && !radio.preview && !radio.failedElsewhere;
  return (
    // Play and Next on the left with the station, where the eye starts; the
    // rest - remove, the station list, off - appears on hover, so a strip
    // that is only listened to stays quiet.
    <div className="radio-strip">
      {station ? (
        <>
          <StripButton label={radio.playing ? 'Pause' : 'Play'} action={radio.playing ? 'pause' : 'play'}>
            {radio.playing ? <PauseIcon /> : <PlayIcon />}
          </StripButton>
          {/* Not there at all with one station, rather than disabled: there is
              no next, and a disabled button cannot carry its tooltip. */}
          {radio.count > 1 && (
            <StripButton label="Next station" action="next">
              <NextIcon />
            </StripButton>
          )}
          <span className={radio.failed ? 'radio-name radio-failed' : 'radio-name'} data-tooltip={station.name}>
            {radio.failed ?? (radio.preview ? `Preview: ${station.name}` : station.name)}
          </span>
          {ownStation && radio.count > 1 && (
            <span className="radio-note">
              {radio.index + 1}/{radio.count}
            </span>
          )}
          {radio.muted && <span className="radio-note">Muted while you dictate</span>}
        </>
      ) : (
        <>
          <span className="radio-name radio-empty">No stations yet</span>
          <button type="button" className="radio-add-first" onClick={() => press('manage')}>
            Add a station
          </button>
        </>
      )}
      <span className="radio-extra">
        {ownStation && (
          <StripButton label="Remove this station" tooltip="Remove this station from your list" action="remove">
            <TrashIcon size={ICON_SIZE.composer} />
          </StripButton>
        )}
        <StripButton label="Stations" tooltip="Find and remove stations" action="manage">
          <PlusIcon />
        </StripButton>
        <StripButton label="Turn the radio off" action="toggle">
          <CloseIcon />
        </StripButton>
      </span>
      {element}
    </div>
  );
}
