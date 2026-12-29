import type { ReactNode } from 'react';

/**
 * The panel's icons, drawn rather than typed.
 *
 * Same reason `Chevron` gives for existing: a character renders differently in
 * every font the editor might be set to, and these all sit beside text where a
 * shifting glyph is visible. What they did not have was a home - a pencil and
 * a bin were declared inside the session history and a microphone inside the
 * composer, so the next one would have been declared wherever it was first
 * needed too.
 *
 * The grid is the shared part. Every path here is drawn against a 16x16 box
 * and then scaled down, which is why the viewBox is a constant rather than a
 * literal repeated per icon: it is not a coincidence between four files, it is
 * the coordinate system every `d` attribute below is written in, and an icon
 * that changed it would have to be redrawn.
 *
 * The rendered SIZES are not shared, and should not be - they are named after
 * the place each one sits, because that is what decides them. Fill and stroke
 * stay on the individual paths for the same reason: the pencil is a stroke and
 * the bin is a fill, so there is nothing to hoist.
 */
export const ICON_VIEWBOX = '0 0 16 16';

export const ICON_SIZE = {
  /** A chevron beside a word: menu rows, and the questions pager. */
  chevron: 12,
  /** A row's hover actions - rename and delete in the session history. */
  rowAction: 13,
  /** A button in the composer's control row, and on the radio strip above it. */
  composer: 14,
  /**
   * In the strip above the composer, beside the folder and the branch. One
   * step under `stat` because those pills are the quietest thing on screen -
   * they answer a question nobody asked, and a glyph that matches the figures
   * in the controls row would have them competing with the message box.
   */
  place: 11,
  /**
   * Beside a figure rather than inside a button. Smaller than the rest on
   * purpose - it labels the number rather than competing with it - but not
   * smaller than the shapes can survive: at 11 the first version's outlines
   * fell under one physical pixel and blurred into nothing.
   */
  stat: 12,
  /** Before a row's label in the Settings menu. */
  menu: 14,
} as const;

type IconProps = { size?: number };

/** The square every icon is drawn in. Decorative by default: each of these is
 *  inside a button that carries the accessible name. */
function Frame({ size, children }: { size: number; children: ReactNode }) {
  return (
    <svg viewBox={ICON_VIEWBOX} width={size} height={size} aria-hidden="true">
      {children}
    </svg>
  );
}

/** Rename. */
export function PencilIcon({ size = ICON_SIZE.rowAction }: IconProps) {
  return (
    <Frame size={size}>
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M11.5 2.5a1.5 1.5 0 0 1 2 2l-7.5 7.5-2.75.75.75-2.75Z"
      />
    </Frame>
  );
}

/** A bookmark: the ribbon, filled once something is saved. */
export function BookmarkIcon({ size = ICON_SIZE.rowAction, filled = false }: IconProps & { filled?: boolean }) {
  return (
    <Frame size={size}>
      <path
        fill={filled ? 'currentColor' : 'none'}
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
        d="M4 2.500h8V13.500L8 10.500 4 13.500Z"
      />
    </Frame>
  );
}

/** Delete. */
export function TrashIcon({ size = ICON_SIZE.rowAction }: IconProps) {
  return (
    <Frame size={size}>
      <path
        fill="currentColor"
        d="M6 1.5h4a1 1 0 0 1 1 1V3h2.5a.5.5 0 0 1 0 1H12v9a1.5 1.5 0 0 1-1.5 1.5h-5A1.5 1.5 0 0 1 4 13V4H2.5a.5.5 0 0 1 0-1H5v-.5a1 1 0 0 1 1-1Zm-1 2.5v9a.5.5 0 0 0 .5.5h5a.5.5 0 0 0 .5-.5V4H5Zm2 1.5a.5.5 0 0 1 .5.5v6a.5.5 0 0 1-1 0V6a.5.5 0 0 1 .5-.5Zm2 0a.5.5 0 0 1 .5.5v6a.5.5 0 0 1-1 0V6a.5.5 0 0 1 .5-.5Z"
      />
    </Frame>
  );
}

/** Archive: a box with its lid on. Stroked, like the pencil beside it. */
export function ArchiveIcon({ size = ICON_SIZE.rowAction }: IconProps) {
  return (
    <Frame size={size}>
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M2 2.5h12v3H2ZM3 5.5V13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V5.5M6.5 8.5h3"
      />
    </Frame>
  );
}

/**
 * Bring back out of the archive: a turning-back arrow. Not the box with an
 * arrow in it, which was the first drawing - at 13px it read as the archive
 * icon again, and the two sit in the same place on their rows.
 */
