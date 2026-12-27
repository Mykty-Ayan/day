# Day PMS — Property Management System

Multi-tenant SaaS for short-term rental management: bookings, properties, cleaning, analytics,
dynamic pricing, an AI assistant (Telegram bot + Mini App), lead exchange with colleague groups,
and channel management via Channex. Five live apartments run on it in production.

## Architecture

- **Backend:** FastAPI + SQLAlchemy async + PostgreSQL, Clean Architecture with DDD
- **Frontend:** React 19 + TypeScript + TanStack Router/Query + Tailwind CSS 4
- **AI service:** separate FastAPI app in `ai-service/` (`:8001`, `AI_SERVICE_URL`) that parses OTA listings for import. Same ruff/pytest setup as the backend.
- **Infra:** Docker Compose (PostgreSQL 16, Redis, MinIO); production via Dokploy on Hetzner, see `DEPLOY.md`
- **Other dirs:** `docs/` (specs, PRD, Channex design), `openrouter-agent/` (standalone TypeScript agent experiment, not wired into the product), `scripts/`, `docker/`

## Backend (`day-backend/`)

```
app/
├── domain/           # Entities, value objects, repository interfaces (per bounded context)
├── application/      # Use-case services (orchestrate domain logic)
├── infrastructure/   # SQLAlchemy models, repository implementations, database setup
└── presentation/     # FastAPI routes (api/v1/) and Pydantic schemas
```

Bounded contexts (`app/domain/`): `auth`, `property`, `booking`, `cleaning`, `analytics`, `pricing`,
`assistant` (AI agent + tools), `messaging` (Telegram / WhatsApp via Whapi), `leads` (colleague lead
exchange + guest blacklist), `channex`, `settings`, `ai_migration` (listing import via `ai-service`),
`expenses` (company expenses, voided never deleted), `agents` (who brought a guest), `inventory`
(minibar stock, paid services and guests' orders of both), `promo` (a host's promo codes, Day's own codes and the hosts that take part, guests' personal codes and rewards), `guest_app` (guests' accounts, their bot,
its messages and Day's announcements: no `company_id`, see below), `site` (a company's public site `/<address>`, `/c/<address>` before 0.12.0).

- Linter: `ruff` (line-length 120, Python 3.12, rules: E, F, I)
- Migrations: Alembic (`alembic/`)
- Config: `app/config.py` (Pydantic settings from env vars)
- Entry point: `app/main.py` → `create_app()`

### Testing

```bash
pytest                    # Unit tests only (integration excluded by default)
pytest -m integration     # Integration tests only (require running DB)
pytest -m ""              # All tests
```

- Unit tests use in-memory fakes (no DB required)
- Integration tests (`@pytest.mark.integration`) need PostgreSQL
- Config: `pyproject.toml` — `addopts = "-m 'not integration'"`

## Frontend (`day-frontend/`)

```
src/
├── routes/        # TanStack Router file-based routes (auto-generates routeTree.gen.ts)
├── pages/         # Page components
├── components/    # UI components organized by domain
├── api/           # Axios API client (client.ts + per-domain modules)
├── hooks/         # TanStack Query hooks (useProperties, useBookings, etc.)
├── types/         # TypeScript interfaces
├── stores/        # Global state
└── locales/       # i18n strings (i18n.ts)
```

`routes/tma.tsx` is the Telegram Mini App entry.

```bash
npm run dev        # Vite dev server
npm run build      # TypeScript check + Vite build
npm run lint       # ESLint
npm run typecheck  # tsc over src and tests (CI runs it)
npx playwright test -c playwright.unit.config.ts   # pure-function unit tests, no server
npm run test:e2e   # Playwright (all)
npm run test:api   # Playwright API tests
npm run test:ui    # Playwright E2E UI tests
```

## Running

```bash
make up            # Start all services via Docker Compose
make migrate       # Run Alembic migrations
make down          # Stop services
```

Ports: Backend `:8000` (API at `/api/v1`), Frontend `:3000`, PostgreSQL `:5433`, Redis `:6379`, MinIO `:9010`
(console `:9011`). Inside Docker PostgreSQL and MinIO keep `5432` and `9000`.

## Status

Core PMS (auth, properties, bookings, cleaning, analytics) is complete and in production.
Production runs 0.22.0 since 26 December 2026 (`CHANGELOG.md`). On top of the core:
- the API the CRM `aidyn_crm` uses: booking feed, bookings and payments with `Idempotency-Key`,
  holds with an expiry, guest by phone, flat facts and company rules, availability with the stay
  rules a stay breaks, personal links (`/o/`, by the night or the hour), a readiness report;
