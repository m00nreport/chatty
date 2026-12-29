/**
 * The two pickers that open out of the textarea: `@` for a file and `/` for a
 * command.
 *
 * One hook rather than two because they are one control - a single highlight
 * index moves through whichever list is open, and the caret decides which that
 * is. The matching and ranking themselves are pure and live in
 * `webview-ui/src/mentions.ts`; what is here is the stateful half, which is
 * where the two hard parts are: the token that makes a late answer harmless,
 * and `lastQuery`, which is what stops an arrow key from asking again and
 * blinking the list out from under itself.
 */

import { useRef, useState } from 'react';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import type { CommandChoice } from '../../../../src/types';
import {
  commandAt,
  mentionAt,
  rankCommands,
  rankMatches,
  removeMention,
  replaceMention,
  shortlistCommands,
} from '../../mentions';
import type { Mention } from '../../mentions';
import { addFileChips } from '../../attachments';
import type { Chip } from '../../attachments';

/** How many files the list shows. The rest are ranked but not worth scrolling. */
const MAX_SUGGESTIONS = 20;

/**
 * Skills first, then MCP prompts, then the CLI's own commands.
 *
 * The CLI hands over 84 flat names, which is the pile this exists to sort:
 * a skill is something the user wrote or installed, and the built-ins are
 * mostly things this panel already has a control for.
 */
const GROUP_ORDER = { Agents: 0, Skills: 1, Prompts: 2, Commands: 3 };

type Options = {
  draft: string;
  setDraft: (draft: string) => void;
  setChips: Dispatch<SetStateAction<Chip[]>>;
  /** Slash commands, grouped by what they are. */
  commands: CommandChoice[];
  /** Files for the mention being typed, and what was recently looked at. */
  matches: { token: number; paths: string[]; recent: string[] };
  /** Ask the host for files matching what has been typed after an `@`. */
  onFindFiles: (token: number, query: string) => void;
  textareaRef: RefObject<HTMLTextAreaElement>;
};

export type Mentions = {
  /** The files offered for the `@...` being typed, already ranked and capped. */
  suggestions: string[];
  /** The commands offered for the `/...` being typed, in group order. */
  commandList: CommandChoice[];
  highlight: number;
  setHighlight: Dispatch<SetStateAction<number>>;
  /** Recompute both lists from wherever the caret now is. */
  syncMention: (text: string, caret: number | null) => void;
  /** Close the file list without choosing from it. */
  closeMention: () => void;
  /** Close the command list without choosing from it. */
  closeCommand: () => void;
  pick: (path: string) => void;
  pickCommand: (chosen: CommandChoice) => void;
};

export function useMentions({
  draft,
  setDraft,
  setChips,
  commands,
  matches,
  onFindFiles,
  textareaRef,
}: Options): Mentions {
  /** The `@...` being typed, if the caret is inside one. */
  const [mention, setMention] = useState<Mention | undefined>();
  /** The `/...` being typed, if the draft starts with one. */
  const [command, setCommand] = useState<Mention | undefined>();
  const [highlight, setHighlight] = useState(0);
  /**
   * Rises with every keystroke. An answer to an older query arrives after a
   * newer one on a large workspace, and without this it would flash stale
   * files under what has just been typed.
   */
  const searchToken = useRef(0);
  /** What was last asked for, so moving the caret does not ask again. */
  const lastQuery = useRef<string | undefined>(undefined);

  /** Recompute both lists from wherever the caret now is. */
  const syncMention = (text: string, caret: number | null) => {
    setCommand(caret === null ? undefined : commandAt(text, caret));
    const found = caret === null ? undefined : mentionAt(text, caret);
    setMention(found);
    if (!found) {
      lastQuery.current = undefined;
      return;
    }
    // Only when the query itself changed. Asking again on every keystroke -
    // arrow keys included - raises the token, which makes the answer already
    // on screen stale, and the list blinks out from under the arrow that was
    // meant to move through it.
    if (found.query === lastQuery.current) {
      return;
    }
    lastQuery.current = found.query;
    searchToken.current += 1;
    setHighlight(0);
    onFindFiles(searchToken.current, found.query);
  };

  const suggestions =
    mention && matches.token === searchToken.current
      ? rankMatches(matches.paths, mention.query, matches.recent).slice(0, MAX_SUGGESTIONS)
      : [];

  const commandList = command
    ? shortlistCommands(rankCommands(commands, command.query), MAX_SUGGESTIONS).sort(
        (a, b) => GROUP_ORDER[a.group] - GROUP_ORDER[b.group]
      )
    : [];

  const pickCommand = (chosen: CommandChoice) => {
    if (!command) {
      return;
    }
    // An agent is not a command: nothing here can run one, so picking it
    // writes the ask into the draft and leaves the sending to the user.
    // A trailing space on a command because most of them take an argument.
    const insert = chosen.insert ?? `/${chosen.name} `;
    // Spliced over what was typed, not written over the whole draft. A command
    // can now start after a space, so replacing everything would swallow the
    // sentence in front of it - and at position 0, which is where this used to
    // be the only case, the two are the same thing.
    setDraft(replaceMention(draft, command, insert));
    setCommand(undefined);
    // The caret belongs after what was just inserted, which is not the end of
    // the draft once there is text behind it.
    const caret = command.start + insert.length;
    textareaRef.current?.focus();
    requestAnimationFrame(() => textareaRef.current?.setSelectionRange(caret, caret));
  };

  const pick = (path: string) => {
    if (!mention) {
      return;
    }
    setChips((previous) => addFileChips(previous, [path]));
    setDraft(removeMention(draft, mention));
    setMention(undefined);
    textareaRef.current?.focus();
  };

  return {
    suggestions,
    commandList,
    highlight,
    setHighlight,
    syncMention,
    closeMention: () => setMention(undefined),
    closeCommand: () => setCommand(undefined),
    pick,
    pickCommand,
  };
}
