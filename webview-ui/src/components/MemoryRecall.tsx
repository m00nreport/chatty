import { createContext, useContext, useEffect } from 'react';
import { externalUrl } from '../../../src/links';
import { withoutBidiControls } from '../../../src/filePaths';
import { getVsCodeApi } from '../vscodeApi';
import { describeMemoryRecall, memoryBasename, memoryProse } from '../session/memoryRecall';
import type { ContentItem, RecalledMemory } from '../session/types';
import { Markdown } from './Markdown';

/**
 * What a recalled-memory row needs: bodies the host has already read, and how
 * to ask for one more - the shape `EditContext` had before its data moved to
 * `EditFactsContext`. Left mixed on purpose: the only reader of `request` is
 * the same component that reads `contents`, so splitting would buy no render.
 * What it did need was `request` being stable, since it is an effect
 * dependency in every row.
 */
export type MemoryRecallActions = {
  contents: ReadonlyMap<string, string>;
  request: (path: string) => void;
};

export const MemoryRecallContext = createContext<MemoryRecallActions>({
  contents: new Map<string, string>(),
  request: () => {},
});

type MemoryRecallNode = Extract<ContentItem, { kind: 'memoryRecall' }>;

function MemoryRow({ memory }: { memory: RecalledMemory }) {
  const { contents, request } = useContext(MemoryRecallContext);
  // A file-backed `select` entry arrives with no body - the SDK expects the
  // renderer to lazy-load it. `synthesize` and `organization` always carry
  // one already, so there is nothing to ask for.
  const needsFetch = memory.content === undefined && memory.scope !== 'organization';
  useEffect(() => {
    if (needsFetch) {
      request(memory.path);
    }
  }, [needsFetch, memory.path, request]);

  const name = memoryBasename(memory.path);
  const body = memory.content ?? contents.get(memory.path);
  const link = memory.scope === 'organization' ? externalUrl(memory.path) : undefined;

  return (
    <div className="memory-row">
      <span className={`memory-scope memory-scope-${memory.scope}`}>{memory.scope}</span>
      {link ? (
        <a
          className="memory-path"
          href={link}
          data-tooltip={withoutBidiControls(memory.path)}
          onClick={(event) => {
            // stopPropagation is not optional beside preventDefault here:
            // see the note in Markdown.tsx - the editor's own click listener
            // opens the href regardless, so without it the link opens twice.
            event.preventDefault();
            event.stopPropagation();
            getVsCodeApi().postMessage({ type: 'openLink', url: link });
          }}
        >
          {name}
        </a>
      ) : (
        <span className="memory-path" data-tooltip={withoutBidiControls(memory.path)}>
          {name}
        </span>
      )}
      {body && (
        <div className="memory-body">
          <Markdown text={memoryProse(body)} />
        </div>
      )}
    </div>
  );
}

/**
 * Where the CLI's own memory recall supervisor folded memory files into the
 * turn - collapsed by default, same as the Thinking and finished-Plan folds.
 * Alongside the compaction line, this is the other half of what silently
 * changes what the model knows between one message and the next.
 */
export function MemoryRecallFold({ node }: { node: MemoryRecallNode }) {
  const preview = describeMemoryRecall(node);

  return (
    <details className="fold">
      <summary>
        <span className="caret" aria-hidden="true" />
        <span className="fold-title">Recalled from memory</span>
        <span className="fold-preview">{preview}</span>
      </summary>
      <div className="fold-body memory-recall">
        {node.memories.map((memory, index) => (
          <MemoryRow key={`${memory.path}-${index}`} memory={memory} />
        ))}
      </div>
    </details>
  );
}
