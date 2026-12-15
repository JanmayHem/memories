import { describe, expect, it } from 'vitest';
import { parsePeopleYaml } from '../src/config.ts';
import { type Actual, formatPlan, makePlan, removalCount } from '../src/plan.ts';

const desired = parsePeopleYaml(`
people:
  - { name: Janmay, email: janmay@example.com, role: admin }
  - { name: Rhea, email: rhea@example.com }
  - { name: Kabir, email: kabir@example.com }
albums:
  vietnam:
    title: Vietnam 2026
    owner: janmay@example.com
    viewers: [rhea@example.com]
    contributors: [kabir@example.com]
`);

const me = { id: 'u-admin', email: 'Janmay@example.com' };
const user = (id: string, email: string, name: string, extra: Partial<Actual['users'][number]> = {}) => ({
  id, email, name, isAdmin: false, deleted: false, ...extra,
});
const admin = user('u-admin', 'janmay@example.com', 'Janmay', { isAdmin: true });

describe('makePlan', () => {
  it('creates missing users, the album and its shares on an empty server', () => {
    const plan = makePlan(desired, { me, users: [admin], albums: [] });
    expect(plan.errors).toEqual([]);
    expect(plan.actions.map((a) => a.kind)).toEqual(['createUser', 'createUser', 'createAlbum', 'addMember', 'addMember']);
    expect(formatPlan(plan)).toContain('+ share  "Vietnam 2026" with kabir@example.com as editor');
  });

  it('is empty when Immich already agrees', () => {
    const plan = makePlan(desired, {
      me,
      users: [admin, user('u-r', 'rhea@example.com', 'Rhea'), user('u-k', 'kabir@example.com', 'Kabir')],
      albums: [{ id: 'a1', title: 'vietnam 2026', ownerId: 'u-admin', members: new Map([['u-r', 'viewer'], ['u-k', 'editor']]) }],
    });
    expect(plan.actions).toEqual([]);
    expect(formatPlan(plan)).toContain('No changes');
  });

  it('fixes roles, removes people not in the file and renames', () => {
    const plan = makePlan(desired, {
      me,
      users: [
        admin,
        user('u-r', 'rhea@example.com', 'Rhea'),
        user('u-k', 'kabir@example.com', 'K'),
        user('u-x', 'ex@example.com', 'Ex'),
      ],
      albums: [{
        id: 'a1', title: 'Vietnam 2026', ownerId: 'u-admin',
        members: new Map([['u-r', 'editor'], ['u-k', 'editor'], ['u-x', 'viewer']]),
      }],
    });
    expect(plan.actions).toEqual([
      { kind: 'renameUser', userId: 'u-k', email: 'kabir@example.com', from: 'K', to: 'Kabir' },
      { kind: 'changeRole', albumKey: 'vietnam', title: 'Vietnam 2026', albumId: 'a1', email: 'rhea@example.com', userId: 'u-r', from: 'editor', to: 'viewer' },
      { kind: 'removeMember', albumKey: 'vietnam', title: 'Vietnam 2026', albumId: 'a1', email: 'ex@example.com', userId: 'u-x', role: 'viewer' },
    ]);
    expect(removalCount(plan)).toBe(1);
    expect(plan.warnings).toEqual(['ex@example.com has an Immich account but is not in people.yaml (not changed).']);
  });

  it('never deletes users or changes the admin flag, only warns', () => {
    const plan = makePlan(desired, {
      me,
      users: [admin, user('u-r', 'rhea@example.com', 'Rhea', { isAdmin: true }), user('u-k', 'kabir@example.com', 'Kabir')],
      albums: [],
    });
    expect(plan.actions.some((a) => a.kind === 'createUser' || a.kind === 'renameUser')).toBe(false);
    expect(plan.warnings[0]).toMatch(/rhea@example.com: admin in Immich is true/);
  });

  it('ignores albums owned by others and same-titled shared albums', () => {
    const plan = makePlan(desired, {
      me,
      users: [admin, user('u-r', 'rhea@example.com', 'Rhea'), user('u-k', 'kabir@example.com', 'Kabir')],
      albums: [{ id: 'other', title: 'Vietnam 2026', ownerId: 'u-r', members: new Map() }],
    });
    expect(plan.actions[0]).toEqual({ kind: 'createAlbum', albumKey: 'vietnam', title: 'Vietnam 2026' });
  });

  it('stops on a user in the trash, two owned albums with one title, or a foreign owner', () => {
    const a = makePlan(desired, {
      me,
      users: [admin, user('u-r', 'rhea@example.com', 'Rhea', { deleted: true }), user('u-k', 'kabir@example.com', 'Kabir')],
      albums: [
        { id: 'a1', title: 'Vietnam 2026', ownerId: 'u-admin', members: new Map() },
        { id: 'a2', title: 'Vietnam 2026', ownerId: 'u-admin', members: new Map() },
      ],
    });
    expect(a.errors).toHaveLength(2);
    expect(a.errors[0]).toMatch(/trash/);
    expect(a.errors[1]).toMatch(/2 albums named/);

    const b = makePlan(desired, { me: { id: 'u-r', email: 'rhea@example.com' }, users: [admin], albums: [] });
    expect(b.errors.some((e) => e.includes('the API key belongs to rhea@example.com'))).toBe(true);
  });
});
