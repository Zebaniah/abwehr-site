# Luftwaffe Abwehr Site

This is the protected frontend app for the LUFT intelligence website.

## What it does

- Authenticates users with local username/password accounts
- Matches approved accounts against LUFT personnel data
- Issues a signed session cookie
- Grants or denies access based on the linked LUFT record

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

- `ABWEHR_ADMIN_IDS`

## Account management

- Local login accounts are stored in `data/auth/users.json`
- Each account needs a username, an approval flag, a LUFT member lookup key, and a password hash
- New accounts remain blocked until `approved` is set to `true`

## Vercel deployment

If Vercel is using the repo root, the root `vercel.json` already points the build to this app.

If you later switch the Vercel Root Directory directly to `apps/abwehr-site`, remove or adjust the root `vercel.json` so the paths do not double-prefix.
