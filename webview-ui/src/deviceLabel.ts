/**
 * The words on the two remote controls' tooltips - Remote and Device.
 *
 * Both, since 2026-08-30. The Device tooltip was made a tested module here
 * while the Remote one it was modelled on stayed a four-branch ternary inline
 * in JSX - and that inline one is what had to be edited twice the same day,
 * inside a render, in the one file no automatic lane looks at. A pair of
 * controls that read as a pair should have its words in one place.
 *
 * Its own module because it is the only part of the control that can be
 * checked automatically - the button itself is two elements and a class name,
 * and nothing in this repository looks at pixels. Wording is also what gets
 * rewritten most, and a sentence is easier to argue about on its own line than
 * inside JSX.
 *
 * **There used to be a translation table here too**, because `DeviceState` was
 * spelled `starting`/`ready` while the Remote button beside it says
 * `connecting`/`connected` and the two share their CSS. A map, a function and
 * a test existed to undo a rename, and the comment on the map said the two
 * vocabularies "line up one for one" - which is the argument for having only
 * one. `parse.ts` now reads the command's own words straight into the shared
 * spelling, and the class expression is identical to Remote's.
 */
import type { DeviceStatus, RemoteStatus } from '../../src/types';
import { paragraphs } from './paragraphs';

/**
 * The two hints that say the same thing every time, hoisted out of the
 * functions that return them: they are constants, and both are read inside the
 * composer's render.
 */
const OFFER_THIS_MACHINE = paragraphs(
  'Let your other devices (claude.ai, the Claude app) start sessions on this machine. Anyone signed into the Claude account used here can then run work on it.',
  // The one piece of setup this button cannot do: the trust prompt in a
  // folder Claude has never run in.
  'New folder? Run `claude rc` in a terminal once and accept the trust prompt first.'
);

const SEND_TO_CLAUDE_AI =
  'Open this session on claude.ai to read and reply from another device. Uses the Claude account signed in here.';

/**
 * What the hover says, which is the whole explanation this control gets.
 *
 * One word on the button, everything else here - the same bargain the Remote
 * button next to it makes.
 */
export function deviceTooltip(status: DeviceStatus): string {
  if (status.state === 'connecting') {
    return 'Connecting to your other devices...';
  }
  if (status.state === 'error') {
    // Whatever went wrong, as it was reported. These come from the command's
    // own output, so they name real things - an untrusted folder, a sign-in
    // that expired - and rewording them would lose the one sentence that says
    // what to do.
    return status.message ?? 'This machine is not available. Click to try again.';
  }
  if (status.state !== 'connected') {
    // The first paragraph's second sentence is the one nobody can guess and
    // everybody should know before pressing this - the same warning the
    // `remoteAtStartup` setting gives in `package.json`: an inbound channel,
    // not a copy. A session started from the phone runs here, as you.
    return OFFER_THIS_MACHINE;
  }

  // Quoted for the same reason the Remote tooltip's title is: a folder and a
  // branch are the user's own words sitting inside ours, and unquoted the
  // sentence gives no edge to either. Asked for 2026-08-30.
  const where = [status.folder, status.branch].filter(Boolean).join(' · ');
  const parts = [
    where
      ? `Available to your other devices as “${where}”.`
      : 'Available to your other devices.',
  ];
  if (status.capacity) {
    // Plain rather than "0/32", which reads as a score.
    parts.push(
      `${status.capacity.used} of ${status.capacity.max} sessions running here.`
    );
  }
  if (status.sessions) {
    // The command's own sentence about where a new session lands, repeated
    // rather than classified: the spawn mode is its setting, not ours.
    parts.push(`${status.sessions}.`);
  }
  parts.push('Click to disconnect.');
  return parts.join(' ');
}

/**
 * What the Remote button says on hover, in each of its four states.
 *
 * Its own function for the same reason `deviceTooltip` is one: it is words,
 * they get rewritten, and a sentence is easier to argue about on its own line
 * than nested three ternaries deep in a render.
 */
export function remoteTooltip(remote: RemoteStatus): string {
  if (remote.state === 'connected') {
    // The TITLE, which is what the far end lists the session under, rather
    // than the `cse_` id this used to print - reported 2026-08-30, and
    // rightly: an id names nothing the reader can match to anything on their
    // screen. Quoted, reported minutes later and just as rightly: a tab title
    // is a sentence of the user's own and the tab elides it with an ellipsis,
    // so unquoted it ran into the sentence around it with no way to see where
    // the name stopped.
    const named = remote.title ? `“${remote.title}”` : 'this session';
    return `On claude.ai as ${named}. Click to disconnect.`;
  }
  if (remote.state === 'connecting') {
    return 'Connecting to claude.ai...';
  }
  // The second sentence is the one nobody can guess and everybody should know
  // before pressing this: the session opens on claude.ai under the Claude
  // sign-in already on this machine, rather than under some account this
  // extension has of its own. Said plainly and once - a warning would be
  // wrong, since it is the ordinary way the button works.
  return remote.message ?? SEND_TO_CLAUDE_AI;
}
