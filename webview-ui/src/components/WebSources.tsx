import { externalUrl } from '../../../src/links';
import { getVsCodeApi } from '../vscodeApi';
import type { WebSource } from '../session/webResult';

/**
 * As many domains as fit before the row stops being a row.
 *
 * The reducer already caps what it keeps; this caps what is drawn, which is a
 * different question - twelve chips on a narrow panel is four lines of them.
 * The rest are named in the `+n` title rather than dropped silently.
 */
const SHOWN_SOURCES = 5;

/**
 * The five chart tokens, used as a stand-in for a site's own icon.
 *
 * **Not a favicon, on purpose.** The webview's CSP is `img-src ${cspSource}
 * data:` with no remote origin, so a real favicon needs either a looser policy
 * - which means the panel quietly telling seven third parties what was
 * searched for - or the host fetching and caching each one. Both are a
 * decision rather than a detail, so the first cut draws a letter instead: no
 * request, works offline, and the box is the same size a real icon would slot
 * into later.
 */
const MONOGRAM_INKS = [
  'var(--vscode-charts-blue)',
  'var(--vscode-charts-purple)',
  'var(--vscode-charts-green)',
  'var(--vscode-charts-orange)',
  'var(--vscode-charts-red)',
];

/**
 * A stable ink per domain. Same site, same colour, every session - which is
 * the only thing the colour is for: recognising a source you have seen before
 * without reading it.
 */
function monogramInk(domain: string): string {
  let hash = 0;
  for (let index = 0; index < domain.length; index += 1) {
    hash = (hash * 31 + domain.charCodeAt(index)) >>> 0;
  }
  return MONOGRAM_INKS[hash % MONOGRAM_INKS.length];
}

/** One result, as a domain and a letter standing in for its icon. */
function SourceChip({ source }: { source: WebSource }) {
  const url = externalUrl(source.url);
  const title = `${source.title}\n${source.url}`;
  const mark = (
    /* The ink, not a fill: `.web-mark` washes it to 16% for the tile behind
       the letter, so one value paints both and neither can drift from the
       other.

       One of only two inline styles in the whole webview, and it belongs
       inline: which of the five tokens a domain gets is decided by hashing
       that domain at runtime, so there is no class to write - only a class per
       ink, chosen in here anyway. The value is still a `--vscode-*` token, so
       nothing here is a literal colour. */
    <span className="web-mark" style={{ color: monogramInk(source.domain) }}>
      {source.domain.charAt(0).toUpperCase()}
    </span>
  );
  if (!url) {
    return (
      <span className="web-source" data-tooltip={title}>
        {mark}
        {source.domain}
      </span>
    );
  }
  return (
    <a
      className="web-source web-source-open"
      href={url}
      data-tooltip={title}
      onClick={(event) => {
        // stopPropagation is not optional beside preventDefault here:
        // see the note in Markdown.tsx - the editor's own click listener
        // opens the href regardless, so without it the link opens twice.
        event.preventDefault();
        event.stopPropagation();
        getVsCodeApi().postMessage({ type: 'openLink', url });
      }}
    >
      {mark}
      {source.domain}
    </a>
  );
}

/**
 * What a search found, as domains rather than as a paragraph of prose.
 *
 * Its own file because the chips are the one part of a tool row that is not
 * about tools at all: a hash, a palette and the CSP argument behind drawing a
 * letter where a favicon would go.
 */
export function WebSources({ sources }: { sources: WebSource[] }) {
  if (sources.length === 0) {
    return null;
  }
  const shown = sources.slice(0, SHOWN_SOURCES);
  const rest = sources.slice(SHOWN_SOURCES);
  return (
    <div className="web-sources">
      {shown.map((source) => (
        // The chip opens the page, through the host: the webview's CSP allows
        // no navigation, so the anchor's own click is cancelled and the URL is
        // posted out instead. A URL `externalUrl` will not open leaves the
        // chip a plain span, which is what every one of them used to be.
        // The title is the page's own, which is the half the domain drops.
        <SourceChip key={source.url} source={source} />
      ))}
      {rest.length > 0 && (
        <span className="web-more" data-tooltip={rest.map((source) => source.domain).join('\n')}>
          +{rest.length}
        </span>
      )}
    </div>
  );
}
