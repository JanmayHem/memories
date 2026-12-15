# Runbook

This runbook is for the admin and the second admin. Do the steps in sequence.
Each step tells you what to do and how to make sure that it is correct.

Placeholders:
- `<domain>`: the root domain, for example `memories.example.com`.
- `<photos-host>`: the Immich subdomain, for example `photos.memories.example.com`.
- `<vm-ip>`: the public IP address of the VM.

---

## Phase 0 – Accounts (manual)

1. Create the Oracle Cloud account. Select the home region carefully. You cannot
   change it later. Mumbai or Hyderabad gives low latency, if Ampere A1 capacity
   is available.
2. Buy the domain.
3. Create the Hetzner Storage Box (BX11). Phase 3 uses it.
4. Buy the external HDD. Phase 3 uses it.
5. Make an SSH key for yourself if you do not have one:
   `ssh-keygen -t ed25519 -C janmay`.

---

## Phase 1 – Foundation

### 1.1 Create the VM

1. In the OCI console, create an instance:
   - Image: Canonical Ubuntu 24.04 (aarch64).
   - Shape: VM.Standard.A1.Flex, 2 OCPU, 12 GB memory.
   - Boot volume: 50 GB.
   - Public IPv4 address: yes. Reserve it, so that it does not change.
   - Advanced options > Management > cloud-init: paste `infra/cloud-init.yaml`.
     Before you paste, replace the SSH key placeholder with your public key.
2. If the console shows "Out of capacity", try again later or in a different
   availability domain.
3. Open ports in the subnet security list (Networking > VCN > Security Lists >
   Ingress rules). Add, source `0.0.0.0/0`:
   - TCP 80
   - TCP 443
   - UDP 443
4. Make sure that it is correct:
   ```bash
   ssh memories@<vm-ip> 'cloud-init status --wait && docker compose version'
   ```
   The output must show `status: done` and a Compose version.

### 1.2 Attach and mount the data volume

1. In the OCI console, create a block volume of about 150 GB in the same
   availability domain. The free tier allows 200 GB in total, boot volume included.
2. Attach it to the instance: type **Paravirtualized**, and select **Use consistent
   device paths** with device `/dev/oracleoci/oraclevdb`.
3. Copy the script to the VM and run it. Use `--format` only the first time:
   ```bash
   scp infra/scripts/mount-data-volume.sh memories@<vm-ip>:
   ssh memories@<vm-ip> 'sudo ./mount-data-volume.sh --format'
   ```
4. Make sure that it is correct: the output shows about 150G on `/srv/photos`.
   Reboot the VM one time and make sure that `/srv/photos` is mounted again.

### 1.3 DNS

1. Make two A records that point to `<vm-ip>`: `<domain>` and `<photos-host>`.
2. If you use Cloudflare, set both records to **DNS only** (grey cloud).
   The Cloudflare proxy limits uploads to 100 MB, which stops video uploads.
3. Make sure that it is correct: `dig +short <photos-host>` shows `<vm-ip>`.

### 1.4 Google OAuth client

1. In Google Cloud console, create a project named `memories`.
2. Google Auth Platform > Branding: app name `Memories`, your support email.
3. Audience: **External**. Then select **Publish app**. With only the
   `openid email profile` scopes, Google does not need a verification review.
   (In "Testing" mode only listed test users can sign in.)
4. Clients > Create client > **Web application**. Authorized redirect URIs:
   - `https://<photos-host>/auth/login`
   - `https://<photos-host>/user-settings`
   - `https://<photos-host>/api/oauth/mobile-redirect`
5. Keep the client ID and client secret for step 1.5.

### 1.5 First deploy (by hand)

1. Copy `infra/` to the VM:
   ```bash
   rsync -az --exclude .env --exclude immich/immich-config.yaml --exclude data/ infra/ memories@<vm-ip>:/opt/memories/infra/
   ```
