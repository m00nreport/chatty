/**
 * The files `show_file` cards show, as the host sent them.
 *
 * A store of its own rather than the panel's state, the way `taskOutput.ts`
 * is: an answer can be megabytes of picture, and only the one card waiting on
 * it should re-render - not the whole panel, and not through anything that
 * gets persisted.
 *
 * Held only while its card is mounted. A picture's bytes become a `blob:`
 * URL when they arrive (a video comes as a URL already), and the URL is
 * revoked and the entry dropped when the card goes -
 * a conversation cleared, another session opened, a subagent's box folded.
 * Mounting again reads the file again, which is what the tool promises the
 * model: the file is read from disk each time the chat is drawn, so one
 * written over shows what is there now and one deleted says so.
 */

import { createContext, useContext, useEffect, useSyncExternalStore } from 'react';
import type { FilePreviewResult } from '../../../src/filePreview';
import { noSubscription } from './externalStore';
import type { ItemStatus } from './types';

/**
 * What a card draws: the host's answer, with a URL in place of a picture's
 * bytes. The `Blob` stays beside it for Copy, which hands a PNG over as it is.
 */
export type PreviewView =
  | Exclude<FilePreviewResult, { bytes: ArrayBuffer }>
  | { state: 'image'; url: string; blob: Blob; size: number };

/**
 * The answer as the card draws it. `makeUrl` is a parameter so the unit suite
 * can see which bytes and which type a URL was made from.
 */
export function previewView(
  result: FilePreviewResult,
  makeUrl: (blob: Blob) => string
): PreviewView {
  // `in` rather than a test of `state`: that member's state is itself a union,
  // and TypeScript does not take it out of the type on a negative test.
  if ('bytes' in result) {
    const blob = new Blob([result.bytes], { type: result.mime });
    return { state: result.state, url: makeUrl(blob), blob, size: result.size };
  }
  return result;
}

/**
 * Whether a card may ask for its file yet: once the call has answered.
 *
 * The card is drawn from the call, which reaches the panel BEFORE the call
 * runs - and in a message that writes a file and then shows it, before the
 * file exists. Read then, it came back missing and stayed that way after the
 * call succeeded. Waiting for the answer costs one stat's worth of time.
 *
 * `stopped` reads too: an interrupted turn may well have shown the file, and
 * if it did not the card says so.
 */
export function previewReadable(status: ItemStatus): boolean {
  return status === 'done' || status === 'stopped';
}

/**
 * Whether a card draws nothing at all: the call FAILED, which is a path with
 * no file behind it when it was made. A typo of the model's, corrected by its
 * next call; drawn, it left a broken card beside the right one while the
 * model, told "nothing was shown", believed there was one. Reported
 * 2026-10-14 by the first model to use it.
 *
 * What is left saying "no longer there" is a file shown successfully and
 * deleted since - the one case the sentence is true of.
 */
export function previewHidden(status: ItemStatus): boolean {
  return status === 'error';
}

export type FilePreviewStore = {
  get(id: string): PreviewView | undefined;
  /** A card asking: from now on an answer for it is kept. */
  want(id: string): void;
  receive(id: string, result: FilePreviewResult): void;
  /** The card has gone: free its URL, and drop any answer still on its way. */
  forget(id: string): void;
  subscribe(listener: () => void): () => void;
};

export function createFilePreviewStore(
  makeUrl: (blob: Blob) => string = (blob) => URL.createObjectURL(blob)
): FilePreviewStore {
  const views = new Map<string, PreviewView>();
  const wanted = new Set<string>();
  const listeners = new Set<() => void>();
  const release = (id: string) => {
    const previous = views.get(id);
    // Only a URL made here: a video's is the host's, and not ours to revoke.
    if (previous && 'blob' in previous) {
      URL.revokeObjectURL(previous.url);
    }
    views.delete(id);
  };
  return {
    get: (id) => views.get(id),
    want: (id) => {
      wanted.add(id);
    },
    receive(id, result) {
      // An answer for a card that has gone since it asked would make a URL
      // nothing ever revokes.
      if (!wanted.has(id)) {
        return;
      }
      release(id);
      views.set(id, previewView(result, makeUrl));
      for (const listener of listeners) {
        listener();
      }
    },
    forget(id) {
      wanted.delete(id);
      release(id);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/**
 * The store, and how a card asks the host for its file. Null where nothing
 * provides one - the preview page's bare transcript - and then a card stays
 * on its placeholder.
 */
export const FilePreviewContext = createContext<{
  store: FilePreviewStore;
  read: (id: string, path: string) => void;
} | null>(null);

/**
 * A card's file, asked for once `wanted` and dropped when the card goes.
 * Undefined until the host answers.
 */
export function useFilePreview(id: string, path: string, wanted: boolean): PreviewView | undefined {
  const context = useContext(FilePreviewContext);
  const view = useSyncExternalStore(context?.store.subscribe ?? noSubscription, () =>
    context?.store.get(id)
  );
  useEffect(() => {
    if (!context || !wanted) {
      return;
    }
    context.store.want(id);
    context.read(id, path);
    return () => context.store.forget(id);
  }, [context, id, path, wanted]);
  return view;
}
