/**
 * The two lists that open above the textarea - `/` for a command, `@` for a
 * file. Two components in one file because they are one control drawn twice:
 * the same `.mentions` box, the same highlight, the same reason for
 * `onMouseDown` rather than `onClick`.
 *
 * Only ever one of them is on screen. Which, and what is in it, is
 * `useMentions`; this is only the drawing.
 */

import type { CommandChoice } from '../../../../src/types';
import { displayName, withoutBidiControls } from '../../../../src/filePaths';

type CommandProps = {
  commands: CommandChoice[];
  highlight: number;
  onHighlight: (index: number) => void;
  onPick: (chosen: CommandChoice) => void;
};

export function CommandPopup({ commands, highlight, onHighlight, onPick }: CommandProps) {
  if (commands.length === 0) {
    return null;
  }
  return (
    <div className="mentions">
      {commands.map((entry, index) => (
        <button
          // A rule above the first row of each new pile. The label on the
          // right says which pile a row is in; the line says where one
          // ends, which a label on every row cannot.
          className={`mention${index === highlight ? ' active' : ''}${
            index > 0 && entry.group !== commands[index - 1].group ? ' mention-first' : ''
          }`}
          key={entry.name}
          onMouseDown={(event) => {
            event.preventDefault();
            onPick(entry);
          }}
          onMouseEnter={() => onHighlight(index)}
        >
          <span className="mention-name">
            {entry.insert ? '' : '/'}
            {entry.name}
            {entry.argumentHint ? ` ${entry.argumentHint}` : ''}
          </span>
          {entry.description && <span className="mention-path">{entry.description}</span>}
          <span className="mention-group">{entry.group}</span>
        </button>
      ))}
    </div>
  );
}

type MentionProps = {
  suggestions: string[];
  highlight: number;
  onHighlight: (index: number) => void;
  onPick: (path: string) => void;
};

export function MentionPopup({ suggestions, highlight, onHighlight, onPick }: MentionProps) {
  if (suggestions.length === 0) {
    return null;
  }
  return (
    <div className="mentions">
      {suggestions.map((path, index) => (
        <button
          className={`mention${index === highlight ? ' active' : ''}`}
          key={path}
          // The textarea keeps focus, so onMouseDown rather than onClick:
          // a click would blur first and close the list under the cursor.
          onMouseDown={(event) => {
            event.preventDefault();
            onPick(path);
          }}
          onMouseEnter={() => onHighlight(index)}
        >
          <span className="mention-name">{displayName(path)}</span>
          <span className="mention-path">{withoutBidiControls(path)}</span>
        </button>
      ))}
    </div>
  );
}
