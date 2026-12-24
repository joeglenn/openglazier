# Operations

OpenGlazier ships as one Docker image, `ghcr.io/joeglenn/openglazier:<version>`. It runs Postgres 16, the app and Caddy under s6-overlay, and keeps everything in one volume mounted at `/data`. The host scripts live in `infra/scripts/`:

- `og-host.sh` (`start | upgrade | rollback | drill`), installed on the droplet as `openglazier-host`;
- `smoke.sh`;
- `bootstrap-vps.sh`.

Exit codes are `0` ok, `1` failed, `64` usage, `75` refused (restore first) and `78` configuration. A container that refuses to start stops with exit status 1, and `docker logs openglazier` shows the reason on a line starting with `openglazier:` or `og-migrate:`.

## Go-live checklist (owner)

Do these in order. Names in angle brackets are yours to choose; nothing here is a real address. The agent never types a secret: you type each one at a `read -rsp` prompt into `/etc/openglazier/env` (0600). The phase plan's Part B has the costs and the agent's checks for each step.

Before the go-live session, gather:

1. **A DigitalOcean account** with 2FA and a payment method.
2. **The droplet:** `tor1`, Basic Regular, 8 GiB / 4 vCPU / 160 GiB, Ubuntu 24.04 or 26.04 LTS, IPv6 ticked, free monitoring on, your and the agent's SSH public keys, no root password.
3. **A domain name** for the app (for example `glass.<your domain>`): an A and an AAAA record to the droplet, DNS only (no proxy), TTL 300.
4. **Backblaze B2:** a private bucket, an application key limited to it, and a **restic password** you choose. Keep the password and a copy of the env file in your password manager and on paper: without the password no backup can be restored.
5. **Email:** a transactional provider with SMTP on **port 2525** (Email on DigitalOcean), the sending domain verified (SPF, DKIM, then DMARC `p=none`), and the `SMTP_URL` and `MAIL_FROM` values.
6. **Stripe test keys** (secret and publishable). The live keys wait until one real job has passed in test mode.
7. **Uptime Kuma** on an always-on machine of yours: an HTTP keyword monitor on `https://<domain>/readyz` (`"db":"ok"`) with certificate-expiry alerts, and two push monitors (backup: 26 h heartbeat; drill: 32 days). Their push URLs become `BACKUP_PING_URL` and `DRILL_PING_URL`.
8. Optional: **Twilio** (account SID, auth token, sending number) for SMS; your **customer list as CSV** (Importing customers from a CSV file) and your **supplier price sheets**.

Then, in the session (about an hour, with you present):

1. The integrator pushes the release tag (`v1.0.0-rc.<n>`) and its workflow publishes the image. **Make the GHCR package public** once: GitHub → Packages → openglazier → Package settings → Change visibility (GitHub has no API for this).
2. **Bootstrap** the droplet from a checkout of that tag (Install on the droplet, step 1).
3. **Write the env file:** `SERVER_PUBLIC_IPS`, `RESTIC_REPOSITORY`, `RESTIC_PASSWORD`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `SMTP_URL`, `MAIL_FROM`, `BACKUP_PING_URL`, `DRILL_PING_URL` (and the Twilio values if you have them). Leave Stripe out for now: the app refuses to start with only some of the three Stripe values, and the webhook secret exists only after step 4. The agent checks it by printing names and value lengths only.
4. **Test pass on a throwaway volume:** `OG_VOLUME=og-golive-test openglazier-host start <rc version>`, set up a test owner through the tunnel (First run before a domain), save the domain, then `smoke.sh https://<domain> <domain>` (308 over IPv4 and IPv6, HSTS, `/readyz` ok). Register the Stripe test webhook `https://<domain>/api/webhooks/stripe` in the Stripe dashboard, add `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY` and its `whsec_…` as `STRIPE_WEBHOOK_SECRET` to the env file together, recreate the container (`OG_VOLUME=og-golive-test openglazier-host upgrade <rc version>`), and click through a test payment. Back up now (Settings → Backups shows a last offsite run), then `openglazier-host drill` (exit 0, the drill monitor turns green). Remove the test container and volume.
5. **The real instance:** move the preview instance's data in (Moving the preview instance into the image), or `openglazier-host start <version>` on a fresh volume and run the setup wizard through the tunnel.
6. **Domain:** Settings → Domain → the go-live name; for moved data, accept "regenerate links" for unsent documents. `smoke.sh` passes again.
7. **Your data:** customers (Importing customers from a CSV file: dry run, then `--commit`), price sheets the preview did not have (Loading a real supplier price sheet privately), and a newer hardware profile if there is one (`docker exec -i openglazier openglazier load-hardware-profile < <profile>.json`). Delete the copies in `/data/private` afterwards.
8. **Backups:** Back up now. The next morning, Settings → Backups shows the 03:30 run and the backup monitor is green.
9. **Monitoring:** power the droplet off from the DigitalOcean console; Uptime Kuma alerts. Power it on; the container comes back healthy by itself.
10. **Retire the preview:** stop it once your data checks out, and remove its DNS record.
11. **Stripe live mode** later: after one real job has passed end to end in test mode, swap in the live keys and a live webhook secret, then `openglazier-host upgrade <current version>` to recreate the container.

