/**
 * What the file preview tool is called, with no SDK import in the way.
 *
 * Same reason as `planNames.ts` and `terminalNames.ts`: the webview draws a
 * card for a call to this tool and cannot import `previewTool.ts`, which pulls
 * in the agent SDK.
 *
 * Its own server rather than a tool on `companion` or `terminals`, so that its
 * switch turns off this tool and nothing else.
 */
export const PREVIEW_SERVER = 'preview';

/** Put one file in front of the user, as a card in the transcript. */
export const SHOW_FILE_TOOL = 'show_file';

export const SHOW_FILE_TOOL_PERMISSION = `mcp__${PREVIEW_SERVER}__${SHOW_FILE_TOOL}`;
