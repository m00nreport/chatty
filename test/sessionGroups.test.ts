import { describe, expect, it } from 'vitest';
import { areGroups, changeGroup, groupName, groupOf, moveToGroup, moveToNamed, type SessionGroup } from '../src/sessionGroups';

const groups: SessionGroup[] = [
  { id: 'g1', name: 'Uploads', sessions: ['a', 'b'] },
  { id: 'g2', name: 'Release', closed: true, sessions: ['c'] },
];
const held = (list: SessionGroup[]) => Object.fromEntries(list.map(({ id, sessions }) => [id, sessions.join()]));

describe('a session and its group', () => {
  it('is in one at most: moving it takes it out of the last', () => {
    expect(held(moveToGroup(groups, 'a', 'g2'))).toEqual({ g1: 'b', g2: 'c,a' });
    expect(held(moveToGroup(groups, 'new', 'g1'))).toEqual({ g1: 'a,b,new', g2: 'c' });
    expect(held(moveToGroup(groups, 'a'))).toEqual({ g1: 'b', g2: 'c' });
    expect(groupOf(groups, 'c')?.id).toBe('g2');
    expect(groupOf(groups, 'nobody')).toBeUndefined();
  });

  it('keeps its place when it is moved to where it is, and is not lost to a group that is gone', () => {
    expect(held(moveToGroup(groups, 'a', 'g1'))).toEqual({ g1: 'a,b', g2: 'c' });
    expect(held(moveToGroup(groups, 'nobody', 'gone'))).toEqual({ g1: 'a,b', g2: 'c' });
  });

  it('goes into the group of that name, whatever the case, or a new one', () => {
    expect(held(moveToNamed(groups, 'a', '  release ', 'g3'))).toEqual({ g1: 'b', g2: 'c,a' });
    const made = moveToNamed(groups, 'a', 'Docs', 'g3');
    expect(held(made)).toEqual({ g1: 'b', g2: 'c', g3: 'a' });
    expect(made[2].name).toBe('Docs');
    expect(moveToNamed(groups, 'a', '   ', 'g3')).toEqual(groups);
  });
});

describe('a group', () => {
  it('is renamed, folded, opened and deleted without touching the others', () => {
    expect(changeGroup(groups, 'g1', 'rename', ' Big   files ').map(({ name }) => name)).toEqual(['Big files', 'Release']);
    expect(changeGroup(groups, 'g1', 'rename', ' ')).toEqual(groups);
    expect(changeGroup(groups, 'g1', 'close')[0]).toEqual({ ...groups[0], closed: true });
    expect(changeGroup(groups, 'g2', 'open')[1]).toEqual({ id: 'g2', name: 'Release', sessions: ['c'] });
    expect(changeGroup(groups, 'g1', 'delete')).toEqual([groups[1]]);
    for (const action of ['open', 'close', 'rename', 'delete'] as const) expect(changeGroup(groups, 'gone', action, 'x')).toEqual(groups);
  });

  it('has a name of one line that fits', () => {
    expect(groupName(' a\n b\t c ')).toBe('a b c');
    expect(groupName('x'.repeat(200))).toHaveLength(60);
  });

  it('is not read from what something else wrote', () => {
    expect(areGroups(groups)).toBe(true);
    expect(areGroups([])).toBe(true);
    for (const wrong of [undefined, null, {}, 'g', [null], [{ id: 'g1', name: 'x' }], [{ id: 1, name: 'x', sessions: [] }], [{ id: 'g', name: 'x', sessions: [1] }]]) {
      expect(areGroups(wrong), JSON.stringify(wrong)).toBe(false);
    }
  });
});
