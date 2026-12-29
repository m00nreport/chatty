/**
 * Past sessions the reader has sorted into groups of their own.
 *
 * The group holds the sessions, by id, rather than each session its group: the
 * SDK's list says nothing about one, and a session is in one group at most. An
 * id whose session is gone, or belongs to another folder, is simply not drawn.
 *
 * Shared by the two halves. No imports.
 */
export type SessionGroup = {
  id: string;
  name: string;
  /** Folded in the list. Absent when it is open. */
  closed?: true;
  /** Session ids, the last one added last. */
  sessions: string[];
};

/** What a group's own buttons ask for. */
export type GroupAction = 'open' | 'close' | 'rename' | 'delete';

const NAME_LIMIT = 60;

/** What was stored, if it is what this wrote. */
export function areGroups(value: unknown): value is SessionGroup[] {
  return (
    Array.isArray(value) &&
    value.every((one) => {
      const group = one as SessionGroup | null;
      return (
        typeof group?.id === 'string' &&
        typeof group.name === 'string' &&
        Array.isArray(group.sessions) &&
        group.sessions.every((id) => typeof id === 'string')
      );
    })
  );
}

export function groupName(typed: string): string {
  return typed.replace(/\s+/g, ' ').trim().slice(0, NAME_LIMIT).trimEnd();
}

export function groupOf(groups: readonly SessionGroup[], sessionId: string): SessionGroup | undefined {
  return groups.find(({ sessions }) => sessions.includes(sessionId));
}

/** The session in that group and in no other, or in none. */
export function moveToGroup(groups: readonly SessionGroup[], sessionId: string, groupId?: string): SessionGroup[] {
  if (groupId !== undefined && groupOf(groups, sessionId)?.id === groupId) {
    return [...groups];
  }
  return groups.map((group) => {
    const others = group.sessions.filter((id) => id !== sessionId);
    return { ...group, sessions: group.id === groupId ? [...others, sessionId] : others };
  });
}

/** The session in the group of that name, which is made when there is none. */
export function moveToNamed(groups: readonly SessionGroup[], sessionId: string, typed: string, newId: string): SessionGroup[] {
  const name = groupName(typed);
  if (!name) {
    return [...groups];
  }
  const known = groups.find((group) => group.name.toLowerCase() === name.toLowerCase());
  return known
    ? moveToGroup(groups, sessionId, known.id)
    : moveToGroup([...groups, { id: newId, name, sessions: [] }], sessionId, newId);
}

/** One group renamed, folded, opened or taken away. Its sessions go back to the list. */
export function changeGroup(groups: readonly SessionGroup[], id: string, action: GroupAction, typed = ''): SessionGroup[] {
  if (action === 'delete') {
    return groups.filter((group) => group.id !== id);
  }
  return groups.map((group) => {
    if (group.id !== id) {
      return group;
    }
    if (action === 'rename') {
      return { ...group, name: groupName(typed) || group.name };
    }
    const { closed: _closed, ...open } = group;
    return action === 'close' ? { ...open, closed: true } : open;
  });
}
