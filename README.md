# Luftwaffe Abwehr Site

This is the protected frontend app for the LUFT intelligence website.

## What it does

- Authenticates users with local username/password accounts
- Matches approved accounts against LUFT personnel data
- Issues a signed session cookie
- Grants or denies access based on the linked LUFT record
- Runs in explicit `local` or `remote` runtime mode
- Uses repo/data files only for local development
- Uses an external backend/API for hosted reads and writes

## Local development

```bash
cd apps/abwehr-site
npm install
cp .env.example .env.local
npm run dev
```

From the repo root you can also use:

```bash
cd /Users/zeb/Downloads/LUFT_BOT
npm run site:dev
```

Global launcher after installation:

```bash
abwehr-site-dev
```

If `apps/abwehr-site/.env.local` does not exist yet, the launcher will create one automatically with a local-only `SESSION_SECRET`.

Optional production-style launcher:

```bash
abwehr-site-start
```

To re-apply the current world-state overrides from the authoritative MapChart baseline plus the explicit LUFT/Norway and NZE/Mozambique overrides:

```bash
npm run site:world-state
```

## Required environment variables

- `SESSION_SECRET`

Optional:

- `ABWEHR_RUNTIME_MODE=local`
- `ABWEHR_ADMIN_IDS`
- `ABWEHR_DATA_ROOT`
- `ABWEHR_REPO_ROOT`
- `ABWEHR_MONITORING_ROOT`
- `ABWEHR_COOKIE_SECURE`
- `DISCORD_CLIENT_ID`
- `DISCORD_CLIENT_SECRET`
- `DISCORD_OAUTH_REDIRECT_URI`

## Account management

- Local login accounts are stored in `data/auth/users.json`
- Each account needs a username, an approval flag, a LUFT member lookup key, and a password hash
- New accounts remain blocked until `approved` is set to `true`

## Hosted deployment

Hosted deployment is frontend-only. Do not treat the deployed app filesystem as canonical writable state.

### Runtime modes

- `ABWEHR_RUNTIME_MODE=local`
  - repo/data-backed
  - intended for local development
  - current editable workflows continue to write local files
- `ABWEHR_RUNTIME_MODE=remote`
  - required for Vercel/hosted use
  - reads operational state from an external backend
  - sends mutations to backend write endpoints
  - never silently falls back to packaged repo files

### Required Vercel env vars

- `ABWEHR_RUNTIME_MODE=remote`
- `ABWEHR_BACKEND_BASE_URL`
- `ABWEHR_BACKEND_BEARER_TOKEN`
- `SESSION_SECRET`
- `DISCORD_CLIENT_ID`
- `DISCORD_CLIENT_SECRET`
- `DISCORD_OAUTH_REDIRECT_URI`

### Vercel setup

1. Import the monorepo into Vercel.
2. Set the project root directory to `apps/abwehr-site`.
3. Leave the default Next.js build behavior in place.
4. Add the required environment variables for Preview and Production.
5. Set the Discord OAuth redirect URI to your hosted callback, for example:
   - `https://your-domain.vercel.app/api/auth/callback/discord`
6. Deploy only after the backend service is reachable from `ABWEHR_BACKEND_BASE_URL`.

### Hosted backend contract

Remote mode expects:

- generic data endpoints:
  - `GET /api/abwehr/data?path=<logical-path>&format=json|jsonl`
  - `PUT /api/abwehr/data?path=<logical-path>`
  - `POST /api/abwehr/data/append?path=<logical-path>`
- snapshot endpoints:
  - `GET /api/abwehr/intel-snapshot`
  - `GET /api/abwehr/dashboard-snapshot`
- mutation endpoints:
  - `POST /api/abwehr/mutations/base-state`
  - `POST /api/abwehr/mutations/account-state`
  - `POST /api/abwehr/mutations/note`
  - `POST /api/abwehr/mutations/operations-event`
  - plus the matching mutation endpoints used by the existing JSON PATCH routes

All server-side backend requests use:

- `Authorization: Bearer ${ABWEHR_BACKEND_BEARER_TOKEN}`

### What works in hosted mode

- login/logout
- Discord OAuth
- protected pages and APIs
- dashboard/map/intel rendering from backend snapshots
- mutation routes forwarding writes to backend endpoints

### Degraded hosted mode

If the backend is unavailable:

- pages render a clear degraded-runtime banner
- read surfaces return empty/degraded snapshots instead of crashing
- mutation routes fail clearly instead of pretending writes succeeded

Canonical operational state remains external to the deployed app.
