import { IN_PROCESS_SERVERS } from '../src/sessionManager/sessionOptions';
import type { SessionSettings } from '../src/types';

/**
 * Every in-process server's switch, set one way - read off the registry.
 *
 * Tests that check what a session is given with NOTHING extra in it (the
 * system prompt's append, `mcpServers` absent) used to switch each server off
 * by name: `planning: false`, then `filePreviews: false` added in three files
 * the day a third server arrived. Built from `IN_PROCESS_SERVERS`, the next
 * server is off here without an edit.
 */
export function serverSwitches(on: boolean): Partial<SessionSettings> {
  return Object.fromEntries(IN_PROCESS_SERVERS.map((entry) => [entry.setting, on]));
}
