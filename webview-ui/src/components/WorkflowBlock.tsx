import { createContext, useContext, useMemo, useState } from 'react';
import type { RawMessage, WorkflowAgentProgress, WorkflowNode } from '../session/types';
import { modelNameFor } from '../../../src/sessionState';
import { plural } from '../plural';
import { ticks, workflowAgentLine } from '../session/workflowAgentLine';
import type { DisplayName } from '../session/workflowAgentLine';
import { createSessionFold } from '../session/reducer';
import type { WorkflowAgentPhase } from '../session/reducer';
import { useWorkflowAgentWork } from '../session/workflowAgentWork';
import { useNow } from '../session/clock';
import { AgentsContext, MAX_VISUAL_DEPTH, ModelsContext, statusWord } from './AgentBlock';
import { ContentItemList } from './ContentItems';

/**
 * Workflow runs are looked up by id, the same reason AgentsContext is: a
 * transcript item only carries the id of the workflow it anchors.
 */
export const WorkflowsContext = createContext<Record<string, WorkflowNode>>({});

export function WorkflowBlock({
  node,
  depth = 0,
}: {
  node: WorkflowNode;
  depth?: number;
}) {
  const indented = depth > 0 && depth <= MAX_VISUAL_DEPTH;
  const agentCount = node.agents.length;
  const models = useContext(ModelsContext);
  // See modelNameFor for why this is not a plain find.
  const displayName = (model: string) => modelNameFor(models, model);

  return (
    // Same visual language as AgentBlock - collapsed by default, uncontrolled
    // for the same reason: letting React drive `open` would fight the
    // reader's own toggle on every incoming task_progress snapshot.
    <details className={`agent${indented ? ' agent-nested' : ''}`}>
      <summary className="agent-summary">
        <span className="caret" aria-hidden="true" />
        <span className={`dot ${node.status}`} />
        <span className="agent-label">{node.label}</span>
        <span className="agent-meta">
          {statusWord(node.status)} · workflow
          {agentCount > 0 ? ` · ${plural(agentCount, 'agent')}` : ''}
        </span>
      </summary>
      <div className="agent-body">
        {agentCount === 0 ? (
          <div className="agent-empty">No agents yet.</div>
        ) : (
          <div className="workflow-agents">
            {node.phases.map((phase) => (
              <div
                className={`workflow-phase${phase.kind === 'child' ? ' workflow-phase-child' : ''}`}
                key={phase.index}
              >
                <div className="workflow-phase-title">
                  {phase.kind === 'child' && (
                    <span className="workflow-phase-badge">nested workflow</span>
                  )}
                  {phase.title}
                </div>
                {node.agents
                  .filter((agent) => agent.phaseIndex === phase.index)
                  .map((agent) => (
                    <WorkflowAgentRow
                      key={agent.index ?? agent.agentId}
                      agent={agent}
                      displayName={displayName}
                      live={node.status === 'running'}
                      depth={depth}
                    />
                  ))}
              </div>
            ))}
          </div>
        )}
      </div>
    </details>
  );
}

/**
 * The mark that opens a row, per phase. It carries the state now that the row
 * is columns: a tick and a cross say it at a glance and cost no column. The
 * tick is the plan pin's for a finished step - one glyph, one meaning - and a
 * stopped agent gets the neutral dot a stopped subagent does, not the tick:
 * its run ended before it did. Queued is the bare dot, waiting rather than
 * working.
 */
const MARK: Record<WorkflowAgentPhase, { className: string; glyph?: string }> = {
  running: { className: 'dot running' },
  queued: { className: 'dot' },
  done: { className: 'workflow-agent-mark', glyph: '✓' },
  stopped: { className: 'dot stopped' },
  failed: { className: 'workflow-agent-mark is-failed', glyph: '✕' },
};

/**
 * `is-done` dims the LABEL rather than the row: an opacity on the row
 * multiplies into every colour under it. A failure is never dimmed - it is
 * the one row worth reading.
 */
const ROW_CLASS: Record<WorkflowAgentPhase, string> = {
  running: '',
  queued: '',
  done: ' is-done',
  stopped: ' is-done',
  failed: ' is-failed',
};

/**
 * One agent's row. Its own component so that the clock redraws the rows that
 * are counting and nothing else - a whole block re-rendered every second for
 * one running agent, collapsed or not.
 */
