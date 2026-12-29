import { createContext, useContext, useState } from 'react';
import type { ToolItem } from '../session/reducer';
import type { ItemStatus } from '../session/types';
import { webResultLine } from '../session/webResult';
import { CodeBlock } from './CodeBlock';
import { ShortPath } from './FileEdit';
import { isRowOpen, rememberRow } from './openRows';
import { ShellOutput } from './ShellOutput';
import { BackgroundButton, StopButton } from './StopButton';
import { WebSources } from './WebSources';
import { longRunning } from '../session/longRunning';
import { useLongRunning } from '../useLongRunning';

/** The grammar for a shell call's command; anything else is shown plain. */
const SHELL_TOOLS = new Map([
  ['Bash', 'bash'],
  ['PowerShell', 'powershell'],
]);

/**
 * Calls whose summary is a file path, drawn the way a changed file's is: the
 * name stays in view and the full path is on hover.
 */
const PATH_TOOLS = new Set(['Read']);

/**
 * One tool call, and the run of them it usually arrives in.
 *
 * Their own file because the row and the group are the only pair in the
 * transcript that has to be read together: a run of calls is folded by
 * default, and every question about what a reader can see is a question about
 * the two of them at once.
 *
 * The row opens, like Thinking beside it, onto its input in full: the line is
 * cut at the panel's edge and flattened to one line, which is exactly the
 * command anyone wants to read or copy. Every row with an input opens, not
 * only the ones that overflow - whether it overflows is the panel's width, and
 * a row that opens at one width and not at another is no affordance. The body
 * is built only while open: a long session has hundreds of rows, and
 * highlighting every hidden command on every frame would also push the
 * replies' own code blocks out of the highlight cache.
 */
export function ToolRow({ tool }: { tool: ToolItem }) {
  const [open, setOpen] = useState(() => isRowOpen(tool));
  const running = tool.status === 'running';
  // A lone row never says "running", but it is where a call is first seen:
  // its start is kept from here, so the run or window it becomes names it at
  // once if it has already run a second (`session/longRunning.ts`). No wake
  // is needed, as nothing on this row changes when it gets there.
  longRunning([tool], performance.now());
  const line = (
    <>
      <ToolLineParts
        status={tool.status}
        name={tool.name}
        summary={tool.summary}
        detail={tool.detail}
        meta={tool.web ? webResultLine(tool.web) : ''}
      />
      {/* A background command outlives the turn, and Stop on the composer
          deliberately leaves it running - a dev server is not the turn. This
          is the one place that stops it. */}
      {tool.taskId && running && <StopButton taskId={tool.taskId} tooltip="Stop this command" />}
      {tool.movable && running && <BackgroundButton toolUseIds={[tool.id]} what="this command" />}
    </>
  );
  return (
    <div className={tool.web ? 'tool tool-web' : 'tool'}>
      {tool.summary ? (
        <details
          className="fold"
          open={open}
          onToggle={(event) => {
            const now = event.currentTarget.open;
            rememberRow(tool, now);
            setOpen(now);
          }}
        >
          <summary className="tool-line">
            <span className="caret" aria-hidden="true" />
            {line}
          </summary>
          {open && (
            <div className="fold-body tool-detail md">
              <CodeBlock text={tool.detail} hint={SHELL_TOOLS.get(tool.name)} />
              {tool.taskId && <ShellOutput taskId={tool.taskId} live={running} />}
            </div>
          )}
        </details>
      ) : (
        <div className="tool-line">
          {/* Nothing to open, but the caret's width is kept so this dot sits
              in the column every other row's dot does. */}
          <span className="caret is-blank" aria-hidden="true" />
          {line}
        </div>
      )}
      {tool.web?.mode === 'search' && <WebSources sources={tool.web.sources} />}
    </div>
  );
}

/**
 * The line itself: where the call stands, what it is, what it was given and
 * what it cost. Shared with the call still being written (`StreamingTool`), so
 * the two cannot drift apart before the one replaces the other.
 */
