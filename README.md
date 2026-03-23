# Luftwaffe Abwehr Site

This is the standalone frontend app for the LUFT intelligence website.

## Local development

```bash
cd apps/abwehr-site
npm install
npm run dev
```

## Vercel deployment

When importing the repo into Vercel:

- Set `Root Directory` to `apps/abwehr-site`
- Framework preset should detect as `Vite`
- Build command: `npm run build`
- Output directory: `dist`

The Discord bots should continue running on the Raspberry Pi. This app is only the web frontend.
