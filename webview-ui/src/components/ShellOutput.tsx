import { memo, useLayoutEffect, useRef } from 'react';
import { outputHeading, plainOutput, useTaskOutput } from '../session/taskOutput';
import type { TaskOutputState } from '../session/taskOutput';
import { CodeHead } from './CodeBlock';

/** What stands in the box while there is no text to show. */
function emptyLine(state: TaskOutputState | undefined): string {
  if (state === 'unavailable') {
    return 'The output is no longer available.';
  }
  return state ? 'No output yet.' : 'Reading...';
}

/**
 * What a background command has printed, under the command in its open row.
 *
 * The code block's frame, so it reads as the same kind of thing as the command
 * above it and copies the same way, but not its highlighter: this is a log,
 * and colouring it as bash would invent structure that is not there.
 *
 * It follows the tail while the reader is at the bottom, which is where a log
 * is read from, and stays put once they scroll up to read something.
 *
 * Memoised on its two props: in the pin above the composer nothing between
 * here and `App` is, so without it every frame of a turn re-cleaned up to
 * 8 KiB of output that had not changed.
 */
export const ShellOutput = memo(function ShellOutput({ taskId, live }: { taskId: string; live: boolean }) {
  const state = useTaskOutput(taskId, live);
  const reading = state === 'unavailable' ? undefined : state;
  const pre = useRef<HTMLPreElement>(null);
  /** Whether the view was at the bottom when the reader last scrolled. */
  const following = useRef(true);
  const text = reading ? plainOutput(reading.output) : '';

  useLayoutEffect(() => {
    const element = pre.current;
    if (element && following.current) {
      element.scrollTop = element.scrollHeight;
    }
  }, [text]);

  return (
    <div className="code-block shell-output">
      <CodeHead label={outputHeading(reading)} text={text} copyLabel="Copy output" />
      <pre
        ref={pre}
        onScroll={(event) => {
          const element = event.currentTarget;
          following.current = element.scrollHeight - element.scrollTop - element.clientHeight < 8;
        }}
      >
        {text || <span className="shell-output-empty">{emptyLine(state)}</span>}
      </pre>
    </div>
  );
});
