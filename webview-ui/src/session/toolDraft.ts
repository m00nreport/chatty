/**
 * A tool call the model is still writing.
 *
 * Reported 2026-10-02: a long Write sat for most of a minute with the strip
 * saying "Thinking" and nothing in the transcript, then the whole diff landed
 * at once. The stream had carried it all along. A tool call arrives as a
 * `content_block_start` naming the tool, then the input as `input_json_delta`
 * pieces, and the finished `assistant` frame only at the very end -
 * `scripts/probe-write-streaming.mjs` measured a 120-line Write: the path
 * complete 0.3s in, then 886 pieces spread evenly over 44s, then the frame the
 * transcript draws from. Those pieces used to be dropped in `streamSignal.ts`.
 *
 * The input is JSON cut at an arbitrary point, so it is read leniently: every
 * top-level string value as far as it has got, and nothing else.
 *
 * Kept OUT of the fold for the same reason the reply buffer is: it changes
 * dozens of times a second, and the transcript must not re-fold for any of it.
 * The finished frame replaces it, and the row it becomes is the fold's.
 */

import { displayName } from '../../../src/filePaths';
import { splitLines } from '../diff';
import { draftLabel } from './callLabel';
import { asBlocks, text } from './reducer/blocks';
import { callKind, friendlyToolName, toolSummary } from './reducer/toolDisplay';
import type { RawMessage } from './types';

const ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f' };

type Read = { text: string; end: number; closed: boolean };

/** A JSON string from just past its opening quote, as far as it goes. */
function readString(json: string, from: number): Read {
  let text = '';
  let start = from;
  for (let at = from; at < json.length; at += 1) {
    const char = json[at];
    if (char === '"') {
      return { text: text + json.slice(start, at), end: at + 1, closed: true };
    }
    if (char !== '\\') {
      continue;
    }
    text += json.slice(start, at);
    const next = json[at + 1];
    // An escape cut in half is held back rather than shown as a stray
    // backslash for one frame.
    if (next === undefined) {
      return { text, end: json.length, closed: false };
    }
    if (next === 'u') {
      const hex = json.slice(at + 2, at + 6);
      if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
        return { text, end: json.length, closed: false };
      }
      const code = parseInt(hex, 16);
      // The first half of a surrogate pair waits for its second, or the row
      // draws a replacement glyph for a frame.
      if (code >= 0xd800 && code <= 0xdbff && json.length < at + 12) {
        return { text, end: json.length, closed: false };
      }
      text += String.fromCharCode(code);
      at += 5;
    } else {
      text += ESCAPES[next] ?? next;
      at += 1;
    }
    start = at + 1;
  }
  return { text: text + json.slice(start), end: json.length, closed: false };
}

function skipSpace(json: string, at: number): number {
  while (at < json.length && /\s/.test(json[at])) {
    at += 1;
  }
  return at;
}

/**
 * Past a value that is not a string - a number, a flag, MultiEdit's array -
 * to the comma or brace that ends it, or -1 if it has not ended yet.
 */
function skipValue(json: string, at: number): number {
  let depth = 0;
  for (; at < json.length; at += 1) {
    const char = json[at];
    if (char === '"') {
      const skipped = readString(json, at + 1);
      if (!skipped.closed) {
        return -1;
      }
      at = skipped.end - 1;
    } else if (char === '{' || char === '[') {
      depth += 1;
    } else if (char === '}' || char === ']') {
      if (depth === 0) {
        return at;
      }
      depth -= 1;
    } else if (char === ',' && depth === 0) {
      return at;
    }
  }
  return -1;
}

/** What a cut-off input says so far. */
type PartialInput = {
  /** Every top-level string value, the last as far as it has got. */
  values: Record<string, string>;
  /** The key whose value is still arriving, if one is. */
  open?: string;
};

/**
 * Every top-level string value of a JSON object that may stop anywhere. A key
 * still arriving is not there yet; a value still arriving is, and is named as
 * `open` so a caller that needs it whole - a path - can wait for it.
 */
export function partialStrings(json: string): PartialInput {
  const values: Record<string, string> = {};
  const done = { values };
  let at = json.indexOf('{');
  if (at < 0) {
    return done;
  }
  at += 1;
  for (;;) {
    at = skipSpace(json, at);
    if (json[at] === ',') {
      at = skipSpace(json, at + 1);
    }
    if (json[at] !== '"') {
      return done;
    }
    const key = readString(json, at + 1);
    if (!key.closed) {
      return done;
    }
    at = skipSpace(json, key.end);
    if (json[at] !== ':') {
      return done;
    }
    at = skipSpace(json, at + 1);
    if (at >= json.length) {
      return done;
    }
    if (json[at] === '"') {
      const value = readString(json, at + 1);
      values[key.text] = value.text;
      if (!value.closed) {
        return { values, open: key.text };
      }
      at = value.end;
    } else {
      at = skipValue(json, at);
      if (at < 0) {
        return done;
      }
    }
  }
}

/** How many of the newest lines the row shows while they arrive. */
const TAIL = 4;

export type ToolDraft =
  | {
      /** A file change, drawn as the edit row it is about to become. */
      kind: 'edit';
      name: string;
      /** Empty until the whole path has arrived. */
      path: string;
      /** Lines of the text being written so far. Not the diff's count - see `StreamingTool`. */
      lines: number;
      /** The newest of those lines, oldest first. */
      tail: string[];
      /** What the live strip says is happening. */
      heading: string;
    }
  | {
      /** Any other call, drawn as a tool row. */
      kind: 'tool';
      /** As the finished row will name it. */
      name: string;
      /** From the same field the finished row reads. */
      summary: string;
      heading: string;
      /** Whether it lands as a plain row, which a run folds away. See `callKind`. */
      row: boolean;
    };

