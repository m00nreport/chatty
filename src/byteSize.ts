/**
 * A size as a person reads it, matching `formatTokens`' habit of rounding.
 *
 * Here rather than in the webview, where it started, because the host now
 * says a size too: `show_file` tells the model how large the file it showed
 * was. The webview may import from `src/`; the host cannot import from the
 * webview.
 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B';
  }
  if (bytes < 1024) {
    return `${Math.round(bytes)} B`;
  }
  if (bytes < 1024 * 1024) {
    const kb = bytes / 1024;
    return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