## Install on the dev box

```sh
docker volume create openglazier
docker run -d --name openglazier --restart unless-stopped --stop-timeout 35 --memory 6g \
  -v openglazier:/data -p 127.0.0.1:8640:80 ghcr.io/joeglenn/openglazier:<version>
docker logs openglazier 2>&1 | grep 'Setup token'
```

Open `http://localhost:8640`. It is a secure context, so the service worker works. The script does the same with `OG_PUBLISH=127.0.0.1:8640:80 OG_ETC=<dir with an env file> bash infra/scripts/og-host.sh start <version>`. Only bind loopback: `-p` hides the real client address from Caddy (spec §6 item 3).

## Install on the droplet

1. On a fresh Ubuntu 24.04 or 26.04 LTS droplet, as root, from a checkout of the release tag: `bash infra/scripts/bootstrap-vps.sh`. It sets up Docker with rotated logs, UFW (22, 80, 443 and 443/udp), key-only SSH, fail2ban, unattended upgrades (rebooting at 04:30 when an upgrade needs it), 2 GB of swap, `/etc/openglazier/env` (0600), `openglazier-host`, and a monthly restore drill in root's crontab.
2. Write the env file (below) with `read -rsp`, so no secret lands in the shell history.
3. `openglazier-host start <version>`. It runs the container with `--network host` (Caddy sees real client addresses over IPv4 and IPv6) and `--memory 6g`, waits until it is healthy, runs `smoke.sh` and records the tag in `/etc/openglazier/current-tag`.

The droplet runs nothing else and has no other local users. The app listens on `127.0.0.1:3000`, and Postgres has no TCP port.

## First run before a domain

Before a domain is set there is no HTTPS. Public HTTP gets a `308` to an HTTPS that refuses every name, so a stranger can never reach the setup page. Reach the app through an SSH tunnel:

```sh
ssh -N -L 8640:127.0.0.1:80 root@<droplet>     # then open http://localhost:8640
docker exec openglazier openglazier setup-token  # or: docker logs openglazier | grep 'Setup token'
```

Each `setup-token` makes a new token and the old one stops working. A token is valid for 24 hours.

## Domain and HTTPS

1. Create an A record and an AAAA record for the name (for example `glass.example.com`), pointing at the droplet.
2. Put `SERVER_PUBLIC_IPS=<droplet IPv4>,<droplet IPv6>` in the env file and recreate the container (`openglazier-host upgrade <current version>`). Settings → Domain then checks that the name resolves to this server.
3. Save the name in Settings → Domain. The first HTTPS request gets a Let's Encrypt certificate (on-demand TLS; Caddy asks the app which names are allowed). From then on HTTPS sends `Strict-Transport-Security: max-age=31536000`, and the session cookie is `Secure`.
4. Check from another machine: `bash infra/scripts/smoke.sh https://<domain> <domain>`. It expects a `308` over IPv4 and IPv6 and HSTS on HTTPS.