export function UnarchiveIcon({ size = ICON_SIZE.rowAction }: IconProps) {
  return (
    <Frame size={size}>
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M3 6.5h7a3.5 3.5 0 0 1 0 7H6M5.5 4 3 6.5 5.5 9"
      />
    </Frame>
  );
}

/** Dictate. The button it sits in says whether it is listening. */
export function MicIcon({ size = ICON_SIZE.composer }: IconProps) {
  return (
    <Frame size={size}>
      <path
        fill="currentColor"
        d="M8 1.5a2 2 0 0 1 2 2v4a2 2 0 1 1-4 0v-4a2 2 0 0 1 2-2Zm4.5 5.5a.5.5 0 0 1 1 0 5.5 5.5 0 0 1-5 5.48V14h2a.5.5 0 0 1 0 1h-5a.5.5 0 0 1 0-1h2v-1.52a5.5 5.5 0 0 1-5-5.48.5.5 0 0 1 1 0 4.5 4.5 0 0 0 9 0Z"
      />
    </Frame>
  );
}

/**
 * The two figures that are both a percentage, told apart.
 *
 * They sat side by side reading `72%  83%`, and nothing said which was which.
 * Colour already separates them once either matters - the context ramps amber
 * then red, the plan windows stay quiet on purpose - but in the band below
 * that they are identical, and that is most of a session.
 *
 * The pair is drawn on the one distinction that is actually true of them: the
 * context window is THIS CONVERSATION, and the plan windows are TIME. A speech
 * bubble and a clock - and their silhouettes differ, which matters more at
 * this size than either shape does.
 *
 * **Neither shows a level, and that is deliberate.** The number beside it
 * already does, and the first version of this tried to be a gauge: a thin
 * outlined vessel that read as an unidentifiable smudge, which is what
 * prompted the rewrite. The icon answers "which figure is this", nothing more.
 *
 * **Solid fills, no strokes, and that is why they are legible.** These draw at
 * 12px from a 16-unit viewBox, so a 1.3-unit stroke lands on under one
 * physical pixel and the renderer averages it into grey mush. Every shape here
 * is a filled rectangle or a filled disc; the only stroke is the clock's rim,
 * at a width chosen to survive the scale.
 */

/**
 * How full the conversation is. A speech bubble, because the conversation is
 * the thing that fills it.
 *
 * Not a battery, a vessel or a gauge: a level metaphor invites the reader to
 * look at the icon for the level, and the icon does not carry one. Not lines
 * either, which were tried and read as text-alignment rather than as a
 * conversation. And not a page or a stack: rendered at 12px and compared side
 * by side, the page collapsed to a vertical blob and the stack's depth cue
 * disappeared entirely.
 *
 * The silhouette is doing as much work as the shape. A rectangle with a tail
 * cannot be confused with the clock beside it at any size, which is the whole
 * job - two circles would have been.
 */
export function ContextIcon({ size = ICON_SIZE.stat }: IconProps) {
  return (
    <Frame size={size}>
      {/* One solid path, no knockouts. Lines inside the bubble were the first
          idea and they turn to mud at this size - and the fill behind them
          would have to know the panel's background, which it cannot. */}
      <path
        fill="currentColor"
        d="M3 2.5h10a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2H7l-3.5 3v-3H3a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2Z"
      />
    </Frame>
  );
}

/**
 * The plan's rate-limit windows, which refill on a schedule rather than when
 * the conversation ends.
 *
 * A rim thick enough to survive 12px, and hands as filled bars rather than
 * strokes for the same reason.
 */
export function ClockIcon({ size = ICON_SIZE.stat }: IconProps) {
  return (
    <Frame size={size}>
      <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="2" />
      {/* Not twelve o'clock: two hands meeting on the vertical read as one
          stroke at this size and the clock stops being a clock. */}
      <rect x="7" y="4" width="2" height="5" rx="1" fill="currentColor" />
      <rect x="7.4" y="7" width="2" height="4.4" rx="1" fill="currentColor" transform="rotate(-55 8.4 8)" />
    </Frame>
  );
}

/** The folder this session is rooted in. */
export function FolderIcon({ size = ICON_SIZE.place }: IconProps) {
  return (
    <Frame size={size}>
      {/* The tab is part of the same path rather than a second shape: at 11px
          a separate rectangle leaves a seam where the two meet. */}
      <path
        fill="currentColor"
        d="M1.5 3.5a1 1 0 0 1 1-1h3.2l1.4 1.6h6.4a1 1 0 0 1 1 1v7.4a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1v-9Z"
      />
    </Frame>
  );
}

