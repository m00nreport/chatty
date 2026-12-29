import { describe, it, expect } from 'vitest';
import {
  createFilePreviewStore,
  previewHidden,
  previewReadable,
  previewView,
} from '../webview-ui/src/session/filePreviews';
import { leadingLines } from '../webview-ui/src/components/FilePreview';

describe('when a card reads its file', () => {
  it('waits for the call to answer - the file may not exist until the call has run', () => {
    expect(previewReadable('running')).toBe(false);
    expect(previewReadable('done')).toBe(true);
    expect(previewReadable('stopped')).toBe(true);
    expect(previewReadable('error')).toBe(false);
  });

  it('draws nothing at all for a call that found no file - the model corrects it with its next call', () => {
    expect(previewHidden('error')).toBe(true);
    expect(previewHidden('running')).toBe(false);
    expect(previewHidden('done')).toBe(false);
  });
});

describe('previewView', () => {
  it('turns bytes into a URL for a blob of the right type, and keeps nothing else of them', async () => {
    const made: Blob[] = [];
    const view = previewView(
      { state: 'image', mime: 'image/png', bytes: new Uint8Array([1, 2, 3]).buffer, size: 3 },
      (blob) => {
        made.push(blob);
        return 'blob:test/1';
      }
    );
    expect(view).toMatchObject({ state: 'image', url: 'blob:test/1', size: 3 });
    expect('bytes' in view).toBe(false);
    // The same Blob the URL was made from, kept for Copy.
    expect('blob' in view && view.blob).toBe(made[0]);
    expect(made[0].type).toBe('image/png');
    expect([...new Uint8Array(await made[0].arrayBuffer())]).toEqual([1, 2, 3]);
  });

  it('passes every answer without bytes through as it came', () => {
    const never = () => {
      throw new Error('no URL for an answer without bytes');
    };
    expect(previewView({ state: 'markdown', text: '# Hi', size: 4 }, never)).toEqual({
      state: 'markdown',
      text: '# Hi',
      size: 4,
    });
    expect(previewView({ state: 'missing' }, never)).toEqual({ state: 'missing' });
    // A video comes as a URL the host made, and is passed on as it came.
    expect(previewView({ state: 'video', url: 'https://file+.vscode-resource/x.mp4', size: 9 }, never)).toEqual({
      state: 'video',
      url: 'https://file+.vscode-resource/x.mp4',
      size: 9,
    });
  });
});

describe('the store', () => {
  it('tells its listeners, and answers by card id', () => {
    const store = createFilePreviewStore(() => 'blob:test/x');
    let told = 0;
    store.subscribe(() => {
      told += 1;
    });
    store.want('s1');
    store.receive('s1', { state: 'other', size: 9 });
    expect(told).toBe(1);
    expect(store.get('s1')).toEqual({ state: 'other', size: 9 });
    expect(store.get('s2')).toBeUndefined();
  });
});

describe('what the store holds', () => {
  it('only while the card is there: forgetting frees the URL, and a late answer is dropped', () => {
    const revoked: string[] = [];
    const revoke = URL.revokeObjectURL;
    URL.revokeObjectURL = (url: string) => {
      revoked.push(url);
    };
    try {
      const store = createFilePreviewStore(() => 'blob:test/1');
      const picture = { state: 'image' as const, mime: 'image/png', bytes: new ArrayBuffer(1), size: 1 };
      store.want('s1');
      store.receive('s1', picture);
      store.forget('s1');
      expect(store.get('s1')).toBeUndefined();
      expect(revoked).toEqual(['blob:test/1']);
      // The card went before the host answered: nothing is kept, so nothing leaks.
      store.receive('s1', picture);
      expect(store.get('s1')).toBeUndefined();
    } finally {
      URL.revokeObjectURL = revoke;
    }
  });
});

describe('how much of a long Markdown file the card renders', () => {
  const lines = (count: number) => Array.from({ length: count }, (_, i) => `line ${i + 1}`).join('\n');

  it('cuts after the given line, and says nothing about a file that fits', () => {
    expect(leadingLines(lines(5), 3)).toBe('line 1\nline 2\nline 3');
    expect(leadingLines(lines(3), 3)).toBeUndefined();
    // A newline closing the last line is not a fourth line.
    expect(leadingLines(`${lines(3)}\n`, 3)).toBeUndefined();
    expect(leadingLines('', 3)).toBeUndefined();
  });
});
