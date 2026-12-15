# Architecture

Memories is a private photo platform for 15–20 family members and friends.
Immich is the center. A small custom layer adds personal "You" albums and a
trip-first gallery.

## Design rules

1. **Immich makes all access decisions.** Immich keeps the photos, does the ML,
   does the login and enforces permissions. The web UI calls Immich as the user
   who is signed in. The companion uses an admin API key and changes users,
   albums and memberships only through the Immich API.
2. **The repo is the record of truth for people.** `people.yaml` holds people,
   groups, albums, roles, opt-ins and face links. An access change is a pull
   request. The companion makes Immich agree with the file.
3. **Custom code is thin and you can replace it.** If the web UI or the
   companion fails, Immich and its mobile app continue to work.
4. **Every original photo is in three places**: the Oracle VM, the Hetzner
   Storage Box and a drive at home.
5. **The repo never holds media or plain-text secrets.**

## Components

```
                Browser / Immich mobile app
                           │ HTTPS
┌──────────────────────────▼───────────────────────────── Oracle ARM VM ──┐
│  Caddy (TLS) ── <DOMAIN> ─────────► web (SvelteKit, Phase 6)            │
│              └─ <PHOTOS_HOST> ──┐        │ calls API as the user        │
│                                 ▼        ▼                              │
│                        immich-server ◄── companion (Phase 4)            │
│                         │    │    │       admin API key                 │
│                 Postgres  Valkey  immich-machine-learning               │
│                         │                                               │
│               /srv/photos (block volume): library/, postgres/           │
└─────────────────────────┼───────────────────────────────────────────────┘
                          ▼ restic, nightly 03:00 (Phase 3)
                 Hetzner Storage Box ──► home HDD (weekly restic copy)
```

| Path | What | Phase |
|---|---|---|
| `infra/docker-compose.yml` | The whole stack | 1–2 |
| `infra/caddy/Caddyfile` | TLS and routing | 1 |
| `infra/immich/immich-config.template.yaml` | Immich settings as code | 2 |
| `infra/cloud-init.yaml` | VM bootstrap | 1 |
| `infra/deploy.sh` | Idempotent deploy on the server | 1 |
| `backup/` | restic backup and restore | 3 |
| `companion/` | people.yaml sync (v0); You albums, link audit later | 4–5 |
| `web/` | Custom gallery | 6 |

## Decisions

### D1. Immich is on a subdomain, the custom UI is on the root domain
Immich cannot run on a sub-path. `photos.<domain>` serves Immich and the mobile
app. `<domain>` serves the custom UI (a placeholder page until Phase 6).

### D2. Immich settings live in the repo
Immich loads `immich-config.yaml` (rendered from the template by `deploy.sh`).
When a config file is present, the admin UI cannot change settings. This is
intentional: login and access settings change only through a pull request.
Secrets come from `.env` on the server, never from the repo.

### D3. Login is Google only, and auto-registration is off
`oauth.autoRegister: false`. An account must exist for the exact email before
that person can sign in. On the first Google sign-in, Immich links the login to
the existing account by email. Password login is off. The first admin account
keeps a password for break-glass use only (see the runbook). Passkey login
(new in Immich v3.4, on by default) is also off, so Google is the only door.

### D4. Only the admin uploads at first
Immich groups faces per uploading account. One uploader gives one face library,
so each person is one face cluster. Contributor uploads come later; then the
companion merges clusters across uploaders.

### D5. Share by face is off on all albums
The "within reach" rule is the default: a You album only contains photos from
albums that the person can already see. An album owner can opt in later.

### D6. The companion is TypeScript (Phase 4)
The web UI and the companion share `@immich/sdk`, one set of types and one set
of contract tests against the pinned Immich version.

### D7. The companion keeps a small SQLite state file (Phase 4–5)
The review queue, share-by-face approvals and "don't share" flags have no place
in Immich or in `people.yaml`. They are metadata only, never photos. The nightly
backup includes this file.

### D8. You albums belong to the admin (Phase 5)
Each You album is owned by the admin account and shared with its person as a
viewer. The companion is the only writer.

### D9. Deploys copy `infra/` with rsync
The server does not need access to GitHub. GitHub Actions copies `infra/` to a
side folder, checks it against the real `.env`, then copies it to the live
folder and runs `deploy.sh`. Folders, not single files, are bind-mounted, so an
atomic file replace is visible to the running containers.

### D10. Versions are pinned exactly
Immich server and ML use the same exact tag. Postgres and Valkey use the digests
from Immich's own compose file and change only with Immich. Renovate opens one
PR per Immich release, and a human merges it after reading the release notes.
Stay on the 3.x line until 4.0 is stable and has had a few patch releases.

