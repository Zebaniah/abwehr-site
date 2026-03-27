# Abwehr Vercel Deployment

## Frontend Role

Vercel hosts the Abwehr Next.js frontend at `apps/abwehr-site`.

- The deployed app is not the canonical writable data store.
- Canonical operational state must come from an external backend service.
- Local repo/data writes remain a local-development capability only.

## Project Configuration

- Framework: Next.js
- Root Directory: `apps/abwehr-site`
- Install Command: default
- Build Command: default (`next build`)
- Output: default Next.js deployment

## Required Environment Variables

### Remote hosted mode

```env
ABWEHR_RUNTIME_MODE=remote
ABWEHR_BACKEND_BASE_URL=https://your-backend.example.com
ABWEHR_BACKEND_BEARER_TOKEN=replace_me
SESSION_SECRET=replace_with_a_long_random_secret
DISCORD_CLIENT_ID=replace_me
DISCORD_CLIENT_SECRET=replace_me
DISCORD_OAUTH_REDIRECT_URI=https://your-domain.vercel.app/api/auth/callback/discord
```

### Optional

```env
ABWEHR_ADMIN_IDS=
ABWEHR_COOKIE_SECURE=
```

## Local Development Mode

```env
ABWEHR_RUNTIME_MODE=local
SESSION_SECRET=replace_with_a_long_random_secret
ABWEHR_DATA_ROOT=
ABWEHR_REPO_ROOT=
ABWEHR_MONITORING_ROOT=
DISCORD_CLIENT_ID=
DISCORD_CLIENT_SECRET=
DISCORD_OAUTH_REDIRECT_URI=http://localhost:3000/api/auth/callback/discord
```

In local mode the site keeps the current repo/file-backed behavior.

## Backend Endpoints Expected by Remote Mode

### Generic data access

- `GET /api/abwehr/data?path=<logical-path>&format=json|jsonl`
- `PUT /api/abwehr/data?path=<logical-path>`
- `POST /api/abwehr/data/append?path=<logical-path>`

### Snapshot endpoints

- `GET /api/abwehr/intel-snapshot`
- `GET /api/abwehr/dashboard-snapshot`

### Mutation endpoints

- `POST /api/abwehr/mutations/base-state`
- `POST /api/abwehr/mutations/territory-state`
- `POST /api/abwehr/mutations/force-record`
- `POST /api/abwehr/mutations/personnel-record`
- `POST /api/abwehr/mutations/patrol-record`
- `POST /api/abwehr/mutations/person-record`
- `POST /api/abwehr/mutations/incident-record`
- `POST /api/abwehr/mutations/account-state`
- `POST /api/abwehr/mutations/note`
- `POST /api/abwehr/mutations/operations-event`

All backend requests are sent server-side with:

```http
Authorization: Bearer <ABWEHR_BACKEND_BEARER_TOKEN>
```

## Hosted Behavior

### Works when backend is available

- frontend rendering
- auth/session handling
- Discord OAuth callback flow
- read APIs and dashboard pages
- write-through mutation routes

### If backend is unavailable

- the frontend remains up
- major pages show a degraded operational banner
- read surfaces return degraded/empty payloads instead of crashing
- write routes fail clearly
