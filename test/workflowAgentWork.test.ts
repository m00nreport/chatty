import { describe, expect, it, vi } from 'vitest';
import { createWorkflowAgentStore } from '../webview-ui/src/session/workflowAgentWork';

const frame = (uuid: string) => ({ type: 'assistant', uuid });

/** A store with one row watching `a1`, and the reads it sent. */
function watched() {
  const read = vi.fn();
  const store = createWorkflowAgentStore(read);
  const close = store.watch('a1');
  return { store, read, close };
}

describe('what an open workflow agent row holds', () => {
  it('appends each read to the last, keeping the frames already folded', () => {
    const { store } = watched();
    store.take('a1', 0, { frames: [frame('u1')], next: 100, reset: false });
    const first = store.get('a1');
    store.take('a1', 100, { frames: [frame('u2')], next: 180, reset: false });
    const second = store.get('a1');
    if (first === 'unavailable' || second === 'unavailable' || !first || !second) {
      throw new Error('expected work');
    }
    expect(second.next).toBe(180);
    // The same element, so the row's fold sees an extension and folds one line.
    expect(second.frames[0]).toBe(first.frames[0]);
    expect(second.frames.map((f) => f.uuid)).toEqual(['u1', 'u2']);
  });

  it('keeps one read in flight, and asks again the moment it lands', () => {
    // The finished agent's last ask must not be swallowed by a poll already
    // on its way: that is how its final lines went missing for good.
    const { store, read } = watched();
    store.ask('a1');
    store.ask('a1');
    store.ask('a1');
    expect(read.mock.calls).toEqual([['a1', 0]]);
    store.take('a1', 0, { frames: [frame('u1')], next: 100, reset: false });
    expect(read.mock.calls).toEqual([['a1', 0], ['a1', 100]]);
    store.take('a1', 100, { frames: [frame('u2')], next: 180, reset: false });
    // Nothing was asked meanwhile, so nothing more goes out.
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('drops an answer for a read that did not start where the last one ended', () => {
    const { store } = watched();
    store.take('a1', 0, { frames: [frame('u1')], next: 100, reset: false });
    store.take('a1', 0, { frames: [frame('u1')], next: 100, reset: false });
    const held = store.get('a1');
    expect(held !== 'unavailable' && held?.frames).toHaveLength(1);
  });

  it('starts over when the file was rewritten', () => {
    const { store } = watched();
    store.take('a1', 0, { frames: [frame('u1'), frame('u2')], next: 200, reset: false });
    store.take('a1', 200, { frames: [frame('v1')], next: 40, reset: true });
    expect(store.get('a1')).toEqual({ frames: [frame('v1')], next: 40 });
  });

  it('says there is nothing only while there is nothing to show', () => {
    const { store } = watched();
    store.take('a1', 0, undefined);
    expect(store.get('a1')).toBe('unavailable');
    // The file appears a moment after the agent starts.
    store.take('a1', 0, { frames: [frame('u1')], next: 100, reset: false });
    // And a read that fails later does not blank out what is drawn.
    store.take('a1', 100, undefined);
    expect(store.get('a1')).toMatchObject({ next: 100 });
  });

  it('does not wake the row for a read that found nothing new', () => {
    const { store } = watched();
    store.take('a1', 0, { frames: [frame('u1')], next: 100, reset: false });
    const listener = vi.fn();
    store.subscribe(listener);
    store.take('a1', 100, { frames: [], next: 100, reset: false });
    expect(listener).not.toHaveBeenCalled();
  });

  it('lets go of what it read when the last row watching closes', () => {
    const { store, read, close } = watched();
    const second = store.watch('a1');
    store.take('a1', 0, { frames: [frame('u1')], next: 100, reset: false });
    close();
    expect(store.get('a1')).toMatchObject({ next: 100 });
    second();
    expect(store.get('a1')).toBeUndefined();
    // An answer for a closed row is let go with it, and reopening reads from 0.
    store.ask('a1');
    store.take('a1', 0, { frames: [frame('u1')], next: 100, reset: false });
    expect(store.get('a1')).toBeUndefined();
    store.watch('a1');
    store.ask('a1');
    expect(read).toHaveBeenLastCalledWith('a1', 0);
  });
});
