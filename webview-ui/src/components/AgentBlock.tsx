import { createContext, useContext, useState } from 'react';
import type { AgentNode } from '../session/types';
import type { DisplayName } from '../session/workflowAgentLine';
import { countDescendants } from '../session/reducer';
import { formatTokens } from '../session/usage';
import type { ModelChoice } from '../../../src/types';
import { modelNameFor } from '../../../src/sessionState';
import { describeSpan } from '../../../src/duration';
import { plural } from '../plural';
import { effortLabel } from './Composer/labels';
import { ContentItemList } from './ContentItems';
import { BackgroundButton, StopButton } from './StopButton';

/**
 * Subagents are looked up by id rather than passed down, because a transcript
 * item only carries the id of the agent it anchors and the tree can nest.
 */
export const AgentsContext = createContext<Record<string, AgentNode>>({});

/**
 * The model catalogue, so an agent or workflow row can say `Sonnet 5` where
 * the wire says `claude-sonnet-5` or `sonnet`.
 *
 * A context rather than a prop because both are drawn from a transcript item
 * that carries only an id - the same reason AgentsContext exists - and the
 * rows are three components deep. Empty by default, and an empty catalogue
 * simply leaves the wire id showing, which is what the rows did before.
 */
export const ModelsContext = createContext<ModelChoice[]>([]);

/** Past this depth the indent would eat a narrow tab, so nesting reads as a count. */
export const MAX_VISUAL_DEPTH = 3;

/** Shared with WorkflowBlock - both anchor kinds carry the same ItemStatus. */
export function statusWord(status: AgentNode['status']): string {
  if (status === 'running') {
    return 'running';
  }
  if (status === 'stopped') {
    return 'stopped';
  }
  return status === 'error' ? 'failed' : 'done';
}

/** What the row says after the agent type, in order. */
export function agentFacts(
  node: AgentNode,
  depth: number,
  displayName: DisplayName = () => undefined
): string[] {
  const toolCount = node.items.filter((item) => item.kind === 'tool').length;
  const facts = [statusWord(node.status)];
  // Only ever present when the dispatch explicitly overrode the model - see
  // AgentNode.model. Absent means "inherited the session default", not
  // "unknown", so there is nothing to show in that case. Effort likewise.
  if (node.model) {
    facts.push(displayName(node.model) ?? node.model);
  }
  if (node.effort) {
    facts.push(`${effortLabel(node.effort).toLowerCase()} effort`);
  }
  if (toolCount > 0) {
    facts.push(plural(toolCount, 'tool call'));
  }
  // From task_progress.usage while running, task_notification.usage once
  // settled - see AgentNode.usage. Absent until the first one arrives. The
  // live reading does NOT need `agentProgressSummaries`, which this comment
  // used to say: with it off the frames still carry usage (12 of 12,
  // `scripts/probe-agent-summaries.mjs --off`), and only the line of words
  // goes.
  if (node.usage) {
    facts.push(`${formatTokens(node.usage.tokens)} tokens`);
    facts.push(describeSpan(node.usage.durationMs));
  }
  // A collapsed row only ever showed its OWN tool count - a subagent that
  // quietly spawned a fan-out of its own looked no different from one with
  // nothing running inside it. Matches the official CLI's own "(+N)" badge
  // for a subagent-panel row that still has descendants.
  const descendants = countDescendants(node);
  if (descendants > 0) {
    facts.push(`(+${descendants})`);
  }
  if (depth > MAX_VISUAL_DEPTH) {
    facts.push(`depth ${depth}`);
  }
  return facts;
}

export function AgentBlock({
  node,
  depth = 0,
}: {
  node: AgentNode;
  depth?: number;
}) {
  const indented = depth > 0 && depth <= MAX_VISUAL_DEPTH;
  const models = useContext(ModelsContext);
  const facts = agentFacts(node, depth, (model) => modelNameFor(models, model));
  // Read OFF the element, never written to it - see below. Whether the box
  // has EVER been opened, not whether it is open now: once built, the body
  // stays mounted, so a nested box or a diff opened inside it is still open
  // when the reader comes back (found in review, 2026-11-21).
  const [opened, setOpened] = useState(false);

  return (
    // Collapsed by default, and deliberately uncontrolled: a running agent
    // expanded on its own filled the screen, and letting React drive `open`
    // would also fight the user's own toggle on every incoming message.
    //
    // The body is built once the box is first opened, and not before. A
    // closed box used to hold every
    // row of its agent - each reply's Markdown, each edit's whole diff - and
    // rebuild them on every frame that agent emitted, twice while it ran
    // because the pin above the composer mounts a second copy. Measured
    // 2026-11-21 on stored sessions: 2-6ms and 11-76KB of markup per agent,
    // none of it on screen. Its rows also asked the host about paths and
    // edit ranges nobody had looked at. The price is that find-in-panel does
    // not reach inside a box nobody has opened, the trade the transcript
    // window already made.
    <details
      className={`agent${indented ? ' agent-nested' : ''}`}
      onToggle={(event) => {
        // Its own toggle only: a box nested in this one's body is a
        // `<details>` too.
        if (event.target === event.currentTarget && event.currentTarget.open) {
          setOpened(true);
        }
      }}
    >
      <summary className="agent-summary">
        <span className="caret" aria-hidden="true" />
        <span className={`dot ${node.status}`} />
        <span className={`agent-label${node.skill ? ' agent-label-skill' : ''}`}>
          {node.label}
        </span>
        {/* Before the meta, because DOM order is what puts it in the gap
            between the label and the figures. It takes the leftover width and
            ellipsises, so the row - and the card - are the same height whether
            an agent is running or not. */}
        {node.status === 'running' && node.progressSummary && (
          <span className="agent-progress" data-tooltip={node.progressSummary}>
            {node.progressSummary}
          </span>
        )}
        <span className="agent-meta">
          {node.subagentType} - {facts.join(' - ')}
        </span>
        {node.status === 'running' && node.movable && <BackgroundButton toolUseIds={[node.id]} what="this subagent" />}
        {node.status === 'running' && node.taskId && (
          <StopButton taskId={node.taskId} tooltip="Stop this subagent" />
        )}
      </summary>
      {opened && (
        <div className="agent-body">
          {node.items.length === 0 && node.children.length === 0 ? (
            <div className="agent-empty">No output yet.</div>
          ) : (
            <ContentItemList items={node.items} depth={depth + 1} />
          )}
        </div>
      )}
    </details>
  );
}

/** Resolves a transcript anchor to the agent it stands for. */
export function AgentAnchor({ id, depth }: { id: string; depth: number }) {
  const agents = useContext(AgentsContext);
  const node = agents[id];
  return node ? <AgentBlock node={node} depth={depth} /> : null;
}