/**
 * What to draw for a call whose input has arrived as far as `json`.
 *
 * Every call gets one except the plan tools, which `foldAssistant` keeps out
 * of the transcript too - they report into the pin. An Agent, a Workflow or a
 * SendMessage is drawn as a plain tool row while it is written and becomes its
 * own card when it is whole: a prompt for a subagent can take seconds to
 * write, and a row that changes shape at the end beats nothing at all.
 */
export function draftFrom(name: string, json: string): ToolDraft | undefined {
  const kind = callKind(name);
  if (kind === 'hidden') {
    return undefined;
  }
  const { values, open } = partialStrings(json);
  if (kind === 'edit') {
    // Only once it is whole: a path arrives in pieces too, and the heading
    // read "Writing po", then "Writing poem.m", on its way to the name.
    const key = values.file_path !== undefined ? 'file_path' : 'notebook_path';
    const path = open === key ? '' : (values[key] ?? '');
    // The finished diff's added side, split by the same rule, so the count
    // here and the row's +N agree for a Write at the moment of the swap.
    const written = splitLines(values.content ?? values.new_string ?? values.new_source ?? '');
    const verb = name === 'Edit' || name === 'MultiEdit' ? 'Editing' : 'Writing';
    return {
      kind: 'edit',
      name,
      path,
      lines: written.length,
      tail: written.slice(-TAIL),
      heading: `${verb} ${path ? displayName(path) : 'a file'}`,
    };
  }
  const friendly = friendlyToolName(name);
  return {
    kind: 'tool',
    name: friendly,
    summary: toolSummary(name, values),
    heading: draftLabel(name, friendly),
    row: kind === 'row',
  };
}

/**
 * The calls a finished main-thread frame carries - the ones a draft may have
 * been standing in for. The frame and the block's own stop arrive together
 * (measured: within the same 10ms, the frame first), and whichever is first
 * lets the draft go, so the row is never on screen twice.
 */
export function finishedCalls(message: RawMessage): string[] {
  if (message.type !== 'assistant' || (message.parent_tool_use_id ?? null) !== null) {
    return [];
  }
  return asBlocks(message.message?.content)
    .filter((block) => block.type === 'tool_use')
    .map((block) => text(block.id))
    .filter(Boolean);
}

/**
 * How much of a let-go draft still has to fold away, in pixels: 0 drops it at
 * once.
 *
 * `grown` is what the transcript ABOVE the draft gained from the commit
 * before the row landed to the commit that let it go - the finished row and
 * the gap before it, nothing when the call joined a closed run. Two commits,
 * not one: the row lands in a commit that still draws the draft (see
 * `above` in `StreamingTool`). The row lands above the draft rather than in its place, so
 * folding the whole draft keeps both on screen for one `--motion`: at the
 * bottom of a long conversation the scroller follows the growth up and then
 * slides back down as the draft folds. Reported 2026-11-11 as the text
 * blinking on every Bash call; `scripts/probe-bash-jump.mjs` measured 26px up
 * and 26px back down in ~120ms. Folding only what was not gained keeps the
 * transcript's height continuous, which is all the fold was ever for: a 99px
 * Write draft replaced by a 19px row still eases down rather than snapping.
 *
 * Never more than the draft itself: when the window over a long transcript
 * drops its oldest blocks in the same commit, `grown` is hugely negative.
 */
export function leavingHeight(height: number, grown: number): number {
  return Math.max(0, Math.min(height, height - grown));
}

/**
 * Pieces arrive twenty or more a second and each one makes the whole input
 * longer, so readers are told at most this often and the input is re-read
 * only when one asks.
 */
const ANNOUNCE_MS = 80;

export type DraftStore = {
  /** A tool_use block opened at this stream index. */
  start(index: number, id: string, name: string): void;
  /** More of the input of the block at this index. */
  append(index: number, json: string): void;
  /** The block at this index closed. */
  stop(index: number): void;
  /** These calls have arrived whole, so the transcript has them now. */
  settle(ids: readonly string[]): void;
  /** Forget it: a new turn, or the end of this one. */
  clear(): void;
  /** What to draw. The same object until something changes. */
  read(): ToolDraft | undefined;
  subscribe(listener: () => void): () => void;
  /** For an unmounting owner: stops the pending announcement. */
  dispose(): void;
};

/**
 * One draft at a time: the model writes its content blocks one after another,
 * so a second `start` means the first has ended.
 *
 * Outside React like `streamBuffer.ts`, for its reason - only the leaf that
 * draws the row and the strip's heading re-render as the text grows.
 */
export function createDraftStore(): DraftStore {
  let held: { index: number; id: string; name: string; json: string } | undefined;
  let snapshot: ToolDraft | undefined;
  let stale = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();

  const announce = () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    stale = true;
    for (const listener of listeners) {
      listener();
    }
  };

  const drop = () => {
    if (held === undefined) {
      return;
    }
    held = undefined;
    announce();
  };

  return {
    start(index, id, name) {
      held = { index, id, name, json: '' };
      announce();
    },
    append(index, json) {
      if (held?.index !== index) {
        return;
      }
      held.json += json;
      if (timer === undefined) {
        timer = setTimeout(announce, ANNOUNCE_MS);
      }
    },
    stop(index) {
      if (held?.index === index) {
        drop();
      }
    },
    settle(ids) {
      if (held !== undefined && ids.includes(held.id)) {
        drop();
      }
    },
    clear: drop,
    read() {
      if (stale) {
        stale = false;
        snapshot = held && draftFrom(held.name, held.json);
      }
      return snapshot;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispose() {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
    },
  };
}