/**
 * The branch that folder is on.
 *
 * Two nodes and a line that leaves the trunk, which is the shape every git UI
 * uses - drawn with a thick stroke because at this size a hairline fork reads
 * as a smudge rather than as two paths.
 */
export function BranchIcon({ size = ICON_SIZE.place }: IconProps) {
  return (
    <Frame size={size}>
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        d="M4.5 4.5v7M4.5 8.5h4a3 3 0 0 0 3-3v-1"
      />
      <circle cx="4.5" cy="3" r="2.2" fill="currentColor" />
      <circle cx="11.5" cy="3" r="2.2" fill="currentColor" />
      <circle cx="4.5" cy="13" r="2.2" fill="currentColor" />
    </Frame>
  );
}

/**
 * A reply: the arrow that turns back, which is what every chat app draws on
 * its Reply. Stroked like the branch, and for the same reason - at the size of
 * a pill a hairline curve is a smudge.
 */
export function ReplyIcon({ size = ICON_SIZE.place }: IconProps) {
  return (
    <Frame size={size}>
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M6 3.5 2.5 7 6 10.5M3 7h6a4.5 4.5 0 0 1 4.5 4.5V13"
      />
    </Frame>
  );
}

/** Play, on the radio strip: the triangle every player draws. */
export function PlayIcon({ size = ICON_SIZE.composer }: IconProps) {
  return (
    <Frame size={size}>
      <path fill="currentColor" d="M4.5 2.8v10.4a.6.6 0 0 0 .9.5l8.2-5.2a.6.6 0 0 0 0-1L5.4 2.3a.6.6 0 0 0-.9.5Z" />
    </Frame>
  );
}

/** Pause: two bars, filled, so they hold at a small size. */
export function PauseIcon({ size = ICON_SIZE.composer }: IconProps) {
  return (
    <Frame size={size}>
      <rect x="3.5" y="2.5" width="3" height="11" rx="1" fill="currentColor" />
      <rect x="9.5" y="2.5" width="3" height="11" rx="1" fill="currentColor" />
    </Frame>
  );
}

/** Next station: a triangle against a bar, the skip-forward of every player. */
export function NextIcon({ size = ICON_SIZE.composer }: IconProps) {
  return (
    <Frame size={size}>
      <path fill="currentColor" d="M2.5 3v10a.6.6 0 0 0 .9.5l7.3-5a.6.6 0 0 0 0-1l-7.3-5a.6.6 0 0 0-.9.5Z" />
      <rect x="11" y="2.5" width="2.5" height="11" rx="1" fill="currentColor" />
    </Frame>
  );
}

/** Add, on the radio strip: a plus drawn as two bars, so it matches the other glyphs' weight. */
export function PlusIcon({ size = ICON_SIZE.composer }: IconProps) {
  return (
    <Frame size={size}>
      <path fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" d="M8 3v10M3 8h10" />
    </Frame>
  );
}

/** Close, on the radio strip: the same stroke as Plus, turned. */
export function CloseIcon({ size = ICON_SIZE.composer }: IconProps) {
  return (
    <Frame size={size}>
      <path fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" d="M4 4l8 8M12 4l-8 8" />
    </Frame>
  );
}

/**
 * A linked worktree: the same repository checked out a second time.
 *
 * Two offset squares, the near one knocked out of the far one so the overlap
 * stays visible against either theme without a second colour.
 */
export function WorktreeIcon({ size = ICON_SIZE.place }: IconProps) {
  return (
    <Frame size={size}>
      <path
        fill="currentColor"
        fillRule="evenodd"
        d="M2 2h8v3H8V4H4v4h1v2H2V2Zm4 4h8v8H6V6Zm2 2v4h4V8H8Z"
      />
    </Frame>
  );
}

/**
 * The Settings menu's glyphs, one per row of its top level, all drawn as a
 * single 1.3 stroke so the column reads as one set. A column of them is what
 * lets the eye find a row by shape before it reads a word.
 */
function MenuStroke({ size, d, children }: { size: number; d: string; children?: ReactNode }) {
  return (
    <Frame size={size}>
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
        d={d}
      />
      {children}
    </Frame>
  );
}

/** Model. */
export function SparkleIcon({ size = ICON_SIZE.menu }: IconProps) {
  return (
    <MenuStroke
      size={size}
      d="M8 1.8c.5 3.3 1.7 4.6 5 5.2-3.3.6-4.5 1.9-5 5.2-.5-3.3-1.7-4.6-5-5.2 3.3-.6 4.5-1.9 5-5.2Z"
    />
  );
}

