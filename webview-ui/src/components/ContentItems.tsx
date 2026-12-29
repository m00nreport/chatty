/**
 * The transcript: every kind of item it can hold, and which component draws
 * it. The kinds with something to explain live in files of their own beside
 * this one; what is left here is the list, the switchboard, and the small
 * things that have nowhere else to be.
 */
import { createContext, memo, useContext, useLayoutEffect, useRef, useState } from 'react';
import { groupForDisplay } from '../session/reducer';
import type { RenderNode } from '../session/reducer';
import type { ContentItem } from '../session/types';
import { clearedTitle } from '../session/conversationReset';
import { clockTime } from '../session/waiting';
import { splitReply } from '../../../src/replyQuote';
import type { TakenBack } from '../session/queuedEdit';
import { wakeupText, wakeupTitle } from '../session/wakeup';
import { AgentAnchor } from './AgentBlock';
import { useBookmark } from './Bookmarks';
import { CopyReply } from './CopyReply';
import { WorkflowAnchor } from './WorkflowBlock';
import { EditContext, FileEditRow } from './FileEdit';
import { FilePreview } from './FilePreview';
import { MemoryRecallFold } from './MemoryRecall';
import { McpCard } from './McpCard';
import { Markdown } from './Markdown';
import { ReplyHandoffContext } from './FadeSpan';
import { BookmarkIcon } from './icons';
import { handoffFade } from '../session/fade';
import { PeerMessage } from './PeerMessage';
import { SentImages } from './SentImages';
import { AnsweredQuestions } from './AnsweredQuestions';
import { FinishedPlan } from './FinishedPlan';
import { ToolGroup, ToolRow } from './ToolRow';
import { isRowOpen, rememberRow } from './openRows';
import { LEAVE_FALLBACK_MS } from './StreamingTool';
import { WorkWindow } from './WorkWindow';

/**
 * Re-exported because the reader is the transcript rather than a tool row: a
 * turn folded or open is what `ContentItemList` shows, and this is where its
 * callers already import from. The context itself lives with the group that
 * obeys it, and it is one object either way.
 */
export { ExpandToolsContext } from './ToolRow';

/**
 * The folded summary shows as much as the panel is wide. A character cap cut
 * the line short of the edge on a wide panel and still overflowed a narrow one,
 * so the truncation is left to CSS, which knows the actual width.
 */
function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * What the user said, and the offer to undo everything it led to.
 *
 * The button is on the message rather than in a menu because that is where the
 * question is asked - "put it back to before I said this" is about a point in
 * the conversation, not about a file.
 */
/**
 * The sends still waiting for a turn of their own, by uuid.
 *
 * A context rather than a prop because the bubble sits at the bottom of a
 * recursive render - through tool groups, agents and workflows - and threading
 * one list through every node to reach the two that care would be worse than
 * the indirection. Empty by default, which is what every lane that draws a
 * transcript without a live session (the preview, a resumed tab before its
 * first send) should see.
 */
export const QueuedSendsContext = createContext<readonly string[]>([]);

/**
 * Taking a queued send back. `cancel` asks the CLI, and with `edit` the
 * bubble's words and pictures go back into the composer once it has said yes
 * (`session/queuedEdit.ts`). `asking` is the sends still waiting on that
 * answer, so a second press does not ask twice. A no-op by default, for every
 * lane that draws a transcript with nothing queued.
 */
export type QueueActions = {
  cancel: (uuid: string, edit?: TakenBack) => void;
  asking: readonly string[];
};

export const QueueActionsContext = createContext<QueueActions>({ cancel: () => {}, asking: [] });

