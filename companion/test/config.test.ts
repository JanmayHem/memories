import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ConfigError, parsePeopleYaml } from '../src/config.ts';

const base = `
people:
  - { name: Janmay, email: Janmay@Example.com, role: admin }
  - { name: Rhea, email: rhea@example.com }
  - { name: Kabir, email: kabir@example.com, quota_gib: null }
groups:
  trip: [rhea@example.com, kabir@example.com]
albums:
  vietnam:
    title: Vietnam 2026
    owner: janmay@example.com
    viewers: ["*trip"]
    contributors: [kabir@example.com]
`;

const problems = (yaml: string): string[] => {
  try {
    parsePeopleYaml(yaml);
  } catch (e) {
    if (e instanceof ConfigError) return e.problems;
    throw e;
  }
  return [];
};

describe('parsePeopleYaml', () => {
  it('expands groups, lowercases emails and lets contributor win', () => {
    const d = parsePeopleYaml(base);
    expect([...d.users.keys()]).toEqual(['janmay@example.com', 'rhea@example.com', 'kabir@example.com']);
    expect(d.albums[0]?.members).toEqual(
      new Map([
        ['rhea@example.com', 'viewer'],
        ['kabir@example.com', 'editor'],
      ]),
    );
  });

  it('gives members a 1 GiB quota and admins none, unless set', () => {
    const d = parsePeopleYaml(base);
    expect(d.users.get('janmay@example.com')?.quotaBytes).toBeNull();
    expect(d.users.get('rhea@example.com')?.quotaBytes).toBe(1024 ** 3);
    expect(d.users.get('kabir@example.com')?.quotaBytes).toBeNull();
  });

  it('never lists the owner as a member', () => {
    const d = parsePeopleYaml(base.replace('["*trip"]', '["*trip", janmay@example.com]'));
    expect(d.albums[0]?.members.has('janmay@example.com')).toBe(false);
  });

  it('reports unknown people and groups', () => {
    const p = problems(base.replace('["*trip"]', '["*nope", zoe@example.com]'));
    expect(p).toContain('albums.vietnam.viewers: group "nope" does not exist');
    expect(p).toContain('albums.vietnam.viewers: zoe@example.com is not in people');
  });

  it('rejects duplicates, a non-admin owner, share_by_face and same titles', () => {
    const yaml = `${base}
  copy:
    title: vietnam 2026
    owner: rhea@example.com
    share_by_face: true
`.replace('- { name: Kabir', '- { name: Rhea2, email: RHEA@example.com }\n  - { name: Kabir');
    const p = problems(yaml);
    expect(p).toContain('people: rhea@example.com is listed more than once');
    expect(p).toContain('albums.copy.owner: rhea@example.com must have role admin');
    expect(p).toContain('albums.copy.share_by_face: must be false (architecture D11)');
    expect(p.some((x) => x.startsWith('albums.copy.title:'))).toBe(true);
  });

  it('rejects unknown keys and bad emails', () => {
    const p = problems(base.replace('role: admin }', 'role: admin, colour: red }').replace('rhea@example.com }', 'rhea-at-example }'));
    expect(p.some((x) => x.includes('colour'))).toBe(true);
    expect(p.some((x) => x.includes('not a valid email'))).toBe(true);
  });

  it('accepts the people.yaml in this repo', () => {
    const d = parsePeopleYaml(readFileSync(new URL('../../people.yaml', import.meta.url), 'utf8'));
    expect(d.albums.map((a) => a.title)).toEqual(['Vietnam 2026', 'Nitya Darshna wedding']);
  });
});