/** Reasoning effort. */
export function GaugeIcon({ size = ICON_SIZE.menu }: IconProps) {
  return <MenuStroke size={size} d="M2.5 11.5a5.5 5.5 0 1 1 11 0M8 11.5l2.8-3.4" />;
}

/** Answer style. */
export function TextLinesIcon({ size = ICON_SIZE.menu }: IconProps) {
  return <MenuStroke size={size} d="M3 4h10M3 7h10M3 10h6.5" />;
}

/** Sending mid-turn. */
export function SendIcon({ size = ICON_SIZE.menu }: IconProps) {
  return <MenuStroke size={size} d="M2 7.6 14 2.2 8.6 14.1 6.9 9.4ZM6.9 9.4 14 2.2" />;
}

/** Auto-compact: two arrows closing on a line. */
export function CompressIcon({ size = ICON_SIZE.menu }: IconProps) {
  return (
    <MenuStroke
      size={size}
      d="M8 1.8V6M5.9 4 8 6.1 10.1 4M8 14.2V10M5.9 12 8 9.9l2.1 2.1M3 8h10"
    />
  );
}

/** Remote: this conversation on a phone. `on` lights its screen. */
export function PhoneIcon({ size = ICON_SIZE.stat, on = false }: IconProps & { on?: boolean }) {
  return (
    <MenuStroke size={size} d="M5.5 1.7h5a1 1 0 0 1 1 1v10.6a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1V2.7a1 1 0 0 1 1-1ZM7.3 12.2h1.4">
      {on && <path fill="currentColor" d="M5.7 3.4h4.6v7H5.7z" />}
    </MenuStroke>
  );
}

/** Device: this machine, for the reader's other ones. `on` lights its screen. */
export function LaptopIcon({ size = ICON_SIZE.stat, on = false }: IconProps & { on?: boolean }) {
  return (
    <MenuStroke size={size} d="M3.9 3h8.2a.8.8 0 0 1 .8.8v6H3.1v-6a.8.8 0 0 1 .8-.8ZM1.5 12.6h13">
      {on && <path fill="currentColor" d="M4.6 4.5h6.8v3.9H4.6z" />}
    </MenuStroke>
  );
}

/** Appearance. */
export function EyeIcon({ size = ICON_SIZE.menu }: IconProps) {
  return (
    <MenuStroke size={size} d="M1.5 8S4 3.6 8 3.6 14.5 8 14.5 8 12 12.4 8 12.4 1.5 8 1.5 8Z">
      <circle cx="8" cy="8" r="2" fill="none" stroke="currentColor" strokeWidth="1.3" />
    </MenuStroke>
  );
}

/** Terminals. */
export function TerminalIcon({ size = ICON_SIZE.menu }: IconProps) {
  return (
    <MenuStroke
      size={size}
      d="M3.6 2.8h8.8a1.8 1.8 0 0 1 1.8 1.8v6.8a1.8 1.8 0 0 1-1.8 1.8H3.6a1.8 1.8 0 0 1-1.8-1.8V4.6a1.8 1.8 0 0 1 1.8-1.8ZM4.6 6.4 6.6 8l-2 1.6M8 10h3.2"
    />
  );
}

/** Fast mode. */
export function BoltIcon({ size = ICON_SIZE.menu }: IconProps) {
  return <MenuStroke size={size} d="M9.2 1.8 3.6 9h4.2l-1 5.2L12.4 7H8.2l1-5.2Z" />;
}

/** Radio. */
export function MusicIcon({ size = ICON_SIZE.menu }: IconProps) {
  return (
    <MenuStroke
      size={size}
      d="M6 12V3.6l7-1.4V10M3 12a1.5 1.5 0 1 0 3 0 1.5 1.5 0 0 0-3 0ZM10 10a1.5 1.5 0 1 0 3 0 1.5 1.5 0 0 0-3 0Z"
    />
  );
}

/** Code Mode. */
export function CodeIcon({ size = ICON_SIZE.menu }: IconProps) {
  return <MenuStroke size={size} d="M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5" />;
}

/** Agent teams. */
export function PeopleIcon({ size = ICON_SIZE.menu }: IconProps) {
  return (
    <MenuStroke
      size={size}
      d="M6 3.4a2.2 2.2 0 1 0 0 4.4 2.2 2.2 0 0 0 0-4.4ZM2 13.2c.4-2.3 2-3.5 4-3.5s3.6 1.2 4 3.5M11.4 4.3a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6ZM11.1 9.7c1.6 0 2.8 1 3.1 2.9"
    />
  );
}
