// Compares what people.yaml wants with what Immich has, and lists the changes.
// Pure functions only: the tests run them without Immich.
import type { AlbumRole, Desired, DesiredUser } from './config.ts';

export interface ActualUser {
  id: string;
  email: string;
  name: string;
  isAdmin: boolean;
  deleted: boolean;
}

export interface ActualAlbum {
  id: string;
  title: string;
  ownerId: string;
  /** userId -> role, without the owner. */
  members: Map<string, AlbumRole>;
}

export interface Actual {
  /** The account that owns the API key. */
  me: { id: string; email: string };
  users: ActualUser[];
  /** Albums that the API key's account owns. */
  albums: ActualAlbum[];
}

export type Action =
  | { kind: 'createUser'; user: DesiredUser }
  | { kind: 'renameUser'; userId: string; email: string; from: string; to: string }
  | { kind: 'createAlbum'; albumKey: string; title: string }
  | { kind: 'addMember'; albumKey: string; title: string; email: string; role: AlbumRole }
  | {
      kind: 'changeRole';
      albumKey: string;
      title: string;
      albumId: string;
      email: string;
      userId: string;
      from: AlbumRole;
      to: AlbumRole;
    }
  | {
      kind: 'removeMember';
      albumKey: string;
      title: string;
      albumId: string;
      email: string;
      userId: string;
      role: AlbumRole;
    };

export interface Plan {
  actions: Action[];
  /** Things a human must look at. They do not stop apply. */
  warnings: string[];
  /** Things that stop apply. */
  errors: string[];
  /** albumKey -> existing Immich album id. */
  albumIds: Map<string, string>;
  /** email -> existing Immich user id. */
  userIds: Map<string, string>;
}

export function makePlan(desired: Desired, actual: Actual): Plan {
  const actions: Action[] = [];
  const warnings: string[] = [];
  const errors: string[] = [];

  const byEmail = new Map(actual.users.map((u) => [u.email.toLowerCase(), u]));
  const byId = new Map(actual.users.map((u) => [u.id, u]));
  const userIds = new Map<string, string>();

  // 1. Users. The companion creates and renames. It never deletes and never
  //    changes the admin flag: those stay manual, on purpose.
  for (const want of desired.users.values()) {
    const have = byEmail.get(want.email);
    if (!have) {
      actions.push({ kind: 'createUser', user: want });
      continue;
    }
    if (have.deleted) {
      errors.push(
        `${want.email} is in the Immich trash. Restore the user (Administration > Users) or remove them from people.yaml.`,
      );
      continue;
    }
    userIds.set(want.email, have.id);
    if (have.name !== want.name) {
      actions.push({ kind: 'renameUser', userId: have.id, email: want.email, from: have.name, to: want.name });
    }
    if (have.isAdmin !== want.isAdmin) {
      warnings.push(
        `${want.email}: admin in Immich is ${have.isAdmin}, people.yaml says ${want.isAdmin}. Change it by hand if this is intended.`,
      );
    }
  }
  for (const have of actual.users) {
    if (!have.deleted && !desired.users.has(have.email.toLowerCase())) {
      warnings.push(`${have.email} has an Immich account but is not in people.yaml (not changed).`);
    }
  }

  // 2. Albums. v0 manages only albums that the API key's account owns.
  const owned = new Map<string, ActualAlbum[]>();
  for (const a of actual.albums) {
    if (a.ownerId !== actual.me.id) continue;
    const k = a.title.toLowerCase();
    owned.set(k, [...(owned.get(k) ?? []), a]);
  }
  const albumIds = new Map<string, string>();

  for (const want of desired.albums) {
    const where = `albums.${want.key}`;
    if (want.owner !== actual.me.email.toLowerCase()) {
      errors.push(
        `${where}: the owner is ${want.owner}, but the API key belongs to ${actual.me.email}. In v0 the key's account must own every album.`,
      );
      continue;
    }
    const matches = owned.get(want.title.toLowerCase()) ?? [];
    if (matches.length > 1) {
      errors.push(`${where}: you own ${matches.length} albums named "${want.title}". Rename or merge them in Immich first.`);
      continue;
    }
    const have = matches[0];
    if (!have) {
      actions.push({ kind: 'createAlbum', albumKey: want.key, title: want.title });
      for (const [email, role] of want.members) {
        actions.push({ kind: 'addMember', albumKey: want.key, title: want.title, email, role });
      }
      continue;
    }
    albumIds.set(want.key, have.id);

    const haveByEmail = new Map<string, { userId: string; role: AlbumRole }>();
    for (const [userId, role] of have.members) {
      const u = byId.get(userId);
      // A member that is not in the user list (for example, deleted) is left alone.
      if (u) haveByEmail.set(u.email.toLowerCase(), { userId, role });
    }
    for (const [email, role] of want.members) {
      const cur = haveByEmail.get(email);
      if (!cur) {
        actions.push({ kind: 'addMember', albumKey: want.key, title: want.title, email, role });
      } else if (cur.role !== role) {
        actions.push({
          kind: 'changeRole', albumKey: want.key, title: want.title, albumId: have.id,
          email, userId: cur.userId, from: cur.role, to: role,
        });
      }
    }
    for (const [email, cur] of haveByEmail) {
      if (!want.members.has(email)) {
        actions.push({
          kind: 'removeMember', albumKey: want.key, title: want.title, albumId: have.id,
          email, userId: cur.userId, role: cur.role,
        });
      }
    }
  }

  return { actions, warnings, errors, albumIds, userIds };
}

export function describe(a: Action): string {
  switch (a.kind) {
    case 'createUser':
      return `+ user   ${a.user.email} ("${a.user.name}"${a.user.isAdmin ? ', admin' : ''}, quota ${
        a.user.quotaBytes === null ? 'none' : `${a.user.quotaBytes / 1024 ** 3} GiB`
      })`;
    case 'renameUser':
      return `~ user   ${a.email}: name "${a.from}" -> "${a.to}"`;
    case 'createAlbum':
      return `+ album  "${a.title}"`;
    case 'addMember':
      return `+ share  "${a.title}" with ${a.email} as ${a.role}`;
    case 'changeRole':
      return `~ share  "${a.title}" ${a.email}: ${a.from} -> ${a.to}`;
    case 'removeMember':
      return `- share  "${a.title}" remove ${a.email} (was ${a.role})`;
  }
}

export function formatPlan(plan: Plan): string {
  const lines: string[] = [];
  for (const e of plan.errors) lines.push(`ERROR    ${e}`);
  for (const w of plan.warnings) lines.push(`warning  ${w}`);
  if (plan.actions.length === 0) lines.push('No changes. Immich agrees with people.yaml.');
  else {
    lines.push(`${plan.actions.length} change(s):`);
    for (const a of plan.actions) lines.push(`  ${describe(a)}`);
  }
  return lines.join('\n');
}

/** Removals above this count need --allow-removals (a typo must not lock people out). */
export const DEFAULT_MAX_REMOVALS = 3;

export function removalCount(plan: Plan): number {
  return plan.actions.filter((a) => a.kind === 'removeMember').length;
}
