import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ClaudeWatch, CLAUDE_WATCH_MS } from '../src/claudeWatch';

describe('waiting for Claude Code to be installed', () => {
  let installed: boolean;
  let said: string[];
  let watch: ClaudeWatch;

  beforeEach(() => {
    vi.useFakeTimers();
    installed = false;
    said = [];
    watch = new ClaudeWatch({
      installed: () => installed,
      missing: () => said.push('missing'),
      found: () => said.push('found'),
    });
  });

  afterEach(() => {
    watch.stop();
    vi.useRealTimers();
  });

  it('says nothing when it is there', () => {
    installed = true;
    expect(watch.check()).toBe(false);
    vi.advanceTimersByTime(CLAUDE_WATCH_MS * 3);
    expect(said).toEqual([]);
  });

  it('says it is missing once, however often it is asked', () => {
    expect(watch.check()).toBe(true);
    expect(watch.check()).toBe(true);
    vi.advanceTimersByTime(CLAUDE_WATCH_MS * 3);
    expect(said).toEqual(['missing']);
  });

  // The file is there from the first byte an installer writes, and running it
  // then fails.
  it('gives a copy that has just appeared one more look before running it', () => {
    watch.check();
    installed = true;
    vi.advanceTimersByTime(CLAUDE_WATCH_MS);
    expect(said).toEqual(['missing']);
  });

  it('notices an install by itself, whoever ran it, and stops looking', () => {
    watch.check();
    installed = true;
    vi.advanceTimersByTime(CLAUDE_WATCH_MS * 2);
    expect(said).toEqual(['missing', 'found']);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('notices one that landed between two looks when asked', () => {
    watch.check();
    installed = true;
    expect(watch.check()).toBe(false);
    vi.advanceTimersByTime(CLAUDE_WATCH_MS * 3);
    expect(said).toEqual(['missing', 'found']);
  });

  it('starts over when the copy goes away again', () => {
    watch.check();
    installed = true;
    vi.advanceTimersByTime(CLAUDE_WATCH_MS * 2);
    installed = false;
    expect(watch.check()).toBe(true);
    expect(said).toEqual(['missing', 'found', 'missing']);
  });

  it('stops with the tab', () => {
    watch.check();
    watch.stop();
    installed = true;
    vi.advanceTimersByTime(CLAUDE_WATCH_MS * 3);
    expect(said).toEqual(['missing']);
  });
});
