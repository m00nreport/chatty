import { describe, it, expect, vi } from 'vitest';
import type { Query } from '@anthropic-ai/claude-agent-sdk';
import { renameLive } from '../src/sessionManager/queryControls';

/**
 * A name given to a live session has to go through the CLI that runs it.
 * Written to the transcript alone it reads back as the CLI's own title one
 * turn later (`scripts/probe-rename-shadow.mjs`).
 */
describe('naming a live session', () => {
  const query = (renameSession?: unknown) => ({ renameSession }) as unknown as Query;

  it('sends the name and the session it is for', async () => {
    const sent = vi.fn(async () => {});
    expect(await renameLive(query(sent), 'Tuesday', 's1')).toBe(true);
    expect(sent).toHaveBeenCalledWith('Tuesday', 's1');
  });

  it('calls it on the query, which is where its request goes out from', async () => {
    const live = {
      seen: undefined as unknown,
      async renameSession(this: { seen: unknown }) {
        this.seen = this;
      },
    };
    await renameLive(live as unknown as Query, 'Tuesday', 's1');
    expect(live.seen).toBe(live);
  });

  it('says no when there is no live session to tell', async () => {
    expect(await renameLive(undefined, 'Tuesday', 's1')).toBe(false);
  });

  it('says no on an SDK whose query has no such method', async () => {
    // sdk.d.ts does not declare it, so a bump can take it away.
    expect(await renameLive(query(undefined), 'Tuesday', 's1')).toBe(false);
  });

  it('says no when the CLI refuses, as it does for a session it is not on', async () => {
    const refused = vi.fn(async () => {
      throw new Error('session_id is not the current session');
    });
    expect(await renameLive(query(refused), 'Tuesday', 'some-other-session')).toBe(false);
  });
});