function UserTurn({ node }: { node: Extract<ContentItem, { kind: 'user' }> }) {
  const { rewindTo } = useContext(EditContext);
  const queued = useContext(QueuedSendsContext);
  const { cancel, asking } = useContext(QueueActionsContext);
  // Only a bubble this panel sent can be waiting: a replayed one has no uuid,
  // so the lookup is skipped rather than searching a list for `undefined`.
  const uuid = node.sendUuid;
  const waiting = uuid !== undefined && queued.includes(uuid);
  const askedBack = uuid !== undefined && asking.includes(uuid);
  // A reply to part of an answer went out with that part quoted ahead of it
  // (`replyQuote.ts`); it is drawn as a strip rather than as the `>` lines it
  // was sent as. Split here and not in the fold: Rewind finds its turn by the
  // text as sent, so `node.text` stays whole.
  const { quote, rest } = splitReply(node.text);
  return (
    <div className="turn-user">
      {node.images && <SentImages images={node.images} />}
      {quote !== undefined && (
        // Alone when the quote was the whole message: no gap under it then.
        <div
          className={rest ? 'turn-user-quote' : 'turn-user-quote turn-user-quote-alone'}
          data-tooltip={quote}
        >
          {quote}
        </div>
      )}
      {rest}
      {waiting && uuid !== undefined && (
        // The status while nobody is pointing at the message, the two ways to
        // take it back while somebody is - one slot, like Rewind's. Both only
        // ASK: the CLI says no once the message is in a turn, and then it
        // stays where it is.
        <span className="turn-queued">
          <span className="turn-queued-label">in queue</span>
          <span className="turn-queued-actions">
            {/* `aria-disabled` rather than `disabled` while the CLI answers:
                a disabled control gets no pointer events, so its hint would
                never show (`tooltipAnchors.test.ts`). The press is ignored
                here instead. */}
            <button
              type="button"
              className="turn-queued-action"
              aria-disabled={askedBack}
              data-tooltip="Move it back to the message box to edit"
              onClick={() =>
                askedBack || cancel(uuid, { text: node.text, ...(node.images ? { images: node.images } : {}) })
              }
            >
              Edit
            </button>
            <button
              type="button"
              className="turn-queued-action"
              aria-disabled={askedBack}
              aria-label="Remove from queue"
              data-tooltip="Remove from queue"
              onClick={() => askedBack || cancel(uuid)}
            >
              ×
            </button>
          </span>
        </span>
      )}
      {/* Not while the message is still waiting, which is what lets the two
          share one slot in the margin. It is also the honest offer: rewinding
          undoes what a turn CHANGED, and a message Claude has not taken has
          changed nothing yet. */}
      {node.turn !== undefined && !waiting && (
        <button
          type="button"
          className="turn-rewind"
          data-tooltip="Undo the file changes made since this message"
          onClick={() => rewindTo(node.turn as number, node.text)}
        >
          Rewind
        </button>
      )}
    </div>
  );
}

/**
 * A finished reply. Its own component for the one hook it needs: the reply
 * that just replaced the live one starts with the live one's fade, so its
 * newest words finish fading rather than snapping solid - see `handoffFade`.
 * Read once, when the row mounts; every other reply gets `NO_FADE`.
 */
function ReplyText({ text, depth }: { text: string; depth: number }) {
  const { key, on, toggle } = useBookmark(text);
  const own = depth === 0;
  const handoff = useContext(ReplyHandoffContext);
  // Read once, by the row mounting with it: the handoff stays in context, and
  // re-read by every reply on screen it re-faded any older one whose text
  // began with the same words. A finished reply's text does not change.
  const [fade] = useState(() => handoffFade(handoff.current, text, performance.now()));
  return (
    // `data-reply-source` is what `SelectionBar` offers Reply over: only
    // the conversation's own replies. What a subagent wrote was never said
    // to the user, and answering it in the main thread would be confusing.
    <div className="turn-text" data-reply-source={own ? '' : undefined} data-reply={own ? key : undefined}>
      <Markdown text={text} copyQuotes fade={fade} />
      {own && on && (
        // In the margin and always there, so a saved reply is seen in passing.
        <button
          type="button"
          className="turn-bookmarked"
          aria-label="Remove the bookmark"
          data-tooltip="Remove the bookmark"
          onClick={toggle}
        >
          <BookmarkIcon filled />
        </button>
      )}
      <div className="turn-actions">
        {own && !on && (
          <button type="button" className="turn-copy" data-tooltip="Save this reply to find it again" onClick={toggle}>
            Bookmark
          </button>
        )}
        <CopyReply text={text} />
      </div>
    </div>
  );
}

