import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SHOW_FILE_TOOL } from '../src/previewNames';

/**
 * The SDK's factories stood in for and the handler captured, the way
 * `test/terminalTool.test.ts` does it: a handler is a plain async function
 * taking the model's arguments.
 */
type Result = { content: { text: string }[]; isError?: boolean };
type Handler = (args: Record<string, unknown>) => Promise<Result>;

const captured = new Map<string, { description: string; handler: Handler }>();

vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  createSdkMcpServer: (config: unknown) => ({ type: 'sdk', ...(config as object) }),
  tool: (name: string, description: string, _schema: unknown, handler: Handler) => {
    captured.set(name, { description, handler });
    return { name };
  },
}));

import { createPreviewServer, SHOW_DESCRIPTION } from '../src/previewTool';

let root = '';

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'chatty-show-'));
  writeFileSync(join(root, 'shot.png'), Buffer.from([1, 2, 3]));
  createPreviewServer(root);
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

const show = (path: string) => captured.get(SHOW_FILE_TOOL)!.handler({ path });

describe('show_file', () => {
  it('answers a file that is there as a success', async () => {
    const result = await show('shot.png');
    expect(result.isError).toBeUndefined();
    expect(result.content[0].text).toBe('Shown to the user: shot.png (image, 3 B).');
  });

  it('answers a path with nothing behind it as an error, which is what takes the card away', async () => {
    const missing = await show('deleted.png');
    expect(missing.isError).toBe(true);
    expect(missing.content[0].text).toMatch(/nothing was shown/);
    // A folder is no more a file to show than nothing is.
    expect((await show('.')).isError).toBe(true);
  });
});

describe('what the model is told before it calls', () => {
  it('names each cap the way a refusal names it, read off the caps themselves', () => {
    expect(SHOW_DESCRIPTION).toContain('images up to 20.0 MB, videos up to 50.0 MB');
    expect(SHOW_DESCRIPTION).toContain('Markdown up to 1.0 MB');
  });

  it('says that several calls in one message keep their order', () => {
    expect(SHOW_DESCRIPTION).toMatch(/several calls in one message: the cards appear in\nthe order of the calls/);
  });
});
