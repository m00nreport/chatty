import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RadioStrip } from '../webview-ui/src/components/RadioStrip';
import { RADIO_OPTION } from '../webview-ui/src/components/Composer/labels';
import type { RadioView } from '../src/radio';

const noop = () => {};
const strip = (radio: Partial<RadioView>) =>
  renderToStaticMarkup(
    createElement(RadioStrip, {
      radio: {
        on: true,
        playing: false,
        station: { name: 'Alpha FM', url: 'https://a.example/live.mp3' },
        index: 0,
        count: 3,
        playsHere: false,
        ...radio,
      },
      onAction: noop,
      onFailed: noop,
    })
  );

describe('the radio strip', () => {
  it('offers Pause while it plays and Play while it does not', () => {
    expect(strip({ playing: true })).toContain('aria-label="Pause"');
    expect(strip({ playing: false })).toContain('aria-label="Play"');
  });

  it('names the station and where it is in the list', () => {
    const html = strip({ index: 1 });
    expect(html).toContain('Alpha FM');
    expect(html).toContain('2/3');
  });

  it('asks for a first station when there is none, instead of a Play that plays nothing', () => {
    const html = strip({ station: undefined, count: 0 });
    expect(html).toContain('No stations yet');
    expect(html).toContain('Add a station');
    expect(html).not.toContain('aria-label="Play"');
  });

  it('keeps an audio element in every tab, so a click in any of them can unlock it', () => {
    expect(strip({ playsHere: false })).toContain('<audio');
    expect(strip({ playsHere: true })).toContain('<audio');
  });

  it('shows no place in the list for a station that is not in it', () => {
    expect(strip({ preview: true, playing: true, index: 0, count: 2 })).not.toContain('1/2');
    expect(strip({ failed: 'Could not play Found FM', failedElsewhere: true, count: 2 })).not.toContain('1/2');
  });

  it('offers no Remove when the failure shown is about another station', () => {
    expect(strip({ failed: 'Could not play Found FM', failedElsewhere: true })).not.toContain('aria-label="Remove this station"');
    expect(strip({ failed: 'Could not play Alpha FM' })).toContain('aria-label="Remove this station"');
  });

  it('says it is only a preview', () => {
    expect(strip({ playing: true, preview: true })).toContain('Preview: Alpha FM');
  });

  it('puts Play and Next first, then the station and where it is in the list', () => {
    const html = strip({ index: 1, count: 3 });
    const at = (needle: string) => html.indexOf(needle);
    expect(at('aria-label="Play"')).toBeLessThan(at('aria-label="Next station"'));
    expect(at('aria-label="Next station"')).toBeLessThan(at('Alpha FM'));
    expect(at('Alpha FM')).toBeLessThan(at('2/3'));
    expect(at('2/3')).toBeLessThan(at('aria-label="Remove this station"'));
  });

  it('keeps remove, stations and off in a group shown on hover', () => {
    const html = strip({});
    const extras = html.slice(html.indexOf('class="radio-extra"'));
    expect(html).toContain('class="radio-extra"');
    for (const label of ['Remove this station', 'Stations', 'Turn the radio off']) {
      expect(extras).toContain(`aria-label="${label}"`);
    }
  });

  it('draws every button with an icon, none with a typed character', () => {
    expect(strip({})).not.toMatch(/<button[^>]*>[+x]<\/button>/);
  });

  it('offers to remove the station it shows, right on the strip', () => {
    expect(strip({})).toContain('aria-label="Remove this station"');
  });
  it('offers no remove for a station only being listened to, or when there is none', () => {
    expect(strip({ playing: true, preview: true })).not.toContain('aria-label="Remove this station"');
    expect(strip({ station: undefined, count: 0 })).not.toContain('aria-label="Remove this station"');
  });

  it('says why the station stopped', () => {
    expect(strip({ failed: 'Could not play Alpha FM' })).toContain('Could not play Alpha FM');
  });

  it('says the radio is muted while somebody dictates', () => {
    expect(strip({ playing: true, muted: true })).toContain('Muted while you dictate');
  });

  it('has no Next with a single station', () => {
    expect(strip({ count: 1 })).not.toContain('aria-label="Next station"');
    expect(strip({ count: 2 })).toContain('aria-label="Next station"');
  });
});

describe('the Radio switch in Settings', () => {
  it('sits with the other switches', () => {
    expect(RADIO_OPTION).toMatchObject({ value: 'radio', label: 'Radio', group: 'Switches' });
  });
});
