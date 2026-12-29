/**
 * The variables VS Code injects into a webview, for the two themes a new
 * install ships with. Every `--vscode-*` name the panel's CSS reads is here;
 * anything missing would fall back silently and the screenshot would be a
 * screenshot of the wrong thing.
 *
 * Recount what the CSS actually needs:
 *   grep -ohE '\-\-vscode-[a-zA-Z-]+' webview-ui/src/**\/*.css | sort -u
 */

const SHARED = {
  '--vscode-font-family': "system-ui, 'Segoe UI', sans-serif",
  '--vscode-font-size': '13px',
  '--vscode-editor-font-family': "Consolas, 'Courier New', monospace",
};

/** Dark Modern, the default. */
export const DARK = {
  ...SHARED,
  '--vscode-foreground': '#cccccc',
  '--vscode-editor-background': '#1f1f1f',
  '--vscode-descriptionForeground': '#9d9d9d',
  '--vscode-errorForeground': '#f85149',
  '--vscode-panel-border': '#2b2b2b',
  '--vscode-widget-shadow': '#0000005c',
  '--vscode-input-background': '#313131',
  '--vscode-input-foreground': '#cccccc',
  '--vscode-input-border': '#3c3c3c',
  '--vscode-input-placeholderForeground': '#989898',
  '--vscode-inputValidation-errorBackground': '#5a1d1d',
  '--vscode-inputValidation-errorBorder': '#be1100',
  '--vscode-button-background': '#0078d4',
  '--vscode-button-foreground': '#ffffff',
  '--vscode-button-hoverBackground': '#026ec1',
  '--vscode-focusBorder': '#0078d4',
  '--vscode-dropdown-background': '#313131',
  '--vscode-menu-background': '#1f1f1f',
  '--vscode-menu-foreground': '#cccccc',
  '--vscode-menu-border': '#454545',
  '--vscode-toolbar-hoverBackground': '#5a5d5e50',
  '--vscode-textLink-foreground': '#4daafc',
  '--vscode-textCodeBlock-background': '#0a0a0a',
  '--vscode-charts-blue': '#3794ff',
  '--vscode-charts-orange': '#d18616',
  // The diagnostics squiggly-underline colours, not a chart colour: chosen for
  // --stat-warn/--stat-danger over charts-orange/charts-red because a theme
  // that never sets charts.* (most do not - it is a rarely-touched token) still
  // gets one of these two literal, theme-independent VS Code defaults, since
  // every serious theme's squiggles depend on them. Verified against the
  // installed akamud.vscode-theme-onedark, whose JSON sets neither family -
  // these are real VS Code default hex values, not derived from that theme.
  '--vscode-editorWarning-foreground': '#cca700',
  '--vscode-editorError-foreground': '#f14c4c',
  '--vscode-charts-purple': '#b180d7',
  '--vscode-charts-green': '#89d185',
  '--vscode-charts-red': '#f14c4c',
  '--vscode-diffEditor-insertedLineBackground': '#9ccc2c1a',
  '--vscode-diffEditor-removedLineBackground': '#ff00001a',
  // The debugger's value inks, which is where a webview gets code colours -
  // the editor's token colours are not given to one.
  '--vscode-debugTokenExpression-name': '#c586c0',
  '--vscode-debugTokenExpression-string': '#ce9178',
  '--vscode-debugTokenExpression-number': '#b5cea8',
  '--vscode-debugTokenExpression-boolean': '#4e94ce',
};

/**
 * Light Modern. The panel has to work here too, and nothing in it is
 * theme-aware by hand - it all resolves from these.
 */
export const LIGHT = {
  ...SHARED,
  '--vscode-foreground': '#3b3b3b',
  '--vscode-editor-background': '#ffffff',
  '--vscode-descriptionForeground': '#717171',
  '--vscode-errorForeground': '#e51400',
  '--vscode-panel-border': '#e5e5e5',
  '--vscode-widget-shadow': '#00000029',
  '--vscode-input-background': '#ffffff',
  '--vscode-input-foreground': '#616161',
  '--vscode-input-border': '#cecece',
  '--vscode-input-placeholderForeground': '#767676',
  '--vscode-inputValidation-errorBackground': '#f2dede',
  '--vscode-inputValidation-errorBorder': '#be1100',
  '--vscode-button-background': '#005fb8',
  '--vscode-button-foreground': '#ffffff',
  '--vscode-button-hoverBackground': '#0258a8',
  '--vscode-focusBorder': '#005fb8',
  '--vscode-dropdown-background': '#ffffff',
  '--vscode-menu-background': '#ffffff',
  '--vscode-menu-foreground': '#3b3b3b',
  '--vscode-menu-border': '#cecece',
  '--vscode-toolbar-hoverBackground': '#b8b8b850',
  '--vscode-textLink-foreground': '#005fb8',
  '--vscode-textCodeBlock-background': '#f8f8f8',
  '--vscode-charts-blue': '#007acc',
  '--vscode-charts-orange': '#d18616',
  '--vscode-editorWarning-foreground': '#bf8803',
  '--vscode-editorError-foreground': '#e51400',
  '--vscode-charts-purple': '#652d90',
  '--vscode-charts-green': '#388a34',
  '--vscode-charts-red': '#e51400',
  '--vscode-diffEditor-insertedLineBackground': '#9ccc2c33',
  '--vscode-diffEditor-removedLineBackground': '#ff000033',
  '--vscode-debugTokenExpression-name': '#9b46b0',
  '--vscode-debugTokenExpression-string': '#a31515',
  '--vscode-debugTokenExpression-number': '#09885a',
  '--vscode-debugTokenExpression-boolean': '#0000ff',
};

export const THEMES = { dark: DARK, light: LIGHT };