/**
 * Narration a work window has just taken in, drawn once more where it stood
 * and folding away: the window shows it as a line now, and the paragraph
 * was gone from one frame to the next. Leaves with the draft's
 * `draft-leave`, from its own measured height, while `bottomSlack` keeps
 * the window above it still. `takenIntoWindow` says which.
 */
export function LeavingNarration({ text, onGone }: { text: string; onGone: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    box.current?.style.setProperty('--leave-from', `${box.current.offsetHeight}px`);
    // In case no animation end comes: reduced motion draws it not at all.
    const timer = setTimeout(onGone, LEAVE_FALLBACK_MS);
    return () => clearTimeout(timer);
    // Once, as it starts to leave.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div
      ref={box}
      className="turn-text is-leaving"
      aria-hidden="true"
      onAnimationEnd={(event) => {
        if (event.animationName === 'draft-leave') {
          onGone();
        }
      }}
    >
      {/* No Copy: it is hidden from assistive tech and takes no clicks, and
          the button is positioned out of the flow, so the height it leaves
          from is the paragraph's either way. */}
      <Markdown text={text} />
    </div>
  );
}

/**
 * A thought, folded to its first line. Remembers being opened (`openRows`): a
 * work window forming around it mounts it again, inside the window.
 */
function ThinkingFold({ node }: { node: Extract<RenderNode, { kind: 'thinking' }> }) {
  const [open, setOpen] = useState(() => isRowOpen(node));
  return (
    <details
      className="fold thinking"
      open={open}
      onToggle={(event) => {
        const now = event.currentTarget.open;
        rememberRow(node, now);
        setOpen(now);
      }}
    >
      <summary>
        <span className="caret" aria-hidden="true" />
        <span className="fold-title">Thinking</span>
        <span className="fold-preview">{oneLine(node.text)}</span>
      </summary>
      <div className="fold-body">{node.text}</div>
    </details>
  );
}

/** A line across the transcript with a few words on it: a compaction, a `/clear`, a timer's turn. */
function Divider({ text, tooltip }: { text: string; tooltip: string }) {
  return (
    <div className="turn-compaction" data-tooltip={tooltip}>
      <span>{text}</span>
    </div>
  );
}