function WorkflowAgentRow({
  agent,
  displayName,
  live,
  depth,
}: {
  agent: WorkflowAgentProgress;
  displayName: DisplayName;
  /** The run itself is still going. */
  live: boolean;
  depth: number;
}) {
  const [open, setOpen] = useState(false);
  // The RUN must be live as well as the row: a row the run never closed would
  // otherwise count up for as long as the tab is open.
  const now = useNow(live && ticks(agent));
  // What the row says, and what the hover says - see workflowAgentLine, which
  // exists because the finished row used to print the runtime's raw result
  // JSON.
  const line = workflowAgentLine(agent, displayName, now);
  const mark = MARK[line.phase];
  const cells = (
    <>
      {/* Labelled, because a glyph is not a word to anything reading the row
          aloud - and `aria-label`, since a `data-tooltip` is only drawn. */}
      <span className={mark.className} data-tooltip={line.phase} aria-label={line.phase}>
        {mark.glyph}
      </span>
      <span className="workflow-agent-label">{agent.label}</span>
      <span className="workflow-agent-cell workflow-agent-model">{line.columns.model}</span>
      <span className="workflow-agent-cell workflow-agent-tokens">{line.columns.tokens}</span>
      <span className="workflow-agent-cell workflow-agent-time">{line.columns.time}</span>
    </>
  );
  // Four aligned columns rather than a line of free text, which is what eight
  // rows of it needed to be readable.
  const rowClass = 'workflow-agent-row' + ROW_CLASS[line.phase];
  if (!agent.agentId) {
    // Not started, so nothing to open: a plain row with a blank caret, the
    // panel's usual way of saying so (ToolRow does the same).
    return (
      <div className={rowClass} data-tooltip={line.title}>
        <span className="caret is-blank" aria-hidden="true" />
        {cells}
      </div>
    );
  }
  return (
    // Opens like a subagent's box, and uncontrolled for the same reason: React
    // driving `open` would fight the reader's toggle on every snapshot.
    <details className="workflow-agent" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className={rowClass} data-tooltip={line.title}>
        <span className="caret" aria-hidden="true" />
        {cells}
      </summary>
      {open && (
        <div className="agent-body workflow-agent-body">
          <WorkflowAgentWorkList
            agentId={agent.agentId}
            live={live && line.phase === 'running'}
            depth={depth}
          />
        </div>
      )}
    </details>
  );
}

/**
 * Closes off an agent that has stopped writing, the way a replayed session is
 * closed off: its transcript ends wherever it ended, and a tool call cut off
 * mid-flight - a reload, the CLI ending - has no result coming to settle it.
 * One object, so the fold sees the same element every time it is appended.
 */
const WRITTEN: RawMessage = { type: 'companion_history_end' };

/**
 * What one agent did, drawn the way a subagent's box draws its own: its
 * frames folded by a fold of its own, kept out of the session's transcript,
 * its agent tree and its live counts - none of which this agent was ever part
 * of. Mounted only while the row is open.
 */
function WorkflowAgentWorkList({
  agentId,
  live,
  depth,
}: {
  agentId: string;
  /** Still writing, so worth asking again. */
  live: boolean;
  depth: number;
}) {
  const work = useWorkflowAgentWork(agentId, live);
  const [fold] = useState(createSessionFold);
  const frames = useMemo(
    () => (work === undefined || work === 'unavailable' ? [] : live ? work.frames : [...work.frames, WRITTEN]),
    [work, live]
  );
  if (work === undefined) {
    return <div className="agent-empty">Reading...</div>;
  }
  if (work === 'unavailable') {
    return <div className="agent-empty">{live ? 'No output yet.' : 'No transcript for this agent.'}</div>;
  }
  const view = fold.view(frames);
  if (view.main.length === 0) {
    return <div className="agent-empty">{live ? 'No output yet.' : 'No output.'}</div>;
  }
  // Its own agents and workflows, so a call it made still draws rather than
  // resolving against the session's and drawing nothing.
  return (
    <AgentsContext.Provider value={view.agentsById}>
      <WorkflowsContext.Provider value={view.workflowsById}>
        <ContentItemList items={view.main} depth={depth + 1} />
      </WorkflowsContext.Provider>
    </AgentsContext.Provider>
  );
}

/** Resolves a transcript anchor to the workflow it stands for. */
export function WorkflowAnchor({ id, depth }: { id: string; depth: number }) {
  const workflows = useContext(WorkflowsContext);
  const node = workflows[id];
  return node ? <WorkflowBlock node={node} depth={depth} /> : null;
}