- the Telegram Mini App as the operator's phone app (Today, Bookings, Sell, Flats, Money, Orders)
  and the cleaner's «My cleanings»; the bot keeps to notices, `/start`, `/stop` and the assistant;
- guest pages on `day.daiynsolutions.com`: a catalog of every host's flats (`/`, `/almaty`), a page
  for hosts `/host`, a company's site `/<address>`, a flat `/<address>/<code>` with booking from it,
  a guest's own booking page `/g/<code>`: the path to the door closer to check-in, the way in once
  paid, the minibar. An old
  `/s/<code>` link leads to the new address; `/c/<address>` is gone;
- every guest page is on one scale of spaces, corners and text (`src/pages/public/look.ts`, held by `guest-scale.spec.ts`);
  Day's colours are the `--color-accent*` of `index.css`, `--color-sun` only for a confirmed booking on a guest's page; a host's
  own colour goes over them;
- search engines and AI assistants read the guest pages as text from the server (`link_preview.py`,
  `nginx.conf`), Day's own ones in Russian, `/kk/…` and `/en/…`: a city's, a residential complex's
  (`/almaty/zhk-auezov-city`), an article's (`/guide/<slug>`); their words are `app/content/*.json`, and
  `page_words.json` is a cut of the app's locales held equal by a test; a robot that does not name itself gets the text with the app in it (`$reader_page` in `nginx.conf`); errors go to a Telegram chat (`ALERTS_TELEGRAM_CHAT_ID`), `uptime.yml` opens the site;
- the sticker in a flat (an NFC tag, a QR code): `/<address>/<code>?nfc=<secret>` or `?qr=` opens the guest's booking
  by the last 4 digits of their phone. The link and its change are on the property's page (`sticker_secret`);
- the cabinet and the Mini App on `app.daiynsolutions.com`;
- expenses and agents for the owner, the minibar's stock and the services on the web (`/inventory`);
- promo codes (`/promo-codes`): Day alone counts the discount, one per booking, on the nights only,
  on a night priced by hand only if the code says so (`calendar_nights`); a booking keeps the code's terms as it was made;
- paid services (a projector, decorating the flat): a product of `kind` service, ordered while
  booking or on `/g/<code>`, one order apart from the minibar's goods; the host's staff adds one
  on the booking's page in the cabinet (`POST /guest-orders`), confirmed at once;
- the guests' Telegram app at `/me` (Найти, Брони, Друзьям, Профиль) and a bot of their own
  (`GUEST_BOT_*`, empty = off): the account is the phone number proved in Telegram, stays are found
  by the exact E.164 number over every host, and `guest_message_worker` writes about a booking by its
  state, never from the place a button was pressed;
- a guest's personal code (10 % for a friend's first booking in Day) and rewards for friends who
  stayed: counted from the bookings every time, stored nowhere, paid by the host that turned on
  `accepts_referrals`;
- Day's admin (`/admin`, `/day/*`) for `users.is_day_staff`, set by a script only, with two-factor
  on: who is in the catalogue (`catalog_review`), announcements to the guests who agreed, and
  Day's promo codes;
- Day's own promo codes: a row of `promo_codes` with no `company_id`, its terms fixed once made.
  A host takes part only after its owner turns the code on (`promo_code_hosts`; never a manager or
  an API key) and then pays the discount; the uses and «one booking a number» are counted over
  every host; an announcement's catalogue button and the catalogue (`/?promo=`) can carry the code;
- the guests' bot tells an inviter that a friend came and what the discount for friends is now
  (`reward_earned`): from the friend's booking's state, never the friend's name, flat, dates or sums;
- a booking's own price: typed in the web edit panel and the create form (with a «was → now»
  question), or sent by the CRM as `total_price` in `POST /bookings`; `calculated_price` keeps
  Day's price, and «changed by hand» is read from the difference;
- reports by USALI: the day turns at 04:00, rooms apart from other income, the owner's own spending
  out of the profit.

Channex integration works on staging and waits on certification before production. Curated
project knowledge lives in `.omc/wiki/` (see below).

## Key Patterns

- Multi-tenancy: all queries scoped by `company_id`, taken from the session token or the API key (`get_company_id`), never from a header
- The exceptions read across companies on purpose, and each says why at the method: the catalogue, a guest's own stays and messages (exact phone), a friend's first booking and rewards, a Day code's uses and the hosts that take part (counts and names only), Day's staff. A guest token (`type="guest"`, `guest_deps.py`) opens nothing of a host's
- Repository pattern with abstract interfaces in domain, SQL implementations in infrastructure
- Dependency injection: services receive repository instances
- Audit logging on domain changes
- Commission rates: Booking.com 15%, Airbnb 3%

## Git Workflow (GitFlow)

Full rules live in `CONTRIBUTING.md`. The short version an agent needs:

- `main` — production only. Every commit is a tagged release. Never commit or push here.
- `develop` — integration branch. Next release accumulates here. Never push directly.
- `feature/*`, `fix/*`, `refactor/*`, `test/*`, `docs/*`, `ci/*` — branch off `develop`, PR back into `develop`.
- `release/<version>` — branch off `develop`, PR into `main`, then a second PR back into `develop`. Tag `v<version>` on `main` after merge.
- `hotfix/<version>` — branch off `main`, PR into `main`, then a second PR back into `develop`. The back-merge is mandatory.

Before editing anything, confirm the current branch. If it is `main` or `develop`, create a
working branch first — do not start editing in place.

```bash
git status --short --branch
git checkout develop && git pull && git checkout -b feature/<slug>
```

Commits: Conventional Commits — `<type>(<scope>): <what changed>`.
Scopes in use: `booking`, `property`, `cleaning`, `analytics`, `pricing`, `leads`, `assistant`, `bot`,
`miniapp`, `messaging`, `channex`, `ai-service`, `ui`, `api`, `db`, `deploy`, `ci`.

Commit and push only when the user asks. A release the user told you to start covers its commits,
PRs and merges into `develop` after green CI. `main`, tags and production need a separate word.
Open PRs against `develop`, not `main` (except `release/*` and `hotfix/*`).

## Working with AI agents on this repo

Rules that came out of things going wrong here, not generic advice.

**Small, reviewable diffs.** One PR = one intent. A 1000-line AI-written PR gets rubber-stamped,
and rubber-stamped code is how bugs reach the five live apartments in production. If a task grows
past ~400 lines of diff, split it into PRs that each stand on their own.

**Never claim done without evidence, and collect it once.** "Done" means a command was run and its
output seen: `ruff check .` and the tests of what you changed and of what calls it. Do not rerun what
passed unless that code changed afterwards. CI runs the full set on the PR; merge only when it is green.
Money, `company_id`, access rights and migrations: run the full `pytest` and `pytest -m integration`
before the PR. Passing unit tests is not passing integration tests.

**On the owner's Mac (8 GB) run only `ruff`.** Tests, builds, servers and browsers go to the test server
(`.omc/scripts/testbox/box`, up to 31 January 2027, made-up data only), later to the Codespace
(`.omc/scripts/codespace/RUN-IN-CODESPACE.md`), or to CI. Repeat this in every subagent's task.

**Placeholders are blockers, not progress.** `TODO`, `pass  # implement later`, `test.skip`,
`.only`, an empty `except`, a hardcoded return that makes a test green — none of these ship.
Before reporting completion, grep the diff for them.

**Tests belong in the same commit as the change.** A bug fix without a test that fails before
the fix is not a fix — it is a coincidence.

**Multi-tenancy is not optional.** Every new query, repository method, and endpoint scopes by
`company_id`. A missing filter leaks one client's bookings into another client's screen. This is
the single most damaging class of bug in this codebase — check it on every data-access change.

**Money and destructive actions need a guard.** Anything that changes a price, a paid amount, a
deposit, or deletes a record goes through explicit confirmation — this is already the contract
for the assistant tools (see the assistant wiki page). New tools follow it.

**Migrations: one head, tested against real data.** Generate the Alembic revision in the same
branch as the model change. After merging, check `alembic heads` — two heads means someone
merged two branches with migrations and a merge revision is needed. Test against a copy of the
production dump, not an empty database.

**Don't invent API surface.** Before using an SDK, framework, or library API, check the actual
docs (context7) or the installed source. A plausible-looking method name that does not exist
costs more than the lookup did.

**Say what was not done.** Partial work reported as complete is worse than partial work reported
honestly. Name the skipped part and why.

## Code graph (`code-review-graph`)

Use it when the question is about links between pieces of code, where a text search misses some:
who calls this (`query_graph`, `callers_of`), which tests cover it (`tests_for`), what breaks
(`get_impact_radius`), what a branch touches (`detect_changes`). For strings, configs, migrations and
comments use grep. If the server is not connected, use grep and go on.

## Project wiki (`.omc/wiki/`)

Curated knowledge that is not derivable from the code lives in `.omc/wiki/` (gitignored, local).
Read the files directly; `index.md` lists the pages. Pages worth knowing:

- `assistant.md` — the assistant contract: reads on its own, changes only with confirmation
- `hetzner-dokploy.md` — production layout and the deploy order (dump first)
- `ota.md` — what OTAs expose automatically and what they do not
- `page-18dc03da.md` — which tests check what, and where they trip

When the user says "обнови wiki" / "update wiki": promote findings from this session into the
relevant page, and add a new page only for a fact that has no home yet.
