# Security

## Secrets

The engine holds two kinds of secrets:

1. **Session credentials**
   - `SUBSTACK_COOKIE` — proves you're logged into substack.com. Anyone with this cookie can post as you, schedule notes as you, comment as you. Treat it like a password that doesn't rotate.
2. **API keys**
   - `SUPABASE_SECRET_KEY`, `ANTHROPIC_API_KEY`, `GOOGLE_DRIVE_OAUTH_*`, `RESEND_API_KEY`, `API_SECRET_KEY`, `CRON_SECRET`

All live only in `app/.env.local` (gitignored) and Vercel environment variables.

## What's safe to expose to the browser

Only `NEXT_PUBLIC_API_SECRET_KEY`. It's the same value as `API_SECRET_KEY` and gates the API. In a single-operator threat model this is fine — both server and browser belong to the operator.

`SUPABASE_SECRET_KEY` must NEVER get the `NEXT_PUBLIC_` prefix. It bypasses RLS.

## Logging

- Never log `SUBSTACK_COOKIE` or any header containing it
- Never log full request bodies on the agent endpoints (prompts may include analytics)
- Server-side errors return only `err.message`, not the stack

## Substack ToS

Substack does not publish an official API. The endpoints this engine hits (`/api/v1/comment/draft` via the scheduler, `/api/v1/comment/{id}` for engagement) were discovered via DevTools Network capture of the official composer. Substack tolerates personal-use automation but reserves the right to:
- Change the endpoint shape
- Add anti-bot challenges that block server-side cookie use
- Rate-limit or ban accounts that abuse the surface

The engine schedules at most ~35 notes per week per account — well below any plausible abuse threshold. If you grow the volume, expect friction.

## Cookie rotation

`substack.sid` is long-lived (months). `cf_clearance` and `__cf_bm` rotate hours-to-days. When the scheduler starts 403ing, the Cloudflare parts expired. Re-capture, update `SUBSTACK_COOKIE` in Vercel, redeploy.

## Reporting a vulnerability

This is a personal tool. Open an issue or email the maintainer.