2. On the VM, make the `.env` file:
   ```bash
   cd /opt/memories/infra && cp .env.example .env && chmod 600 .env && nano .env
   ```
   Fill in every value. Use `openssl rand -hex 24` for `DB_PASSWORD`.
   Keep `PASSWORD_LOGIN_ENABLED=false`.
   DNS (step 1.3) must resolve before you deploy. Immich stops with
   `ENOTFOUND <photos-host>` if it cannot resolve its own domain.
3. Deploy:
   ```bash
   ./deploy.sh
   ```
   The first start pulls about 2 GB of images. All services must show `healthy`.
4. Make sure that it is correct:
   - `https://<domain>` shows the Memories placeholder page with a valid certificate.
   - `https://<photos-host>` shows the Immich welcome page.

### 1.6 Create the admin account

1. Open `https://<photos-host>`. Immich asks you to create the admin account.
   (Admin sign-up works while password login is off.)
2. Use the **same email as your Google account**. Use a long random password.
   Keep it in the password manager. This is the **break-glass password**.
3. Select **Sign in with Google** and use the same Google account.
   You must arrive in your own library. This proves that Google login links to
   the existing account by email.
4. Make sure that it is correct: `https://<photos-host>/auth/login?autoLaunch=0`
   shows no password form, only the Google button.
5. Do the break-glass procedure (below) one time, so that you know it works.
6. Protect the Google account behind the admin: use a hardware key or an
   authenticator app.

### 1.7 Turn on deploys from GitHub

1. On your laptop, make a deploy key with no passphrase:
   ```bash
   ssh-keygen -t ed25519 -N '' -C github-deploy -f ~/.ssh/memories_deploy
   ```
2. Add `~/.ssh/memories_deploy.pub` to `/home/memories/.ssh/authorized_keys` on the VM.
3. In GitHub > Settings > Environments, create the environment `production`.
   Add these environment secrets:
   | Secret | Value |
   |---|---|
   | `DEPLOY_HOST` | `<vm-ip>` |
   | `DEPLOY_USER` | `memories` |
   | `DEPLOY_SSH_KEY` | contents of `~/.ssh/memories_deploy` |
   | `DEPLOY_KNOWN_HOSTS` | output of `ssh-keyscan -t ed25519 <vm-ip>` |
4. In Settings > Secrets and variables > Actions > Variables, add
   `DEPLOY_ENABLED` = `true`.
5. Make sure that it is correct: Actions > Deploy > Run workflow. The run must
   pass, and the last log lines must show `deploy: done`.

**Phase 1 gate:** the placeholder page has HTTPS, and a merge to `main` deploys
without manual steps.

---

## Phase 2 – Immich core

