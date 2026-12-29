/**
 * Where this session is working, as a row above the composer: the folder, the
 * branch, and a worktree pill when that folder is a linked worktree.
 *
 * The folder is not always the one the session was started in. A workspace can
 * hold repositories of its own, and a session rooted at the top writes into
 * whichever of them the work is in; an agent can also make a worktree of its
 * own repository beside it and write there - so when git is being read from
 * one of those, this row names that one and the tooltip carries both. The host
 * decides it from the files the session writes; `src/workFolder.ts` says why
 * an edit answers this and a read does not.
 *
 * A block in the pinned column, beside the plan pin and the live strips rather
 * than something drawn inside the composer - which is why `App.tsx` renders it
 * and `Composer` knows nothing about it. Two earlier shapes did draw it on the
 * composer's top border and both are gone; `main.css` carries what that cost.
 *
 * One thing here IS a control, and only in one state. Before anything has been
 * said, the worktree pill is an offer: press it and THIS session moves into a
 * worktree of its own - same tab, same window, and from then on the agent is
 * working somewhere the person is not. Once the conversation has started it
 * goes back to being a label, because the CLI takes its working directory once
 * and a running session cannot move.
 *
 * There is no `Local` pill. It would never change, and the two controls that answer the same question when
 * it is interesting - Remote and Device - are already in the row below and are
 * pressable. A pill that is always the same word is furniture.
 */

import type { ReactNode } from 'react';
import { displayName } from '../../../../src/filePaths';
import { BranchIcon, FolderIcon, WorktreeIcon } from '../icons';
import type { Checkout } from '../../../../src/types';

type Props = {
  /** Whether the reader wants the folder and the branch: the "Folder, branch, worktree" switch. */
  shown: boolean;
  /** What else stands in the row, at its other end. The row is there for it alone too. */
  children?: ReactNode;
  /** The session root. Empty until the host's `workspace` frame lands. */
  workspaceRoot: string;
  /** Undefined until the host has looked, and outside a repository. */
  checkout: Checkout | undefined;
  /**
   * Whether anything has been said yet. It decides whether the worktree pill
   * is an offer or a label - see above.
   */
  started: boolean;
  /** Move this session into a worktree of its own. */
  onWorktree: () => void;
};

export function ComposerPlace({ shown, children, ...place }: Props) {
  const card = shown && place.workspaceRoot !== '';
  if (!card && !children) {
    return null;
  }
  return (
    <div className="composer-place">
      {card && <PlaceCard {...place} />}
      {children}
    </div>
  );
}

function PlaceCard({ workspaceRoot, checkout, started, onWorktree }: Omit<Props, 'shown' | 'children'>) {
  const folder = displayName(workspaceRoot);
  // The branch beside it belongs to this repository rather than to the folder
  // the session was started in, so the folder pill has to name it - otherwise
  // the row reads as the workspace being on a branch that is not its own,
  // which is the report this came from. Both are in the tooltip: the session
  // still writes its transcript, its permissions and its `@` paths against the
  // folder, and that does not stop being worth knowing.
  const repo = checkout?.repo ? displayName(checkout.repo) : '';
  return (
    <div className="place-card">
      <span
        className="place-pill"
        data-tooltip={`Working in ${workspaceRoot}${repo ? `\nGit repository: ${checkout?.repo}` : ''}`}
      >
        <FolderIcon />
        <span className="place-text">{repo || folder}</span>
      </span>

      {/* Absent on a detached HEAD and outside a repository, rather than
          drawn with a placeholder: a pill reading "no branch" is a line of
          furniture on a row that has nothing else to say. */}
      {checkout?.branch && (
        <span
          className="place-pill"
          data-tooltip={`On branch ${checkout.branch}${repo ? ` in ${repo}` : ''}`}
        >
          <BranchIcon />
          <span className="place-text">{checkout.branch}</span>
        </span>
      )}

      {/* The one that earns its place by being rare: a worktree looks exactly
          like an ordinary checkout until two sessions fight over
          `.git/index`, and this is the only warning of it the panel gives. */}
      {checkout?.worktree && (
        <span
          className="place-pill place-worktree"
          data-tooltip={`${repo || 'This folder'} is a git worktree, not the main checkout`}
        >
          <WorktreeIcon />
          <span className="place-text">worktree</span>
        </span>
      )}

      {/* Not in one, and nothing said yet, so the offer stands. Gated on
          `checkout` as well: outside a repository there is nothing to make a
          worktree of, and the frame is undefined exactly there. And on the
          row being about the session's OWN folder: `onWorktree` branches
          that folder, so an offer drawn from a nested repository's checkout
          would run `git worktree add` somewhere the pill is not describing.
          It cannot arise today - the work only reaches a nested repository
          once the session has written a file, and `started` is true by then
          - which is exactly why it is written down rather than relied on.

          The tooltip says where it starts from, because git decides that and
          it surprises people: a worktree begins at HEAD, so whatever is
          uncommitted here does not come along. */}
      {checkout && !checkout.worktree && !checkout.repo && !started && (
        <button
          type="button"
          className="place-pill place-action"
          onClick={onWorktree}
          data-tooltip="Move this session to its own git worktree. Uncommitted changes stay here."
        >
          <WorktreeIcon />
          <span className="place-text">worktree</span>
        </button>
      )}
    </div>
  );
}
