// The only file that talks to Immich. It uses @immich/sdk at the exact version
// of the server (architecture D6, D10).
import { randomBytes } from 'node:crypto';
import {
  AlbumUserRole,
  addUsersToAlbum,
  createAlbum,
  createUserAdmin,
  getAllAlbums,
  getMyUser,
  getServerVersion,
  init,
  removeUserFromAlbum,
  searchUsersAdmin,
  updateAlbumUser,
  updateUserAdmin,
} from '@immich/sdk';
import type { AlbumRole } from './config.ts';
import type { Action, Actual, ActualAlbum, Plan } from './plan.ts';

/** The server version that this companion was built and tested against. */
export const EXPECTED_SERVER = { major: 3, minor: 4 };

export function connect(baseUrl: string, apiKey: string): void {
  init({ baseUrl: baseUrl.replace(/\/+$/, '').replace(/(\/api)?$/, '/api'), apiKey });
}

export async function checkServerVersion(): Promise<string> {
  const v = await getServerVersion();
  const text = `${v.major}.${v.minor}.${v.patch}`;
  if (v.major !== EXPECTED_SERVER.major || v.minor !== EXPECTED_SERVER.minor) {
    throw new Error(
      `Immich is ${text}, but the companion is built for ${EXPECTED_SERVER.major}.${EXPECTED_SERVER.minor}.x. ` +
        'Update @immich/sdk in companion/package.json together with the Immich image.',
    );
  }
  return text;
}

const toRole = (r: AlbumUserRole | string): AlbumRole | null =>
  r === AlbumUserRole.Editor ? 'editor' : r === AlbumUserRole.Viewer ? 'viewer' : null;

export async function readActual(): Promise<Actual> {
  const me = await getMyUser();
  if (!me.isAdmin) throw new Error(`The API key belongs to ${me.email}, who is not an admin.`);

  const users = (await searchUsersAdmin({ withDeleted: true })).map((u) => ({
    id: u.id,
    email: u.email,
    name: u.name,
    isAdmin: u.isAdmin,
    deleted: u.deletedAt !== null,
  }));

  const albums: ActualAlbum[] = [];
  for (const a of await getAllAlbums({ isOwned: true })) {
    let ownerId = '';
    const members = new Map<string, AlbumRole>();
    for (const au of a.albumUsers) {
      if (au.role === AlbumUserRole.Owner) ownerId = au.user.id;
      else {
        const role = toRole(au.role);
        if (role) members.set(au.user.id, role);
      }
    }
    // Some Immich versions leave the owner out of albumUsers for owned albums.
    albums.push({ id: a.id, title: a.albumName, ownerId: ownerId || me.id, members });
  }

  return { me: { id: me.id, email: me.email }, users, albums };
}

const sdkRole = (r: AlbumRole) => (r === 'editor' ? AlbumUserRole.Editor : AlbumUserRole.Viewer);

/**
 * Applies the plan in a safe order: users, albums, shares, then removals last.
 * Stops at the first failure; running again continues where it stopped,
 * because every step is computed from the live state.
 */
export async function applyPlan(plan: Plan, log: (line: string) => void): Promise<void> {
  const userIds = new Map(plan.userIds);
  const albumIds = new Map(plan.albumIds);
  const order: Action['kind'][] = ['createUser', 'renameUser', 'createAlbum', 'addMember', 'changeRole', 'removeMember'];
  const sorted = [...plan.actions].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));

  const need = <T>(map: Map<string, T>, key: string, what: string): T => {
    const v = map.get(key);
    if (v === undefined) throw new Error(`internal: no id for ${what} ${key}`);
    return v;
  };

  for (const a of sorted) {
    switch (a.kind) {
      case 'createUser': {
        const u = await createUserAdmin({
          userAdminCreateDto: {
            email: a.user.email,
            name: a.user.name,
            isAdmin: a.user.isAdmin,
            quotaSizeInBytes: a.user.quotaBytes,
            // Nobody uses this password: password login is off (D3).
            password: randomBytes(32).toString('base64url'),
            shouldChangePassword: false,
            notify: false,
          },
        });
        userIds.set(a.user.email, u.id);
        log(`created user ${a.user.email}`);
        break;
      }
      case 'renameUser':
        await updateUserAdmin({ id: a.userId, userAdminUpdateDto: { name: a.to } });
        log(`renamed ${a.email} to "${a.to}"`);
        break;
      case 'createAlbum': {
        const album = await createAlbum({ createAlbumDto: { albumName: a.title } });
        albumIds.set(a.albumKey, album.id);
        log(`created album "${a.title}"`);
        break;
      }
      case 'addMember':
        await addUsersToAlbum({
          id: need(albumIds, a.albumKey, 'album'),
          addUsersDto: { albumUsers: [{ userId: need(userIds, a.email, 'user'), role: sdkRole(a.role) }] },
        });
        log(`shared "${a.title}" with ${a.email} as ${a.role}`);
        break;
      case 'changeRole':
        await updateAlbumUser({ id: a.albumId, userId: a.userId, updateAlbumUserDto: { role: sdkRole(a.to) } });
        log(`changed ${a.email} on "${a.title}" to ${a.to}`);
        break;
      case 'removeMember':
        await removeUserFromAlbum({ id: a.albumId, userId: a.userId });
        log(`removed ${a.email} from "${a.title}"`);
        break;
    }
  }
}