## Email on DigitalOcean

DigitalOcean blocks outbound ports 25, 465 and 587 on every droplet. Use a transactional provider's port **2525**, for example `SMTP_URL=smtp://<user>:<password>@smtp.<provider>:2525`. Settings → Messages → "Send test email" shows the connection error when a blocked port is used. ops-check alerts travel by the same SMTP, so also set `BACKUP_PING_URL` and `DRILL_PING_URL` (Uptime Kuma push monitors).

## The env file

`/etc/openglazier/env` (0600, root) is passed with `--env-file`. One `NAME=value` per line, with no quotes and no `export`. It holds every secret. Never put it in the repository or in a chat.

| Variable                                                               | Meaning                                                                                                                                           |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SERVER_PUBLIC_IPS`                                                    | the droplet's public addresses, comma-separated; Settings → Domain checks the DNS against them                                                    |
| `SMTP_URL`, `MAIL_FROM`                                                | outgoing email (`smtp://…:2525` or `smtps://…`); leave both out to turn email off                                                                 |
| `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET` | card payments; all three or none                                                                                                                  |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM`               | SMS; all three or none                                                                                                                            |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY`                           | bot check on the public enquiry form; both or none                                                                                                |
| `ORS_API_KEY`, `ORS_BASE_URL`                                          | OpenRouteService drive times (`ORS_BASE_URL` has a default)                                                                                       |
| `LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY`                             | the optional writing assistant                                                                                                                    |
| `RESTIC_REPOSITORY`, `RESTIC_PASSWORD`                                 | the offsite backup repository and its password; without them backups stay local and the app warns at boot                                         |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`                           | the repository's S3 keys (Backblaze B2's S3 API)                                                                                                  |
| `BACKUP_PING_URL`, `DRILL_PING_URL`                                    | push monitors pinged after a good backup and a good drill                                                                                         |
| `APP_ENCRYPTION_KEY`                                                   | leave it out: the first boot generates `/data/config/app-encryption-key`. If set, it must equal the stored key, or the container refuses to start |
| `PG_SHARED_BUFFERS`                                                    | Postgres `shared_buffers` (default `1GB`)                                                                                                         |
| `TRUSTED_PROXIES`, `PLAIN_HTTP_CLIENTS`                                | CIDR lists; the defaults are right for the image (Caddy on loopback; plain HTTP only for private, tailnet and loopback clients)                   |
| `LOG_LEVEL`                                                            | `info` by default                                                                                                                                 |
| `OG_TLS_ISSUER`                                                        | `acme` (default, Let's Encrypt only); `internal` is for the image tests                                                                           |

The image sets the rest itself (`DATABASE_URL`, `STORAGE_FS_ROOT`, `BACKUP_COMMAND`, `CHROMIUM_PATH`, `ROLE`, `CPU_POOL_THREADS`, `PDF_PAGES`, `CHROMIUM_NO_SANDBOX=1`). The database password is generated in `/data/config/db-password` and never leaves the container.

`openglazier-host` reads these host settings from its own environment: `OG_ETC` (`/etc/openglazier`), `OG_NAME` and `OG_VOLUME` (`openglazier`), `OG_REPO` (`ghcr.io/joeglenn/openglazier`), `OG_PUBLISH` (empty = `--network host`), `OG_MEMORY` (`6g`), `OG_DRILL_PORT` (`18649`) and `OG_DOCKER_ARGS` (extra `docker run` arguments, for example a local restic repository's mount).

## Upgrade

```sh
openglazier-host upgrade <new version>
```

It pulls the tag, records the running one in `/etc/openglazier/previous-tag`, and recreates the container on the same volume. If migrations are pending, `og-migrate` first writes a verified `pre-<version>-<utc>.dump` (plus a `.migrations` file listing them) to `/data/backups`, then applies each migration completely or not at all. If the new container does not become healthy, the script stops it and prints the rollback command. It never rolls back by itself.

## Rollback

```sh
openglazier-host rollback
```

It starts the previous tag on the same volume.

- After an **expand** migration, the previous image starts on the newer schema and logs "migration(s) this image does not know (expand only): starting".
- After a **contract** migration (a folder ending `_contract`), the previous image refuses and names the dump taken just before that upgrade. The script then restores that dump and starts the previous image. **Changes made since that upgrade are lost.** By hand: `docker stop openglazier && docker run --rm -v openglazier:/data --entrypoint og-restore ghcr.io/joeglenn/openglazier:<previous> /data/backups/pre-<version>-<utc>.dump`.

## Backups

The app runs `og-backup` at 03:30 in the company's time zone, and on Settings → Backups → "Back up now":

1. a verified `pg_dump` into `/data/backups` (the newest 7 are kept);
2. restic backs up `/data/backups`, `/data/files` and `/data/config` to the offsite repository: 7 daily, 4 weekly and 12 monthly snapshots. **The encryption key travels with the data**, so the restic password is what protects it. Keep that password in the owner's password manager as well as in the env file.

For Backblaze B2, create a bucket and an application key limited to it, then set:

```sh
RESTIC_REPOSITORY=s3:https://<endpoint>/<bucket>/openglazier
RESTIC_PASSWORD=<a long random password>
AWS_ACCESS_KEY_ID=<B2 key ID>
AWS_SECRET_ACCESS_KEY=<B2 application key>
```

The repository is created on the first run. Settings → Backups shows the last dump, the last offsite run and the last error. The ops-check emails the owner when the last offsite backup is older than 26 hours. Run a backup by hand with `docker exec -u og openglazier og-backup`.

## Restore drill

`openglazier-host drill` runs on the 1st of every month at 05:00 (root's crontab; log `/var/log/openglazier-drill.log`). Run it by hand each quarter too.

1. It restores the newest snapshot into a new `og-drill-<utc>` volume (only this one-off restore container gets the env file).
2. It starts that copy with `-e ROLE=web` and no env file, on `127.0.0.1:$OG_DRILL_PORT`. The copy has no workers, crons, email, SMS, payments or restic, so it can never email a customer or write to the repository.
3. It runs `smoke.sh` and `openglazier verify-key` on the copy.
4. It removes the copy and its volume, then pings `DRILL_PING_URL`.

It exits 0 only if every step passed.

## Restore onto a new host

```sh
bash infra/scripts/bootstrap-vps.sh        # then write the same /etc/openglazier/env
docker volume create openglazier
docker run --rm -v openglazier:/data --env-file /etc/openglazier/env --entrypoint og-restore \
  ghcr.io/joeglenn/openglazier:<version> --from-restic latest
