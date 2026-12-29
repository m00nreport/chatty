import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AgentBlock, AgentsContext } from '../webview-ui/src/components/AgentBlock';
import { buildSessionView } from '../webview-ui/src/session/reducer';
import type { RawMessage } from '../webview-ui/src/session/types';

/**
 * A closed subagent box builds its row and nothing else. It used to hold
 * every row of its agent and rebuild them on each frame that agent emitted -
 * twice while it ran, because the pin above the composer mounts a second
 * copy - for content nobody had opened.
 */
describe('a collapsed subagent box', () => {
  const messages = [
    {
      type: 'assistant',
      parent_tool_use_id: null,
      message: {
        id: 'msg_main',
        role: 'assistant',
        content: [
          {
            type: 'tool_use',
            id: 'toolu_agent',
            name: 'Agent',
            input: { description: 'Look around', subagent_type: 'Explore', prompt: 'look' },
          },
        ],
      },
    },
    {
      type: 'assistant',
      parent_tool_use_id: 'toolu_agent',
      message: { id: 'msg_sub', role: 'assistant', content: [{ type: 'text', text: 'INSIDE-THE-BOX' }] },
    },
  ] as unknown as RawMessage[];

  it('draws its row and none of its body', () => {
    const view = buildSessionView(messages);
    const node = view.agentsById.toolu_agent;
    // The agent did say something: the box is not empty, it is closed.
    expect(node.items.length).toBeGreaterThan(0);
    const html = renderToStaticMarkup(
      createElement(AgentsContext.Provider, { value: view.agentsById }, createElement(AgentBlock, { node }))
    );
    expect(html).toContain('agent-summary');
    expect(html).toContain('Look around');
    expect(html).not.toContain('agent-body');
    expect(html).not.toContain('INSIDE-THE-BOX');
  });
});
