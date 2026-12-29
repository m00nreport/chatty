/**
 * One CLI status word, read as a settled `ItemStatus`.
 *
 * Its own file because the same reading is made from two places that never
 * meet - a live `task_notification` frame, and the `<task-notification>` tag
 * replayed into a resumed transcript - and they were byte-identical ternaries
 * sitting hundreds of lines apart. The mapping is the thing worth naming; the
 * words themselves are the CLI's, not ours.
 */

import type { ItemStatus } from '../types';

/**
 * 'stopped' is what a task_notification carries after the panel's own
 * Stop button calls session.stopTask() - confirmed via
 * scripts/probe-subagent-stop.mjs. Folding it into 'done' made a
 * subagent the user explicitly stopped look identical to one that
 * finished on its own.
 */
export function settledStatusFrom(word: unknown): ItemStatus {
  return word === 'failed' ? 'error' : word === 'stopped' ? 'stopped' : 'done';
}