openglazier-host start <version>
```

`--from-restic [snapshot]` restores `config/` (the key and the database password), `files/` and the newest dump, then checks the key with `verify-key`. The owner logs in with the same password and TOTP. `og-restore <file.dump>` restores one dump into an existing volume. `og-restore` refuses (75) while a container uses the volume.

## Moving the preview instance into the image

The preview runs under Compose with `postgres:16-alpine`, a storage directory in an app volume, and `APP_ENCRYPTION_KEY` in its `.env`. Gather a dump, its files and its key into one directory, then `og-restore --import` it into a fresh volume:

```sh
# On the preview's host, in its compose directory (stop the app so nothing writes during the copy):
docker compose stop app
mkdir -m 700 og-move && cd og-move
docker compose exec -T postgres pg_dump -Fc -Z0 -U <db user> <db name> > openglazier.dump
docker run --rm -v <project>_appdata:/d:ro -v "$PWD:/out" debian:trixie-slim cp -a /d/storage /out/files
(umask 077; grep '^APP_ENCRYPTION_KEY=' ../.env | cut -d= -f2 > app-encryption-key)
cd .. && tar -cf og-move.tar og-move && sha256sum og-move.tar
# Copy og-move.tar to the droplet over SSH (never through a chat or a repo), check the sha256, then on the droplet:
mkdir -m 700 /root/og-move && tar -C /root -xf og-move.tar
docker volume create openglazier
docker run --rm -v openglazier:/data -v /root/og-move:/import:ro --entrypoint og-restore ghcr.io/joeglenn/openglazier:<version> --import /import
openglazier-host start <version>   # og-migrate dumps, then applies the migrations the preview lacked
shred -u /root/og-move/app-encryption-key /root/og-move.tar && rm -rf /root/og-move   # and the copies on the preview's host
```

Objects owned by the preview's database role are restored as `openglazier`. Then check that the owner logs in with his password and TOTP, that the price books, the hardware profile and the uploaded files are there, and that `docker exec openglazier openglazier verify-key` passes. With a wrong key, `og-restore` exits 1 with the `verify-key` message.

## Postgres major upgrade

A newer image might move from Postgres 16 to 17 (or an old image might meet a newer volume). The image then refuses to start: "The data directory is PostgreSQL 17; this image runs 16". Nothing is touched. The upgrade is manual (ADR-012):

1. `docker exec -u og openglazier og-backup`.
2. `docker stop openglazier`.
3. Copy the newest dump, `files/` and the key out of the old volume into an import directory:

   ```sh
   mkdir -m 700 /root/og-pg && docker run --rm -v openglazier:/data:ro -v /root/og-pg:/out debian:trixie-slim sh -c \
     'cp "$(ls -1t /data/backups/*.dump | head -1)" /out/openglazier.dump && cp -a /data/files /out/files && cp /data/config/app-encryption-key /out/'
   ```

4. `docker volume create openglazier-pg17`.
5. `docker run --rm -v openglazier-pg17:/data -v /root/og-pg:/import:ro --entrypoint og-restore <new image> --import /import`. The new image's newer `pg_restore` reads 16's dump format.
6. `OG_VOLUME=openglazier-pg17 openglazier-host upgrade <new version>`. From then on, always set `OG_VOLUME` (or rename the volume).
7. Keep the old volume for 30 days, then `docker volume rm openglazier`. Shred `/root/og-pg`.

## Memory

On the 8 GB droplet the container runs with `--memory 6g`, and the host has 2 GB of swap (`vm.swappiness=10`):

- Postgres has `shared_buffers=1GB` (`PG_SHARED_BUFFERS`);
- Node has `--max-old-space-size=1536` and 2 worker threads;
- Chromium renders 2 PDF pages at a time.

The app's `oom_score_adj` is 500, so if the container runs out of memory, the kernel kills Node or Chromium (s6 restarts them) before Postgres. The image tests check that 30 PDF renders and 30 design solves at once stay under 2.5 GiB under `--memory 3g`.

## Troubleshooting

- `docker logs openglazier`: boot, migrations, refusals and the app's log.
- `docker exec openglazier s6-rc -a list`: the services that are up (`init-data`, `postgres`, `migrate`, `app`, `caddy`).
- `docker exec openglazier openglazier verify-key`: checks that the key opens the stored TOTP secret.

| Message                                                                                      | Meaning and fix                                                                                                                                |
| -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `Another OpenGlazier container is using this volume. Stop it first: docker stop openglazier` | two containers on one volume; stop the other one (`docker ps`)                                                                                 |
| `APP_ENCRYPTION_KEY differs from /data/config/app-encryption-key…`                           | the env file has a different key than the volume; remove `APP_ENCRYPTION_KEY` from the env file, or set the stored one                         |
| `The data directory is PostgreSQL <n>; this image runs 16…`                                  | a Postgres major mismatch; see Postgres major upgrade                                                                                          |
| `/data/pgdata is not empty but has no PG_VERSION; refusing to touch it.`                     | a damaged or foreign data directory; restore a dump into a fresh volume                                                                        |
| `og-migrate: this database has <m>, a contract migration from a newer OpenGlazier…`          | an older image on a newer schema; run the `og-restore` command it prints (`openglazier-host rollback` does it), or start the newer image again |
| `og-migrate: pre-migration dump failed; nothing migrated`                                    | usually a full disk (`df -h`); free space, then start again. The schema is untouched, so the previous tag still runs                           |
| `og-migrate: <m> failed; nothing of it was applied…`                                         | a migration error; the schema is untouched. Run the previous tag (`openglazier-host rollback`) and report the error                            |
| `og-migrate: migration <m> failed earlier; restore a dump from before it`                    | a half-failed migration recorded by Prisma (a preview database); restore the named dump                                                        |
| `WARNING /data is not a volume; data is lost when this container is removed`                 | the container was started without `-v openglazier:/data`                                                                                       |
| `RESTIC_REPOSITORY is not set: offsite backups are OFF`                                      | set the `RESTIC_*` and `AWS_*` variables (Backups)                                                                                             |

## Loading a real supplier price sheet privately

A supplier's price sheet, its prices, the supplier's name and its import profile are private commercial data. They never go into this repository, its fixtures or its issues. Keep them on the server, in a folder only the owner can read (`chmod 700`).

The owner loads a sheet into a running instance from the shell. The command uses the same import service as the web wizard (`docs/contracts/catalog.md`, Imports):

```sh
# Copy the sheet and its profile into the /data volume first, then:
docker exec openglazier openglazier import-price-sheet \
  --supplier '<supplier name>' --profile /data/private/<supplier>.profile.json \
  --effective-from <date printed on the sheet, YYYY-MM-DD> /data/private/<sheet>.pdf
