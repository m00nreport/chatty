import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { describeSessionAge } from '../../../src/duration';
import { groupOf, type GroupAction, type SessionGroup } from '../../../src/sessionGroups';
import type { SessionSummary } from '../../../src/types';
import { KEY } from '../keys';
import { ArchiveIcon, FolderIcon, ICON_SIZE, PencilIcon, TrashIcon, UnarchiveIcon } from './icons';

/**
 * One row: the reopen button, plus its actions revealed on hover or focus.
 *
 * A recent row offers a group, rename, archive and delete; an archived one
 * offers bringing it back and delete. Renaming waits until it is back - it is a
 * folded list of things put away, not a second place to tidy them.
 */
function HistoryRow({
  session,
  archived,
  onResume,
  onRename,
  onGroup,
  onArchive,
  onDelete,
}: {
  session: SessionSummary;
  archived: boolean;
  onGroup: (sessionId: string) => void;
  onResume: (sessionId: string) => void;
  onRename: (sessionId: string, title: string) => void;
  onArchive: (sessionId: string, archived: boolean) => void;
  onDelete: (sessionId: string, summary: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(session.summary);
  // Escape must never commit: removing a focused input can still fire a
  // native blur afterwards, so the commit-on-blur handler checks this first.
  const skipBlurRef = useRef(false);

  if (editing) {
    return (
      <div className="history-row is-editing">
        <input
          className="history-rename-input"
          autoFocus
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onFocus={(event) => event.currentTarget.select()}
          onKeyDown={(event) => {
            if (event.key === KEY.enter) {
              event.currentTarget.blur();
            } else if (event.key === KEY.escape) {
              skipBlurRef.current = true;
              setEditing(false);
            }
          }}
          onBlur={() => {
            if (skipBlurRef.current) {
              skipBlurRef.current = false;
              return;
            }
            setEditing(false);
            const trimmed = draft.trim();
            if (trimmed && trimmed !== session.summary) {
              onRename(session.sessionId, trimmed);
            }
          }}
        />
      </div>
    );
  }

  return (
    <div className="history-row">
      <button
        className="history-open"
        onClick={() => onResume(session.sessionId)}
        data-tooltip={
          session.startedRemotely
            ? `Reopen ${session.summary} - started outside this window`
            : `Reopen ${session.summary}`
        }
      >
        <span className="history-summary">{session.summary}</span>
        {/* One span rather than a badge of its own, which is what keeps this to
            no new CSS: the marker inherits the dim treatment the age already
            has, and a row that grows by one word cannot wrap. */}
        <span className="history-when">
          {describeSessionAge(session.lastModified, session.startedRemotely)}
        </span>
      </button>
      <div className="history-actions">
        {archived ? (
          <button
            type="button"
            className="history-action"
            onClick={() => onArchive(session.sessionId, false)}
            data-tooltip="Unarchive"
            aria-label="Unarchive session"
          >
            <UnarchiveIcon />
          </button>
        ) : (
          <>
            <button
              type="button"
              className="history-action"
              onClick={() => onGroup(session.sessionId)}
              data-tooltip="Move to a group"
              aria-label="Move session to a group"
            >
              <FolderIcon size={ICON_SIZE.rowAction} />
            </button>
            <button
              type="button"
              className="history-action"
              onClick={() => {
                setDraft(session.summary);
                setEditing(true);
              }}
              data-tooltip="Rename"
              aria-label="Rename session"
            >
              <PencilIcon />
            </button>
            <button
              type="button"
              className="history-action"
              onClick={() => onArchive(session.sessionId, true)}
              data-tooltip="Archive"
              aria-label="Archive session"
            >
              <ArchiveIcon />
            </button>
          </>
        )}
        <button
          type="button"
          className="history-action"
          onClick={() => onDelete(session.sessionId, session.summary)}
          data-tooltip="Delete"
          aria-label="Delete session"
        >
          <TrashIcon />
        </button>
      </div>
    </div>
  );
}

/** A group's heading, with its two buttons, and its sessions under it. */
function HistoryGroup({
  group,
  count,
  onAction,
  children,
}: {
  group: SessionGroup;
  count: number;
  onAction: (id: string, action: GroupAction) => void;
  children: ReactNode;
}) {
  // What the host was last told, which answers only after it has listed the
  // sessions again: a group opened right after folding it is told as well.
  const told = useRef(Boolean(group.closed));
  useEffect(() => {
    told.current = Boolean(group.closed);
  }, [group.closed]);
  // On the heading, which is what folds the group: the press is not that.
  const press = (action: GroupAction) => (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    onAction(group.id, action);
  };
  return (
    <details
      className="fold history-group"
      open={!group.closed}
      onToggle={(event) => {
        const { open } = event.currentTarget;
        if (open === told.current) {
          told.current = !open;
          onAction(group.id, open ? 'open' : 'close');
        }
      }}
    >
      <summary className="history-title">
        <span className="caret" aria-hidden="true" />
        <span className="history-group-name">{group.name}</span>
        <span>({count})</span>
        <span className="history-actions">
          <button type="button" className="history-action" onClick={press('rename')} data-tooltip="Rename" aria-label={`Rename the group ${group.name}`}>
            <PencilIcon />
          </button>
          <button
            type="button"
            className="history-action"
            onClick={press('delete')}
            data-tooltip="Delete the group. Its sessions stay."
            aria-label={`Delete the group ${group.name}. Its sessions stay.`}
          >
            <TrashIcon />
          </button>
        </span>
      </summary>
      <div className="history-archive-rows">{children}</div>
    </details>
  );
}

/**
 * Past sessions in this workspace.
 *
 * It lives in the empty state because that is where the question is asked: a
 * tab opens blank, and "carry on from yesterday" is as likely as "start
 * something new". Once a session has anything in it this is gone.
 *
 * The reader's own groups stand first, open or folded as they were left. The
 * archived ones sit folded under the recent ones, closed on every new tab: put
 * away is the point, and a closed fold costs one line.
 */
export function SessionHistory({
  sessions,
  archived,
  groups,
  onResume,
  onRename,
  onGroup,
  onGroupAction,
  onArchive,
  onDelete,
}: {
  sessions: SessionSummary[];
  archived: SessionSummary[];
  groups: SessionGroup[];
  onGroup: (sessionId: string) => void;
  onGroupAction: (id: string, action: GroupAction) => void;
  onResume: (sessionId: string) => void;
  onRename: (sessionId: string, title: string) => void;
  onArchive: (sessionId: string, archived: boolean) => void;
  onDelete: (sessionId: string, summary: string) => void;
}) {
  if (sessions.length === 0 && archived.length === 0 && groups.length === 0) {
    return null;
  }

  const row = (session: SessionSummary, isArchived: boolean) => (
    <HistoryRow
      key={session.sessionId}
      session={session}
      archived={isArchived}
      onResume={onResume}
      onRename={onRename}
      onGroup={onGroup}
      onArchive={onArchive}
      onDelete={onDelete}
    />
  );
  const recent = sessions.filter(({ sessionId }) => !groupOf(groups, sessionId));

  return (
    <div className="history">
      {groups.map((group) => {
        const own = sessions.filter(({ sessionId }) => group.sessions.includes(sessionId));
        return (
          <HistoryGroup key={group.id} group={group} count={own.length} onAction={onGroupAction}>
            {own.map((session) => row(session, false))}
          </HistoryGroup>
        );
      })}
      {recent.length > 0 && <div className="history-title">Recent sessions</div>}
      {recent.map((session) => row(session, false))}
      {archived.length > 0 && (
        <details className="fold history-archive">
          <summary className="history-title">
            <span className="caret" aria-hidden="true" />
            <span>Archived ({archived.length})</span>
          </summary>
          <div className="history-archive-rows">
            {archived.map((session) => row(session, true))}
          </div>
        </details>
      )}
    </div>
  );
}