1. Install the Renovate GitHub app on the `memories` repo only
   (https://github.com/apps/renovate). Renovate reads `.github/renovate.json`.
2. Upload one real album from your laptop (Immich web, or the Immich mobile
   app with server URL `https://<photos-host>`).
3. In Administration > Job Queues, wait until all queues are empty. Face
   detection on 2 ARM cores takes hours for ~1,500 photos. This is normal.
4. Make sure that it is correct:
   - Explore shows face clusters.
   - Smart search finds photos with a phrase such as "beach at sunset".
   - The Immich mobile app signs in with Google.
   - `df -h /srv/photos` shows the expected use.

**Phase 2 gate:** one real album is indexed, search works, and mobile login works.
Do **not** invite other people before the Phase 3 restore drill passes.

---

## Phase 3 – Backups and restore drill

All commands run on the VM as root (`sudo -i`), unless the step says "laptop".

### 3.1 Storage Box SSH access

1. In Hetzner Robot > Storage Box: turn on **SSH support** and **External
   reachability**. Note the user (`uXXXXXX`) and the host
   (`uXXXXXX.your-storagebox.de`).
2. Make a key for root and install it on the box (port 23):
   ```bash
   ssh-keygen -t ed25519 -N '' -f /root/.ssh/storagebox
   cat /root/.ssh/storagebox.pub | ssh -p 23 uXXXXXX@uXXXXXX.your-storagebox.de install-ssh-key
   ```
3. Add the alias to `/root/.ssh/config`:
   ```
   Host storagebox
     HostName uXXXXXX.your-storagebox.de
     User uXXXXXX
     Port 23
     IdentityFile /root/.ssh/storagebox
     ServerAliveInterval 60
   ```
4. Check: `ssh storagebox ls` lists the box with no password prompt.

### 3.2 restic repository

1. Install restic: `apt-get install -y restic && restic self-update`.
2. Make the repository password and keep it safe:
   ```bash
   install -d -m 700 /root/.config/memories
   openssl rand -base64 32 > /root/.config/memories/restic-password
   chmod 600 /root/.config/memories/restic-password
   cat /root/.config/memories/restic-password
   ```
   Put this password in your password manager **and** on paper with the age
   key. Without it, the backups cannot be read. Give a copy to the second admin.
3. Create the repository:
   ```bash
   RESTIC_PASSWORD_FILE=/root/.config/memories/restic-password \
     restic -r sftp:storagebox:memories-restic init
   ```

### 3.3 Healthchecks

1. Make a free account at healthchecks.io. Add the email and the Telegram
   integration.
2. Create three checks:

   | Name | Schedule | Grace |
   |---|---|---|
   | `memories-backup` | daily (cron `0 3 * * *`, Asia/Kolkata) | 6 h |
   | `memories-disk` (disk and memory) | daily (cron `0 8 * * *`, Asia/Kolkata) | 2 h |
   | `memories-home-copy` | weekly | 3 days |

3. Settings > API keys: make a **read-only** key. In GitHub, add it as the
   repository secret `HC_API_KEY_READONLY`. The weekly `backup-watch` workflow
   opens an issue if a check is not up.

### 3.4 Install the backup

1. Copy the example and fill in the two ping URLs:
   ```bash
   cd /opt/memories/backup
   cp backup.env.example backup.env
   nano backup.env        # HC_BACKUP_URL, HC_DISK_URL
   ```
2. Install the timers: `./install.sh`. After this, each deploy keeps the units
   up to date (`install.sh --if-configured`).
3. Run the first backup now and watch it:
   ```bash
   systemctl start memories-backup.service
   journalctl -u memories-backup -f
   ```
   The first backup of 60 GB takes a few hours (upload speed). The next ones
   take minutes.
4. Check: `systemctl list-timers 'memories-*'` shows three timers (backup,
   disk check, memory sample), and the
   `memories-backup` check in healthchecks.io is green.

### 3.5 Weekly home copy (laptop)

1. On the Mac, install restic (`brew install restic`). Add the same `storagebox`
   alias to `~/.ssh/config` with a key of your own (step 3.1).
2. Store the repository password in the keychain (the HDD copy uses the same
   password):
   ```bash
   security add-generic-password -a "$USER" -s memories-restic -w
   ```
3. Format the HDD as APFS (encrypted) with the name `MemoriesBackup`.
4. One time: `./backup/copy-to-home.sh --init`.
5. Each Sunday: plug in the HDD and run `HC_HOME_URL=<ping-url> ./backup/copy-to-home.sh`.
   When it prints "Home copy OK", unplug the HDD.

### 3.6 Restore drill (do this before you invite people)

The drill proves that a backup can make a new, working server. Do it on a
**second, temporary VM**, never on the live one.

1. Make a new A1 VM with the same `cloud-init.yaml` and a new block volume.
   Mount it at `/srv/photos` (step 1.2).
2. Do step 3.1 (SSH to the box) and copy the restic password to
   `/root/.config/memories/restic-password`.
3. Get the scripts (the repository is public, or copy them with `scp`) and
   run the restore:
   ```bash
   git clone https://github.com/JanmayHem/memories /root/memories
   RESTIC_REPOSITORY=sftp:storagebox:memories-restic \
   RESTIC_PASSWORD_FILE=/root/.config/memories/restic-password \
     /root/memories/backup/restore.sh
   ```
   The script restores `/opt/memories` (with `.env`), the photos and the newest
   DB dump, loads the dump into an empty Postgres, and runs `deploy.sh`.
4. On your laptop, add `<vm-ip-of-drill> <photos-host>` to `/etc/hosts`. Sign
   in, open three albums, and check that the photos, the thumbnails and the
   face names are there.
5. Write the time from the end of `restore.sh` here, then delete the drill VM
   and its volume, and remove the `/etc/hosts` line.

| Date | Library size | Restore time | Result |
|---|---|---|---|
| 2026-12-14 | 6 photos (local Docker drill) | 81 s | pass: users, album, sharing, originals, thumbnails |

**Phase 3 gate:** a nightly backup is green for 3 days, the home copy ran one
time, and the restore drill on a second VM passed.

---

## Phase 4 – Companion: people.yaml controls access

After this phase, you never create users or share albums by hand. You change
`people.yaml` in a pull request. CI checks the file. After the merge, the
deploy makes Immich agree with it.

### 4.1 Make the companion's API key

1. Sign in to Immich as the admin (the `owner` of the albums in `people.yaml`).
2. Account Settings > API Keys > New API Key. Name: `companion`. Select only
   these permissions:

   | Permission | Why |
   |---|---|
   | `user.read` | find out which account owns the key |
   | `adminUser.read`, `adminUser.create`, `adminUser.update` | list, create and rename users |
   | `album.read`, `album.create` | find and create the albums |
   | `albumUser.create`, `albumUser.update`, `albumUser.delete` | share, change role, unshare |

   The key cannot delete users, photos or albums, and cannot change settings.
3. On the VM, put the key in `/opt/memories/infra/.env`:
   `COMPANION_API_KEY=<key>`. Do not run `deploy.sh` yet.

### 4.2 First run: look before you apply

1. Put the real Gmail addresses in `people.yaml`, and merge the PR. If
   `COMPANION_API_KEY` is still empty on the VM, the deploy skips the sync.
2. On the VM, see what the companion would do:
   ```bash
   cd /opt/memories/infra
   docker compose run --rm companion plan
   ```
   `+` adds, `~` changes, `-` removes a share. Warnings name accounts that are
   in Immich but not in `people.yaml`; the companion never deletes them.
3. If the plan is correct: `./deploy.sh`. The last lines show each change.
4. Make sure that it is correct: `docker compose run --rm companion plan`
   prints "No changes".

**Phase 4 gate:** a PR that adds one person makes their account and their
shares, with no manual step in Immich.

---

## Operations

### Add a person, or give them an album

1. In `people.yaml`, add them under `people` with their **exact** Google email,
   and add the email to a group (or to an album's `viewers`).
2. Open a pull request. CI checks the file (unknown emails, missing groups,
   duplicate people).
3. Merge. The deploy creates the account (quota 1 GiB unless `quota_gib` is
   set) and shares the albums.
4. Send them `docs/onboarding.md`.

### Remove a person from an album

Remove their email from the group or the album, and merge. The companion
unshares the album. It does **not** delete the account: delete it by hand in
Administration > Users if you want to.

If one change removes more than 3 shares, the deploy stops with "Refused" (a
typo must not lock out a whole wedding). If the removal is intended: Actions >
Deploy > Run workflow, and select **allow_removals**.

### The companion reports an error

| Message | Fix |
|---|---|
| `... is in the Immich trash` | Restore the user in Administration > Users, or remove them from `people.yaml`. |
| `you own 2 albums named "..."` | Rename or merge the albums in Immich. |
| `the API key belongs to ...` | Make the key with the account that is the album `owner`. |
| `Immich is 3.5.x, but the companion is built for 3.4.x` | Update `@immich/sdk` and `EXPECTED_SERVER` in the same PR as the Immich images. |
| `[HTTP 401] Invalid API key` | Make a new key (4.1) and update `.env`. |
| `[HTTP 403]` | The key is missing a permission from the table in 4.1. |

### Bulk import an album (for example, the wedding: 50–60 GB)

1. In the Oracle console, edit the VM shape to **4 OCPU / 24 GB** (the full
   free A1 limit). The VM restarts.
2. On your laptop, install the Immich CLI and make an API key in Immich
   (Account Settings > API Keys):
   ```bash
   npm i -g @immich/cli
   immich login https://<photos-host> <api-key>
   ```
3. Upload one folder per album. `--album-name` makes the album:
   ```bash
   immich upload --recursive --album-name "Nitya Darshna wedding" ~/Photos/wedding
   immich upload --recursive --album-name "Vietnam 2026" ~/Photos/vietnam
   ```
   The CLI skips files that are already on the server, so you can run it again
   after a break.
4. Wait until Administration > Job Queues is empty (faces and search, about
   one day for the wedding).
5. Run a backup at once: `sudo systemctl start memories-backup.service`.
6. Edit the VM shape back to **2 OCPU / 12 GB**.
7. Run a deploy (or `docker compose run --rm companion apply`) to share the
   album as `people.yaml` says. The album title in `people.yaml` must be the
   same as `--album-name`.

### Oracle idle warning (memory alert, or an email from Oracle)

Oracle can stop an Always Free VM when CPU, network and memory are all below
20% for 7 days (architecture D15). The `memories-disk` check fails with
"under the 22% limit" before that can occur. Oracle also sends an email 7 days
before it stops a VM.

1. Look at the numbers: `free -m` and `tail /var/lib/memories/mem-samples.log`.
   Also look at the `MemoryUtilization` metric in the Oracle console (Instance >
   Metrics).
2. Make sure the ML models are loaded:
   `docker logs immich_machine_learning 2>&1 | grep Preloading` shows four
   models, and `docker stats --no-stream` shows about 1 GB for
   `immich_machine_learning`. If not, run `./deploy.sh` again.
3. If memory is still low, the VM may be larger than it must be. After the bulk
   import, resize it back to 2 OCPU / 12 GB (Bulk import, step 6).
4. If Oracle stops the VM anyway, start it again in the Oracle console. If the
   console says there is no A1 capacity, try again later, or restore to a new
   VM from the backup (3.6).

### Break-glass login (Google login does not work)

1. On the VM, set `PASSWORD_LOGIN_ENABLED=true` in `.env`, then run `./deploy.sh`.
2. Open `https://<photos-host>/auth/login?autoLaunch=0` and sign in with the
   admin email and the break-glass password.
3. When the problem is fixed, set `PASSWORD_LOGIN_ENABLED=false` and run
   `./deploy.sh` again.

### Change an Immich setting

Immich settings are in `infra/immich/immich-config.template.yaml`. The admin UI
cannot change them. Change the file in a pull request. The deploy restarts
`immich-server` when the rendered config changes.

### Update Immich (monthly)

1. Renovate opens a PR named "Update Immich". Read the release notes for
   breaking changes.
2. Compare `infra/docker-compose.yml` with Immich's `docker/docker-compose.yml`
   at the new tag. Copy changes to Postgres or Valkey (image digests) by hand.
3. Make a DB dump: Administration > Job Queues > Create job > Create Database Dump.
4. Merge. The deploy workflow updates the server.

### Keep an encrypted copy of `.env` (sops + age)

1. Install `sops` and `age` on your laptop. Make a key one time:
   `age-keygen -o ~/.config/sops/age/keys.txt`.
2. Put the public key (`age1...`) in `.sops.yaml`.
3. Copy the server `.env` to your laptop and encrypt it:
   ```bash
   sops --encrypt --input-type dotenv --output-type dotenv server.env > secrets/prod.sops.env
   ```
   Delete the plain copy. Commit `secrets/prod.sops.env`.
4. Keep the private age key offline (password manager plus a printed copy).
   Give a copy to the second admin.

### Useful commands (on the VM, in `/opt/memories/infra`)

| Task | Command |
|---|---|
| Status | `docker compose ps` |
| Logs | `docker compose logs -f --tail 100 immich-server` |
| Restart all | `docker compose restart` |
| Validate only | `./deploy.sh --check` |
| Immich admin CLI | `docker compose exec immich-server immich-admin list-users` |
| Disk use | `df -h /srv/photos /` |
| Backup now | `sudo systemctl start memories-backup.service` |
| Backup log | `journalctl -u memories-backup -n 100` |
| Access plan | `docker compose run --rm companion plan` |
| Snapshots | `sudo restic -r sftp:storagebox:memories-restic --password-file /root/.config/memories/restic-password snapshots` |
