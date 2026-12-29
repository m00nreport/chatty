import type { LiveSubagents, ToolItem } from '../session/reducer';
import { plural } from '../plural';
import { AgentBlock } from './AgentBlock';
import { ToolRow } from './ToolRow';
import { WorkflowBlock } from './WorkflowBlock';

/**
 * One line saying how much work is in flight, pinned above the composer and
 * expandable when the detail is wanted. The agents themselves are already
 * anchored in the transcript, so repeating them open by default cost a screen
 * of space to say what a single line says.
 *
 * Workflow runs count too. Everything a Workflow does is otherwise invisible
 * outside its own WorkflowBlock - without folding its agents in here, this
 * line went blind the moment work moved from the Agent tool into a Workflow,
 * even though that is exactly the same kind of "work in flight" this pin
 * exists to surface.
 *
 * Which is why the count is NOT worked out here: `liveSubagents` is the one
 * place that decides what "working" includes, and the live strip prints the
 * same number from the same object. They disagreed on screen for as long as
 * each did its own arithmetic.
 */
export function LiveAgents({ live, shells }: { live: LiveSubagents; shells: ToolItem[] }) {
  // Stays mounted with nothing in it rather than unmounting: a turn with
  // several short subagent bursts made it flash in and out repeatedly, and an
  // element that is not there cannot animate its own exit.
  //
  // A background command opens it too, but is not in `live.active`: that
  // also keeps the live strip up, and a dev server left running for an hour
  // is not the session working.
  const visible = live.active || shells.length > 0;

  const tools = live.agents.reduce(
    (total, node) => total + node.items.filter((item) => item.kind === 'tool').length,
    0
  );
  const said = [
    live.active && `${plural(live.count, 'subagent')} working`,
    shells.length > 0 && plural(shells.length, 'background command'),
  ].filter(Boolean);

  return (
    <details className={`live-agents${visible ? ' is-visible' : ''}`}>
      <summary>
        {/* Not the mascot: that is the main session's mark, and the live strip
            beside this one already wears it while subagents run - two
            identical faces side by side read as one thing said twice. */}
        <span className="spinner" />
        <span className="live-agents-label">{said.join(', ')}</span>
        {tools > 0 && (
          <span className="live-agents-count">
            {plural(tools, 'tool call')}
          </span>
        )}
        <span className="caret expand-caret" aria-hidden="true" />
      </summary>
      <div className="live-agents-body">
        {live.agents.map((node) => (
          <AgentBlock key={node.id} node={node} />
        ))}
        {live.workflows.map((workflow) => (
          <WorkflowBlock key={workflow.id} node={workflow} />
        ))}
        {shells.map((shell) => (
          <ToolRow key={shell.id} tool={shell} />
        ))}
      </div>
    </details>
  );
}
