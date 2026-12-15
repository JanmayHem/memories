// Reads people.yaml, checks it, and expands it into the access that Immich
// must have. This file has no network code, so CI can run it on every PR.
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { z } from 'zod';

const GIB = 1024 ** 3;
/** Default quota for members: enough for a profile picture, not for uploads. */
export const DEFAULT_MEMBER_QUOTA_GIB = 1;

const email = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email({ message: 'not a valid email address' }));

const slug = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]*$/, 'use lowercase letters, digits and "-" only');

const personSchema = z.strictObject({
  name: z.string().trim().min(1),
  email,
  role: z.enum(['admin', 'member']).default('member'),
  face_opt_in: z.boolean().default(false),
  // null = no limit. Applied only when the companion creates the account.
  quota_gib: z.number().positive().nullable().optional(),
});

// A member is an email, or "*group" for every member of a group.
const memberRef = z.string().trim().toLowerCase();

const albumSchema = z.strictObject({
  title: z.string().trim().min(1),
  owner: email,
  contributors: z.array(memberRef).default([]),
  viewers: z.array(memberRef).default([]),
  share_by_face: z.boolean().default(false),
  private: z.boolean().default(false),
});

const fileSchema = z.strictObject({
  people: z.array(personSchema).min(1),
  groups: z.record(slug, z.array(email)).default({}),
  albums: z.record(slug, albumSchema).nullable().default({}).transform((a) => a ?? {}),
});

export type PeopleFile = z.infer<typeof fileSchema>;
export type Person = z.infer<typeof personSchema>;

export type AlbumRole = 'editor' | 'viewer';

export interface DesiredUser {
  email: string;
  name: string;
  isAdmin: boolean;
  /** Bytes, or null for no limit. */
  quotaBytes: number | null;
}

export interface DesiredAlbum {
  key: string;
  title: string;
  owner: string;
  /** email -> role. The owner is never in this map. */
  members: Map<string, AlbumRole>;
}

export interface Desired {
  users: Map<string, DesiredUser>;
  albums: DesiredAlbum[];
}

export class ConfigError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(`people.yaml has ${problems.length} problem(s):\n  - ${problems.join('\n  - ')}`);
    this.name = 'ConfigError';
    this.problems = problems;
  }
}

export function loadPeopleFile(path: string): Desired {
  return parsePeopleYaml(readFileSync(path, 'utf8'));
}

export function parsePeopleYaml(text: string): Desired {
  let raw: unknown;
  try {
    raw = parse(text);
  } catch (err) {
    throw new ConfigError([`YAML syntax: ${(err as Error).message}`]);
  }
  const result = fileSchema.safeParse(raw);
  if (!result.success) {
    throw new ConfigError(
      result.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
    );
  }
  return expand(result.data);
}

/** Cross-checks that a schema cannot express, then the expanded access. */
export function expand(file: PeopleFile): Desired {
  const problems: string[] = [];
  const users = new Map<string, DesiredUser>();

  for (const p of file.people) {
    if (users.has(p.email)) {
      problems.push(`people: ${p.email} is listed more than once`);
      continue;
    }
    const defaultQuota = p.role === 'admin' ? null : DEFAULT_MEMBER_QUOTA_GIB;
    const quotaGib = p.quota_gib === undefined ? defaultQuota : p.quota_gib;
    users.set(p.email, {
      email: p.email,
      name: p.name,
      isAdmin: p.role === 'admin',
      quotaBytes: quotaGib === null ? null : Math.round(quotaGib * GIB),
    });
  }

  for (const [group, members] of Object.entries(file.groups)) {
    for (const m of members) {
      if (!users.has(m)) problems.push(`groups.${group}: ${m} is not in people`);
    }
  }

  const resolve = (where: string, refs: string[]): string[] => {
    const out: string[] = [];
    for (const ref of refs) {
      if (ref.startsWith('*')) {
        const members = file.groups[ref.slice(1)];
        if (!members) problems.push(`${where}: group "${ref.slice(1)}" does not exist`);
        else out.push(...members);
      } else if (!users.has(ref)) {
        problems.push(`${where}: ${ref} is not in people`);
      } else {
        out.push(ref);
      }
    }
    return out;
  };

  const albums: DesiredAlbum[] = [];
  const titles = new Map<string, string>();
  for (const [key, a] of Object.entries(file.albums)) {
    const where = `albums.${key}`;
    const owner = users.get(a.owner);
    if (!owner) problems.push(`${where}.owner: ${a.owner} is not in people`);
    else if (!owner.isAdmin) problems.push(`${where}.owner: ${a.owner} must have role admin`);

    const other = titles.get(a.title.toLowerCase());
    if (other) problems.push(`${where}.title: "${a.title}" is also the title of albums.${other}`);
    titles.set(a.title.toLowerCase(), key);

    // D11: access is per album. Face matching never grants access.
    if (a.share_by_face) {
      problems.push(`${where}.share_by_face: must be false (architecture D11)`);
    }

    const members = new Map<string, AlbumRole>();
    for (const e of resolve(`${where}.viewers`, a.viewers)) members.set(e, 'viewer');
    // Contributor wins when a person is in both lists (for example, through a group).
    for (const e of resolve(`${where}.contributors`, a.contributors)) members.set(e, 'editor');
    members.delete(a.owner);

    albums.push({ key, title: a.title, owner: a.owner, members });
  }

  if (problems.length) throw new ConfigError(problems);
  return { users, albums };
}