export function ToolLineParts({
  status,
  name,
  summary,
  detail,
  meta = '',
}: {
  status: ItemStatus;
  name: string;
  summary: string;
  /** The input uncut. A path row draws from it: the summary stops at 400 characters, and the rtl clip would show the tail of the cut. */
  detail?: string;
  meta?: string;
}) {
  return (
    <>
      <span className={`dot ${status}`} />
      <span className="tool-name">{name}</span>
      {PATH_TOOLS.has(name) && (detail || summary) ? (
        <ShortPath className="tool-summary" path={detail || summary} />
      ) : (
        <span className="tool-summary">{summary}</span>
      )}
      {meta && <span className="tool-meta">{meta}</span>}
    </>
  );
}

/**
 * Whether a run of tool calls arrives open. The Appearance switch, delivered
 * as a context rather than threaded down: a group sits under a turn, and a
 * turn can sit inside a subagent inside a subagent, so the prop would have to
 * be carried through every node type on the way for the sake of one boolean.
 *
 * False is the right default for a reader that has no provider - a transcript
 * folded is the shape this panel has always had.
 */
export const ExpandToolsContext = createContext(false);

/**
 * Runs the reader expanded, by their first call's id - the key the run is
 * drawn under. A run inside a work window unmounts each time the window
 * folds, and came back closed.
 */
const openGroups = new Set<string>();

export function ToolGroup({ tools }: { tools: ToolItem[] }) {
  const key = tools[0]?.id ?? '';
  const expand = useContext(ExpandToolsContext);
  /**
   * Open state kept here rather than left to the DOM, so that flicking the
   * switch reaches the groups already on screen - a setting that only applies
   * to the next tool call is a setting that appears not to work.
   *
   * Comparing `expand` with the last one seen is what does that, and it is
   * also why this is safe to control:
   * `expand` is a boolean, so it changes when the switch is flicked and at no
   * other time. A message streaming in re-renders this with the same value,
   * React writes nothing, and the fold the reader opened by hand stays open -
   * which is the trap `<details>` under React sets, and what AgentBlock avoids
   * by staying uncontrolled.
   *
   * Arrives open as well when it holds a row the reader had open: that is the
   * group a lone row just became, and closing it would hide the very line
   * they were reading.
   */
  const [open, setOpen] = useState(() => expand || openGroups.has(key) || tools.some(isRowOpen));
  const [seen, setSeen] = useState(expand);
  if (seen !== expand) {
    setSeen(expand);
    setOpen(expand);
  }

  // Named only once a call has run for a second: most end sooner, and the
  // words flickered on every call of a run - `session/longRunning.ts`.
  const long = useLongRunning(tools);
  const running = tools.filter((tool) => long.has(tool.id)).length;
  const failed = tools.filter((tool) => tool.status === 'error').length;
  const parts = [`${tools.length} tool calls`];
  if (running > 0) {
    parts.push(`${running} running`);
  }
  if (failed > 0) {
    parts.push(`${failed} failed`);
  }
  // A background command keeps its Stop on the line that stands for it, as
  // on its own row: folded into the run, it was a click deeper than the turn
  // that started it.
  const stoppable = tools.filter((tool) => tool.taskId && tool.status === 'running');
  const movable = tools.filter((tool) => tool.movable && tool.status === 'running').map((tool) => tool.id);

  return (
    <details
      // `tool-group`: it replaces the lone row it grew from, so main.css
      // keeps the entrance off it.
      className="fold tool-group"
      open={open}
      onToggle={(event) => {
        const now = event.currentTarget.open;
        if (now) {
          openGroups.add(key);
        } else {
          openGroups.delete(key);
        }
        setOpen(now);
      }}
    >
      {/* `tool-line` and `tool-summary`: one line however narrow, the way a
          call's own row is - a run is a row of the live work window, which
          is sized for one-line rows. */}
      <summary className="tool-line">
        <span className="caret" aria-hidden="true" />
        <span className="tool-summary">{parts.join(' · ')}</span>
        {/* Before the Stops, or it would push them aside as the row is
            pointed at and take a click meant for one. */}
        <BackgroundButton
          toolUseIds={movable}
          what={movable.length === 1 ? 'this command' : `these ${movable.length} commands`}
        />
        {stoppable.map((tool) => (
          <StopButton key={tool.id} taskId={tool.taskId!} tooltip="Stop this command" />
        ))}
      </summary>
      <div className="fold-body tools">
        {tools.map((tool) => (
          <ToolRow key={tool.id} tool={tool} />
        ))}
      </div>
    </details>
  );
}
