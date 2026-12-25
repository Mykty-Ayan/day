# Deploying Day PMS on Hetzner with Dokploy

Everything the stack needs is in `docker-compose.prod.yml`. Dokploy supplies
Traefik, TLS certificates and the deploy trigger; this file describes the parts
that are ours.

## 1. Prepare the repository access

Dokploy pulls from git. Either connect the GitHub account in
**Settings → Git** or add a deploy key for `Mykty-Ayan/day`.

## 2. Create the application

**Projects → Create project** (`day-pms`) → **Create service → Compose**.

| Field | Value |
|---|---|
| Repository | `Mykty-Ayan/day` |
| Branch | `main` |
| Compose path | `docker-compose.prod.yml` |

## 3. Set the variables

Copy `.env.production.example` into the **Environment** tab and fill in every
blank. Generate each secret on the server:

```sh
openssl rand -base64 36
```

`POSTGRES_PASSWORD`, `JWT_SECRET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`,
`TELEGRAM_WEBHOOK_SECRET` and `WHAPI_WEBHOOK_SECRET` have no defaults on
purpose — the stack refuses to start without them rather than booting with a
value someone could guess.

The `VITE_*` values are compiled into the frontend bundle, so they are not set in
Dokploy: they stand in `.github/workflows/images.yml`, and a change of one is a new
version, not a restart.

`VITE_AI_IMPORT=on` shows AI import in the menu. Leave it out until the
ai-service runs next to the backend: without it every import fails as
"AI import is unavailable".

## 4. Attach the domains

In the **Domains** tab, one entry per host. The `frontend` service has two:
guests' pages and the cabinet are the same build, and nginx sends each page to
its own host.

| Service | Host | Container port | Who uses it |
|---|---|---|---|
| `frontend` | `day.<your-domain>` | 80 | guests: catalogue, a company's site, `/g/<code>` |
| `frontend` | `app.<your-domain>` | 80 | the cabinet and the Mini App (`/tma`) |
| `backend` | `api.<your-domain>` | 8000 | both |
| `minio` | `files.<your-domain>` | 9000 | photos |

Enable HTTPS on all four; Dokploy requests the certificates. The `minio` entry
must match `S3_PUBLIC_ENDPOINT`.

The `minio` host must begin with `files.`: by that name the stack closes it for
everything but reading. After a deploy, check that a write is refused before it
reaches the storage (418, not 403):

```sh
curl -s -o /dev/null -w '%{http_code}\n' -X PUT https://files.<your-domain>/check
```

The two hosts are named in four variables. `PUBLIC_APP_URL` is the guests'
origin and `PUBLIC_CABINET_URL` the cabinet's (the backend builds links on
them). `VITE_GUEST_URL` and `VITE_CABINET_URL` are the same two, baked into the
frontend in `.github/workflows/images.yml`: set both or neither. Add both
origins to `CORS_ORIGINS`.

Only listing photos (`properties/…`) open by link without signing in; the API
sets that bucket policy on every start. Booking files are guests' documents
(passports, contracts) and are served to signed-in users only. An old
`S3_PUBLIC_READ` variable in the environment is no longer read and can go.

Point the DNS A records at the Hetzner box before deploying, or certificate
issuance fails and you will be debugging the wrong layer.

## 5. Deploy

The server builds nothing: with 8 GB and no swap a build there takes the sites
down. GitHub builds the images when the tag `v<version>` is pushed (workflow
**Images**) and puts them in the release of that tag. Load
them on the server first:

```sh
ssh root@<server> 'bash -s -- <version>' < scripts/load-images.sh
```

The version stands in `docker-compose.prod.yml` twice and in
`day-backend/app/main.py`; the workflow refuses a tag that differs.

Then press **Deploy**. A version not loaded stops the deploy with «No such
image», and what runs goes on running. On first boot the backend container runs
`alembic upgrade head` through its entrypoint, so the schema is created before
the API serves a single request. If a migration fails the container exits — the
API never runs against a schema it does not match.

Check `https://api.<your-domain>/api/v1/health` before anything else.

## 6. Create the first account

Registration creates a company and its owner in one step:

```sh
curl -X POST https://api.<your-domain>/api/v1/auth/register \
  -H 'Content-Type: application/json' \
  -d '{"email":"owner@example.com","password":"<strong-password>","company_name":"Their company"}'
```

Everyone else — managers, cleaners — is created by that owner from
**Settings → Team & API keys**. There is deliberately no second public
registration path.

## 7. Issue the bots' keys

Same page, **Service API keys**. Give each bot only what it needs:

| Bot | Scopes |
|---|---|
| Telegram (host) | `properties:read`, `bookings:read`, `bookings:write`, `analytics:read`, `messaging:send` |
| WhatsApp (guest) | `properties:read`, `bookings:read`, `bookings:write`, `messaging:send` |

The key is shown once. It authenticates as `X-API-Key` and carries no role, so
it can never reach team or key administration regardless of scopes.

## 8. Connect the bots

### Telegram (the host's bot)

1. Talk to [@BotFather](https://t.me/BotFather) → `/newbot` → copy the token
   into `TELEGRAM_BOT_TOKEN`.
2. Put any random string in `TELEGRAM_WEBHOOK_SECRET`.
3. Redeploy. The backend registers its own webhook at
   `PUBLIC_BASE_URL/api/v1/webhooks/telegram` on every boot, so there is nothing
   to call by hand. Look for `Telegram webhook registered` in the logs.
4. In the app: **Settings → Team & API keys → Bots → Connect Telegram**. Send
   the `/start XXXXXXXX` line it gives you to your bot. The code is single-use
   and expires in 30 minutes.

The bot keeps to notices (new and cancelled bookings, including ones the
WhatsApp bot creates), `/start`, `/stop` and the assistant: write or say a
question and it answers. Any other command gets a short help. Lists, cards and
every change are in the Mini App.

### Telegram Mini App (the visual view)

The Mini App is the operator's phone app. The frontend serves it at `/tma` on
the cabinet's host, so it needs no separate deploy.

The backend sets the bot's menu button on every boot, to `PUBLIC_CABINET_URL`
(or `PUBLIC_APP_URL` when that is empty) plus `/tma`, labelled
`TELEGRAM_MENU_BUTTON_TEXT` (default «Панель»). Nothing to set in BotFather.
Look for `Telegram menu button points at` in the logs.

It signs in with no password: Telegram signs the `initData` blob it hands the
page, the server verifies that HMAC against the bot token, and the chat's
existing link decides which company the user sees. A Telegram account nobody
linked gets nothing, and the check refuses blobs older than 24 hours so a
captured one cannot be replayed forever.

The bottom bar has three screens: **Главная** (arrivals, staying now,
departures), **Брони** and **Объекты**. From Главная open **Новая бронь**,
**Деньги**, **Спросить** (the assistant) and **Заказы** (guests' minibar
orders). A cleaner's chat gets their own list, «Мои уборки».

### Telegram (the guests' bot)

A second bot, for guests: it links a guest's phone number to their cabinet and
sends news and messages about their booking. It has nothing to do with the
hosts' bot above.

1. `/newbot` in [@BotFather](https://t.me/BotFather) → token into `GUEST_BOT_TOKEN`.
2. Any random string into `GUEST_BOT_WEBHOOK_SECRET`; the bot's name without `@`
   into `GUEST_BOT_USERNAME`.
3. Redeploy. On every boot the backend registers the webhook
   `PUBLIC_BASE_URL/api/v1/webhooks/telegram-guest`, the menu button («Открыть Day»,
   at `PUBLIC_APP_URL/me`) and the commands. Look for `Guest bot webhook registered`.

Empty `GUEST_BOT_TOKEN` means the bot is off everywhere: no webhook, no menu
button, and the endpoint answers 503. It never falls back to the hosts' token.
Pending updates are kept across a deploy, so a number sent during it is not lost.

Before the token is set, turn on «Принимать приглашённых» (Компания → Сайт) at the hosts that
agreed to pay for it: guests read about inviting friends from the first day, and a friend's code
works only there.

### Day's own staff

Staff decide which hosts are in the catalogue, write announcements to the guests who agreed
to news and make Day's promo codes, at `app.<your-domain>/admin`. No endpoint makes a member of staff:

1. Register a company of Day's own in the cabinet, link Telegram and turn on two-factor sign-in.
2. In the backend's container: `python scripts/make_day_staff.py <email>` (`--remove` takes it away).
3. To try an announcement on oneself, press «Старт» in the guests' bot from the same Telegram.

### WhatsApp (the guest bot, via whapi.cloud)

1. Create a channel at whapi.cloud and connect the operator's WhatsApp number.
2. Copy the channel token into `WHAPI_TOKEN`, set any random string as
   `WHAPI_WEBHOOK_SECRET`, redeploy.
3. In the whapi dashboard set the webhook to:
   `https://api.<your-domain>/api/v1/webhooks/whatsapp/<WHAPI_WEBHOOK_SECRET>`
   with mode **messages.post**.
4. In the app: **Settings → Team & API keys → Bots → WhatsApp**, paste the whapi
   **channel id** and connect. Without this the server cannot tell which company
   an incoming guest message belongs to and will ignore it.

whapi does not sign its webhooks, so that URL *is* the credential — treat it
like a password, and rotate `WHAPI_WEBHOOK_SECRET` if it leaks.

The guest flow: dates → available properties with prices → the guest picks a
number → their name → a **pending** booking plus a Telegram ping to the host.
Nothing is auto-confirmed. Asking for a "менеджер"/"оператор"/"человек" stops
the bot in that conversation and notifies the host, and it stays stopped until
someone changes the conversation state.

## Backups

The `db-backup` service runs `pg_dump -Fc` every `BACKUP_INTERVAL_SECONDS`
(default: daily) into the `postgres_backups` volume, as `/backups/day-<stamp>.dump`,
and deletes `day-*.dump` older than `BACKUP_RETENTION_DAYS`. A dump made by hand
before a release is named `/backups/release-<version>-<date>.dump`; the
clean-up does not match that name, so it stays until someone removes it.

**A backup that only exists on the same machine is not a backup.** Pull them
off the host on a schedule, from your own machine:

```sh
ssh <user>@<host> "docker run --rm -v <project>_postgres_backups:/b alpine \
  sh -c 'ls -t /b/*.dump | head -1 | xargs cat'" > day-latest.dump
```

`<project>` is the compose project's name; `docker volume ls` shows it.

Not in the dump: photos and guests' documents. They live in MinIO (the
`minio_data` volume), and nothing in this stack copies that volume.

## Rolling a release back

Use it when a release is broken and cannot wait for a fix. Delete nothing
while you do it.

Containers below are found with `docker ps --format '{{.Names}}'`; the names
carry the compose project's prefix. Run the commands on the server.

**Status: the Dokploy steps are not rehearsed.** The trap in B is: on 16 Dec 2026
the code of 0.11.0 refused to start on the database of 0.12.0, with
`Can't locate revision`.

### A. Roll the code back (the database stays)

Works when the release had no migration. The release's `CHANGELOG.md` entry has
a **Database:** line; or `git diff --name-only <old-tag> <new-tag> -- day-backend/alembic/versions`
lists them.

1. Make a branch at the old release's tag and push it. It is only a pointer;
   never merge it.
   ```sh
   git push origin v<old-version>:refs/heads/rollback/<old-version>
   ```
2. From 0.20.0 on, load the old version's images: `scripts/load-images.sh` (section 5). Up to
   0.19.1 the server builds the old version itself, with all that costs (section 5).
   Then open Dokploy → the compose service → **General → Provider**.
3. In Dokploy set **Branch** to `rollback/<old-version>` and press **Deploy**.
   Dokploy builds a compose project from a branch, and its own rollback button
   is documented for applications and registry images, not for this setup.
   While the branch is set, a push to `main` does not deploy (Dokploy answers
   «Branch Not Match»): that is wanted.
4. Check `https://api.<your-domain>/api/v1/health` and open the cabinet.
5. After the fix is released, set **Branch** back to `main`.

**Before rolling back below 0.14.0**, run in the database
`UPDATE bookings SET source='site' WHERE source='catalog'`: the code of 0.13.1 does
not know the source `catalog` and fails to read a booking that has it.
Also run `DELETE FROM outbound_notifications WHERE status='pending' AND event IN
('catalog_requested', 'catalog_decided')`: the same for a notice of the catalogue that has
not gone out yet. The guests' bot falls silent by itself; its webhook answers 404 until the
new version is back, and Telegram keeps the guests' updates for a day.
After rolling back to 0.13.1, do not change the dates of bookings with a discount by
invitation or for invited friends (`promo_terms` with `"kind": "friend"` or `"reward"`):
0.13.1 does not know the 10 000 ₸ cap and would reprice them without it.

### B. The release had migrations

The entrypoint runs `alembic upgrade head` on every start. An older image does
not know a newer revision, so it stops with an error and does not start. The
database must go back first.

1. Find the old release's last revision. In a checkout of the old tag:
   `cd day-backend && alembic heads`. Write it down.
2. From the running new container, go down to it:
   ```sh
   docker exec <backend-container> alembic downgrade <old-head>
   docker exec <backend-container> alembic current
   ```
3. Do steps 1–5 of A.

A downgrade drops what the release added: a dropped column or table takes its
data with it (072 drops `properties.sales_start_date`). Three downgrades do
nothing: 025, 030 and 071. After 071 the phone numbers stay in the new E.164
form; the way they were typed comes back only from the dump. 083 deletes Day's
promo codes and who takes part in them: bookings keep the code's terms, but
their link to the code goes, so after a new upgrade a Day code's uses, its one
booking a number and its hosts' counts start from nothing. If the release
holds a migration like that, or `alembic downgrade` fails, restore the dump made
before the release (next section) and deploy the old code after it.

## Restoring the data from a dump

Everything written after the dump is lost: bookings, payments, guests, orders.
Say so to the owner before you start. Files in MinIO are not touched by this;
a file uploaded after the dump stays in MinIO with no row that points at it.

**Status: steps 3–7 rehearsed on 16 Dec 2026**, on another machine with the
nightly dump: 172 bookings and 210 payments came back, the restore took under a
second, and the API answered on the restored database. Finding and stopping the
containers on the server is not rehearsed.

1. Pick the dump:
   `docker exec <db-backup-container> ls -lt /backups` → the `release-…` one
   from before the release, or the newest `day-…`.
2. Stop the backend, so nothing writes:
   `docker stop <backend-container>`. Do not deploy until the last step: a
   deploy starts it again.
3. Keep the broken database under another name. `psql` and `pg_restore` run in
   the `db-backup` container, which has the password in its environment:
   ```sh
   docker exec -i <db-backup-container> sh -c 'psql -h postgres -U "$POSTGRES_USER" -d postgres' <<'SQL'
   SELECT pg_terminate_backend(pid) FROM pg_stat_activity
     WHERE datname = 'day' AND pid <> pg_backend_pid();
   ALTER DATABASE day RENAME TO day_broken;
   CREATE DATABASE day;
   SQL
   ```
   If `POSTGRES_DB` is not `day`, use its value. A second break needs a new
   name for the old copy: `day_broken` must not exist yet.
4. Restore into the fresh one:
   ```sh
   docker exec <db-backup-container> sh -c 'pg_restore -h postgres -U "$POSTGRES_USER" -d day --no-owner /backups/<dump-file>'
   ```
5. Count the bookings in both and compare. The restored count must be lower
   than or equal to the broken one; the difference is what is lost.
   ```sh
   docker exec <db-backup-container> sh -c 'psql -h postgres -U "$POSTGRES_USER" -d day -tAc "SELECT count(*) FROM bookings"'
   docker exec <db-backup-container> sh -c 'psql -h postgres -U "$POSTGRES_USER" -d day_broken -tAc "SELECT count(*) FROM bookings"'
   ```
6. Start the backend: `docker start <backend-container>`. The entrypoint runs
   `alembic upgrade head`, so a dump older than the running code is brought up
   to date. If the code was rolled back too, deploy the old code first (A above).
7. Check `https://api.<your-domain>/api/v1/health`, open the cabinet, look at
   today's bookings.
8. Drop `day_broken` only when the owner agrees, days later.

## Updating

Merge into `main`, push the tag, load the images, press **Deploy** (section 5). Keep
**Auto Deploy** off: a push to `main` comes before its images.
Before a release with a **Database:** line in the changelog, make the dump:
`docker exec <db-backup-container> sh -c 'pg_dump -h postgres -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc -f /backups/release-<version>-<date>.dump'`,
and write down `alembic current` from the backend container.
Migrations run on every boot and are idempotent, so a redeploy with no new
migration is a no-op.

## Operational notes

- **Logs**: Dokploy's log viewer, or `docker compose logs -f backend`. The
  backend emits one JSON line per request with method, path, status and
  duration.
- **Rate limiting** is Redis-backed (100 GET / 30 mutating requests per minute).
  If Redis is unreachable the limiter fails open — requests are served
  unthrottled rather than dropped. Watch for `Redis unavailable for rate
  limiting` in the logs.
- **Deactivating an account** takes effect immediately: account state is checked
  on every request, so an already-issued token stops working.
- **Errors reach Telegram.** Set `ALERTS_TELEGRAM_CHAT_ID` (the bot must be in
  that chat) and an unhandled error is sent there: where it was raised, never
  its text, which can hold guests' data. The same error is sent once in 30
  minutes, and at most 10 alerts in 10 minutes. Empty: off, and the container
  logs are the only place a 500 is visible. There is no error tracker.
- **The site is checked from outside** every 10 minutes by
  `.github/workflows/uptime.yml` (GitHub may run it late).
- **AI import is not in this stack.** `ai-service/` needs an LLM provider key
  and is left out deliberately; the AI import screens will fail against this
  deployment until it is added and `AI_SERVICE_URL` points at it.