function NodeView({ node, depth }: { node: RenderNode; depth: number }) {
  if (node.kind === 'work') {
    return (
      <WorkWindow
        node={node}
        row={(item, open) =>
          // Narration is one line while the window is live, and itself once
          // the window is opened: hidden there on purpose, asked 2026-11-28.
          // A note is one quiet line either way, not the transcript's pill.
          item.kind === 'note' ? (
            <div className={item.failed ? 'work-note is-warn' : 'work-note'}>{item.text}</div>
          ) : item.kind === 'text' && !open ? (
            <div className="work-note">{oneLine(item.text)}</div>
          ) : (
            <NodeView node={item} depth={depth} />
          )
        }
      />
    );
  }
  if (node.kind === 'toolGroup') {
    return <ToolGroup tools={node.tools} />;
  }
  if (node.kind === 'agent') {
    return <AgentAnchor id={node.id} depth={depth} />;
  }
  if (node.kind === 'workflow') {
    return <WorkflowAnchor id={node.id} depth={depth} />;
  }
  if (node.kind === 'user') {
    return <UserTurn node={node} />;
  }
  if (node.kind === 'peer') {
    return <PeerMessage node={node} />;
  }
  if (node.kind === 'preview') {
    return <FilePreview node={node} />;
  }
  if (node.kind === 'note') {
    return <div className={node.failed ? 'turn-note is-warn' : 'turn-note'}>{node.text}</div>;
  }
  if (node.kind === 'mcp') {
    return <McpCard />;
  }
  if (node.kind === 'warning') {
    return <div className="turn-note is-warn">{node.text}</div>;
  }
  if (node.kind === 'waiting') {
    return (
      <div
        className={`turn-note${node.tone === 'quiet' ? '' : ` is-${node.tone}`}`}
        data-tooltip={node.title}
      >
        {node.text}
      </div>
    );
  }
  if (node.kind === 'compaction') {
    // The line is a divider either way. With the summary the CLI replayed
    // after it, it is also a fold - collapsed, same as Thinking and the
    // memory recall: what the model now remembers is one click away rather
    // than a wall of "This session is being continued..." in a user bubble.
    if (node.summary === undefined) {
      return <Divider text={node.text} tooltip={node.title} />;
    }
    return (
      <details className="fold compaction">
        <summary className="turn-compaction" data-tooltip={node.title}>
          <span className="caret" aria-hidden="true" />
          <span>{node.text}</span>
        </summary>
        <div className="fold-body compaction-summary">
          <Markdown text={node.summary} />
        </div>
      </details>
    );
  }
  if (node.kind === 'cleared') {
    // The compaction's divider, because it marks the same thing harder:
    // nothing above this line is in the model's context at all.
    return <Divider text="Conversation cleared" tooltip={clearedTitle(node, clockTime)} />;
  }
  if (node.kind === 'wakeup') {
    // The same divider again: it stands where the user's bubble would, and
    // says the turn under it was started by a timer instead.
    return <Divider text={wakeupText(node, clockTime)} tooltip={wakeupTitle(node, clockTime)} />;
  }
  if (node.kind === 'memoryRecall') {
    return <MemoryRecallFold node={node} />;
  }
  if (node.kind === 'text') {
    return <ReplyText text={node.text} depth={depth} />;
  }
  if (node.kind === 'thinking') {
    return <ThinkingFold node={node} />;
  }
  if (node.kind === 'plan') {
    return <FinishedPlan items={node.items} stats={node.stats} />;
  }
  if (node.kind === 'questions') {
    return <AnsweredQuestions node={node} />;
  }
  if (node.kind === 'edit') {
    return <FileEditRow item={node} />;
  }
  return <ToolRow tool={node} />;
}

/**
 * Blocks already grouped, memoized on the array.
 *
 * The main transcript passes these itself: App groups `view.main` once, reads
 * the count for the window over it (`session/transcriptWindow.ts`, which keeps
 * the BROWSER's share of a long session bounded - the larger one) and hands
 * over the newest slice. The array only changes when `view.main` does or the
 * window moves, so this bails out on every other render of App.
 */
function RenderNodeListView({ nodes, depth = 0 }: { nodes: RenderNode[]; depth?: number }) {
  return (
    <>
      {nodes.map((node) => (
        <NodeView key={node.id} node={node} depth={depth} />
      ))}
    </>
  );
}

export const RenderNodeList = memo(RenderNodeListView);

/**
 * A transcript of items, memoized on the array it draws - what a subagent's
 * and a workflow agent's boxes draw theirs with.
 *
 * `items` comes off the fold, which hands an array back UNCHANGED whenever a
 * frame did not write into it - every progress snapshot from a working
 * subagent, several a second. So this bails out both on a render for some
 * other reason and on most arriving frames. Every one of those used to re-run
 * the render function of every row in the session, since nothing here was
 * memoized.
 *
 * `groupForDisplay` is deliberately NOT wrapped in a `useMemo` of its own.
 * This body runs only when `memo` lets a changed `items` through, which is the
 * one case a `useMemo` keyed on `items` would also recompute - so it would
 * cache nothing and cost a hook slot.
 */
function ContentItemListView({ items, depth = 0 }: { items: ContentItem[]; depth?: number }) {
  return <RenderNodeList nodes={groupForDisplay(items)} depth={depth} />;
}

export const ContentItemList = memo(ContentItemListView);
