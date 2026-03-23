# Luftwaffe Abwehr Site

This is the protected frontend app for the LUFT intelligence website.

## What it does

- Authenticates users with Discord OAuth
- Matches Discord identity against LUFT personnel data
- Issues a signed session cookie
- Grants or denies access based on the linked LUFT record

## Local development

```bash
cd apps/abwehr-site
npm install
cp .env.example .env.local
npm run dev
```

## Required environment variables

- `DISCORD_CLIENT_ID`
- `DISCORD_CLIENT_SECRET`
- `DISCORD_REDIRECT_URI`
- `SESSION_SECRET`

Optional:

- `DISCORD_GUILD_ID`
- `DISCORD_BOT_TOKEN`
- `ABWEHR_ADMIN_IDS`

## Vercel deployment

If Vercel is using the repo root, the root `vercel.json` already points the build to this app.

If you later switch the Vercel Root Directory directly to `apps/abwehr-site`, remove or adjust the root `vercel.json` so the paths do not double-prefix.