### D11. Everyone in an album sees all of it; the face filter is a view
Each album is shared with its people as a whole (for example, all wedding
guests see all wedding photos). Face matching never gives access to a photo.
It only sorts what a person can already see: the You album (Phase 5) and the
people chips on the trip page (Phase 6). Only people who opted in
(`face_opt_in` in `people.yaml`) get a name, so only they can be selected in
a filter. Immich keeps face clusters in the uploader's library, so viewers
cannot filter a shared album by person in Immich's own pages; our code adds
the filter, after Immich confirms that the user can open the album.

### D12. Storage budget
The data volume is about 150 GB. Launch content: Vietnam 2026 (~5 GB) and the
wedding (50–60 GB), plus ~5% for thumbnails and some video copies: about
70–85 GB. The disk check alerts at 80%. Then add Oracle block storage or move
to a larger VPS with `restore.sh`. For the first big import, run the VM at
4 OCPU / 24 GB (the full free limit), then resize to 2 OCPU / 12 GB.

### D13. What the backup holds
restic, nightly at 03:00 IST, to the Hetzner Storage Box; weekly `restic copy`
to the home HDD. Each snapshot holds the originals (`upload/`, `library/`),
`profile/`, Immich's own DB dumps, a fresh DB dump made by `backup.sh`,
`thumbs/`, and `/opt/memories` (with `infra/.env`). `encoded-video/` is left
out; Immich makes it again. `thumbs/` is in because the restore drill showed
that Immich's "Missing" thumbnail job trusts the database and does nothing
after a restore, so without it a restore needs hours of regeneration.
Retention: 7 daily, 4 weekly, 12 monthly, grouped by host.

### D14. Companion v0: what it may change
The companion runs one time after each deploy (`deploy.sh`) and by hand
(`docker compose run --rm companion plan|apply`). It is a single bundled file
built in GitHub Actions and run in the pinned `node` image, so the server needs
no npm and no registry.
- **Users:** it creates missing users (random password, no email, quota 1 GiB
  for members) and fixes names. It never deletes a user and never changes the
  admin flag; it only warns.
- **Albums:** it manages only albums that the API key's account owns, found by
  title. It creates missing albums and makes the shares exactly agree with
  `people.yaml`: add, change role (contributor = Immich `editor`), remove.
  Albums that are not in `people.yaml` are not touched.
- **Guards:** `validate` runs in CI on each PR. `apply` stops on any error
  before it changes anything, and refuses more than 3 removals in one run
  unless `--allow-removals` is given. The API key has only the 9 permissions
  that these steps need. `@immich/sdk` is pinned to the server version, and
  the companion refuses to run against another minor version.
- **No state file yet.** v0 computes everything from `people.yaml` and the live
  Immich state. The SQLite file of D7 arrives with the review queue (Phase 5).

### D15. Keep the VM out of Oracle's "idle" class
Oracle can reclaim an Always Free VM that is idle for 7 days: the 95th
percentile of CPU, network and (on A1 shapes) memory use are all below 20%.
A family photo server is quiet most of the day, so CPU and network are almost
always below 20%. Memory is the condition that we can keep above the limit
with real work:
- **ML models stay loaded.** `MACHINE_LEARNING_MODEL_TTL: 0` and the
  `MACHINE_LEARNING_PRELOAD__*` settings load the search (CLIP) and face models
  at start and never unload them. Measured on the pinned v3.4.2 image (arm64):
  the ML container uses about 960 MiB with the models, 240 MiB without. Search
  is also faster, because the models do not load again.
- **The margin is small.** Measured idle with an empty library: server 889 MiB,
  ML 796 MiB, Postgres 561 MiB, Valkey 11 MiB, about 2.3 GiB. With the OS,
  Docker and Caddy, that is about 24% of 12 GB; without the preloaded models,
  about 19%. A real library makes Postgres and the server use more.
- **We measure it.** `mem-sample.sh` writes the memory use every 5 minutes, and
  the daily disk check alerts when the 7-day 95th percentile is below 22%. It
  uses MemTotal − MemAvailable (no page cache), which is the lower value.
- **No fake load.** We do not burn CPU to look busy. It takes CPU from Immich,
  and Oracle can see it as abuse of the free tier.
- **Not a guarantee.** Users report that Oracle stopped VMs that were not idle,
  and that it closed free accounts with no reason. The off-site backup (D13) is
  the answer to that risk, not this decision.
