import type { SessionSettings, Toggle } from '../../src/types';

/**
 * Switches that cannot both be on, each naming the one it turns off.
 *
 * Tool call chain opens every call; Compact work folds a turn's calls into a
 * small window. Both on, one of them could not do anything, and which one won
 * was a line in a tooltip nobody reads. So turning either on turns the other
 * off, where it can be seen.
 */
const EXCLUSIVE: Partial<Record<Toggle, Toggle>> = {
  expandTools: 'workWindow',
  workWindow: 'expandTools',
};

/** What flicking one switch changes - the switch, and its rival if it was on. */
export function toggleChange(
  settings: Pick<SessionSettings, Toggle>,
  toggle: Toggle
): Partial<SessionSettings> {
  const on = !settings[toggle];
  const rival = EXCLUSIVE[toggle];
  return { [toggle]: on, ...(on && rival && settings[rival] ? { [rival]: false } : {}) };
}
