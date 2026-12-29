import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { trimForMemory } from '../webview-ui/src/session/reducer';
import type { RawMessage } from '../src/types';

/**
 * A message from the host reaches the transcript through `trimForMemory`, by
 * whichever door it came in.
 *
 * There are two doors and only one of them was trimmed. The live stream trims
 * every message as it arrives; the `history` branch handed the host's array
 * straight to `setMessages`, bodies and all. So a resumed session carried
 * every tool result it replayed - which is exactly the megabytes the trim
 * exists to prevent, reached by the other door. Found on 2026-08-25 while
 * fixing the sidecar half of the same bug.
 *
 * This reads `App.tsx` rather than rendering it, because the rule is about
 * where a message may be put and not about what appears on screen. The
 * statement, not the line: a call reformatted across four lines is the same
 * call.
 */
const root = path.join(__dirname, '..');
const APP = readFileSync(path.join(root, 'webview-ui', 'src', 'App.tsx'), 'utf8');

/** Every `setMessages(...)` call in the file, as source text. */
function setMessagesCalls(source: string): string[] {
  const calls: string[] = [];
  const opener = 'setMessages(';
  let from = 0;
  for (;;) {
    const start = source.indexOf(opener, from);
    if (start === -1) {
      return calls;
    }
    let depth = 0;
    let end = start + opener.length - 1;
    for (; end < source.length; end += 1) {
      if (source[end] === '(') {
        depth += 1;
      } else if (source[end] === ')') {
        depth -= 1;
        if (depth === 0) {
          break;
        }
      }
    }
    calls.push(source.slice(start, end + 1));
    from = end + 1;
  }
}

describe('what the host sends into the transcript', () => {
  it('is found at all - a rename must fail here, not go quiet', () => {
    expect(setMessagesCalls(APP).length).toBeGreaterThanOrEqual(4);
  });

  it('goes through trimForMemory, whichever door it came in by', () => {
    // A call that builds its own object literal is putting a row of the
    // panel's own making into the transcript - a plan pin, the echo of a user
    // turn - and there is no tool body in one to throw away. Everything else
    // came from the SDK and has to be trimmed.
    //
    // And a call that only takes rows OUT of what is already there brings
    // nothing in at all - the sign-in dropping the CLI's "Failed to
    // authenticate" row is one. Narrow on purpose: a filter with a spread or
    // anything from `incoming` beside it is still checked. `withoutSend` is
    // the same thing by name - a queued send taken back - and only in exactly
    // this shape, where the one thing from `incoming` is the key it removes.
    const removesOnly = (call: string) =>
      (call.includes('previous.filter(') && !/\.\.\.|incoming/.test(call)) ||
      /^setMessages\(\(previous\) => withoutSend\(previous, [\w.]+\)\)$/.test(call.trim());
    const fromHost = setMessagesCalls(APP).filter(
      (call) => !call.includes("type: '") && !removesOnly(call)
    );
    expect(fromHost.length).toBeGreaterThanOrEqual(2);
    for (const call of fromHost) {
      expect(call, `untrimmed: ${call.slice(0, 90)}`).toContain('trimForMemory');
    }
  });
});

describe('trimming a replayed transcript', () => {
  /** What `getSessionMessages` replays: a tool result with its whole body. */
  const replayed = (): RawMessage[] => [
    {
      type: 'user',
      parent_tool_use_id: null,
      message: {
        content: [
          { type: 'tool_result', tool_use_id: 'a', content: 'x'.repeat(40_000) },
        ],
      },
    } as unknown as RawMessage,
  ];

  it('throws the replayed bodies away, the same as a live one', () => {
    const trimmed = replayed().map(trimForMemory);
    expect(JSON.stringify(trimmed)).not.toContain('x'.repeat(100));
  });
});