```

1. Run it **without** `--commit` first. It saves the profile, parses the sheet and prints a preview against the supplier's active price book:
   - lines added, changed, removed and unchanged;
   - how many changes look suspicious (over 50%, to or from zero, or a new unit);
   - row errors by code. `NOT_AVAILABLE` is a "Quote" cell: no line, never $0.
2. If the counts match the sheet, run the same command with `--commit`. The new price book becomes active, dated `--effective-from`. Use the date printed on the sheet, so quotes warn `PRICE_BOOK_STALE` on an old list.
3. Running it again with the same file and profile changes nothing and makes no new version.

Afterwards, delete the copies in `/data/private` that you no longer need. The app keeps its own copy of the sheet in its file store, addressed by its hash.

## Importing customers from a CSV file

`openglazier import-customers` reads a CSV with this header (any column order; an unknown column is an error; every row needs `name` and `type`):

| Column            | Value                                                                                                   |
| ----------------- | ------------------------------------------------------------------------------------------------------- |
| `name`            | the customer's name                                                                                     |
| `type`            | `residential`, `commercial` or `builder`                                                                |
| `email`           | optional                                                                                                |
| `phone`           | optional; `+1…`, or a 10-digit North American number such as `(403) 555-0100`, stored as `+14035550100` |
| `billing_address` | optional                                                                                                |
| `province`        | two letters, default `AB`                                                                               |
| `terms_days`      | payment terms in days, default `0`                                                                      |
| `notes`           | optional                                                                                                |
| `site_address`    | optional; becomes the customer's first site                                                             |

```sh
docker exec -i openglazier openglazier import-customers < customers.csv            # dry run: a report, nothing written
docker exec -i openglazier openglazier import-customers --commit < customers.csv   # import
```

1. The dry run prints the counts and every error by row (`row 6: email: Invalid email address`). Fix the file until it shows `0 errors`: `--commit` refuses a file with any error and imports nothing.
2. A row whose email or phone matches an existing customer (or an earlier row) is skipped with its reason; a row with neither is matched by name. Existing customers are never changed, so running the same file again imports nothing new.

`TODO(real-data)`: map the columns of the owner's real export when it arrives.
