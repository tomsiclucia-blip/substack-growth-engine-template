<h1 align="center">Substack Growth Engine</h1>

<p align="center">
  Drafts a full week of Substack Notes in your voice, every week, then hands them to a scheduler to post.
</p>

<p align="center">
  <strong>A self-hostable template.</strong> Clone it, plug in your own voice and keys, and run.
</p>

---

A single-operator engine. Each week it reads your latest article, studies your competitors and your own past performance, drafts 35 finished Notes (5 a day for 7 days), and emails you a dashboard to review. You edit what you want, approve, and it hands the CSV to the sibling [`substack-scheduler`](https://github.com/tomsiclucia-blip/substack-scheduler-template), which pushes to Substack at the scheduled times.

This repo generates and hands off. It does not post to Substack itself - the scheduler does.

> This is a **template**. The prompt files ship with a fictional example persona ("Sam Rivera", a newsletter called *Plainspoken*) so the pipeline runs out of the box. Before you run it for real, replace that persona with your own. See [Make it yours](#make-it-yours).

## How it works

One run, in order:

1. **Ingest** the week's article from Google Drive (newest file by filename date), with Substack RSS as a fallback.
2. **Fan out 5 analysis agents in parallel**, plus a learn pass on last week's approved run:
   - `analyze-article` - the angle backbone for this week
   - `analyze-competitors` - refreshes each active competitor's latest notes, abstracts what is working
   - `analyze-past` - your own notes and their engagement
   - `analyze-audience` - posting-time slots from an engagement heatmap
   - `analyze-older-articles` - the evergreen pool (other articles in the same folder)
3. **Brief** - synthesizes a theme, the source mix, and the daily rhythm.
4. **Write** - drafts the 35 Notes, each tagged with its source.
5. **Notify** - emails you that the batch is ready for review.

You open the dashboard, edit any note inline, shift the start date if needed, then **Approve and push to scheduler** (or **Just download CSV** if you have no scheduler set up).

## Make it yours

Everything personal lives in a handful of files. Swap these and the engine writes as you, not as the example persona:

| File | What it is |
|---|---|
| `app/prompts/about-me.md` | Your bio and the named story buckets the writer pulls from. |
| `app/prompts/voice-profile.md` | Your voice: beliefs, mechanics, words you love, words you ban. |
| `app/prompts/identity-buckets.md` | The community/identity angles you can credibly inhabit. |
| `app/prompts/note-writing.md` | The master writing prompt: audience, topic pillars, the 7 note formats. |
| `supabase-schema.sql` (seed block) | The competitor list. Replace the `Example Creator` rows with real Substack creators in your niche, or add them later in the dashboard. |
| `app/public/favicon.png` | Replace with your own icon (optional). |

The 7 note formats, the anti-AI style rules (`anti-ai-style.md`), and the structural voice rules are brand-neutral and worth keeping as-is.

## Source mix

Every 35-note batch is allocated across four sources (configurable via `MIX_*` env vars):

| Share | Source | What it is |
|---|---|---|
| 40% | article | angles from this week's article |
| 30% | evergreens | other articles in the same folder |
| 20% | competitors | competitor-adapted hooks, never copied |
| 10% | community | brand-voice and story notes |

The mix is config-driven and deterministic. The learn agent can only shift it when `MIX_ADAPTIVE=true` (off by default), so it never drifts on its own.

## The learning loop

The `learn` agent runs the following week on your last approved run. It does two things:

- **Engagement** - matches each note to its actual likes, scores each source type, and reports what worked.
- **Edits** - diffs your published notes against the original drafts, turns your recurring edits into voice rules, and pre-applies them next week so you stop correcting the same thing.

Edits are only learned from runs you **approve** (not ones left awaiting review).

## Where it runs (read this first)

The full pipeline takes **6 to 8 minutes** (mostly the write step). That decides where it can run:

- **Locally (recommended)** - reaches Substack, no timeout. This is how runs happen.
- **GitHub Actions** - no timeout, but Substack returns `403` to its datacenter IP, so competitor and own-notes fetches come back empty. The weekly cron ships **disabled** for this reason. The workflow is kept for manual dry-run and connectivity tests only.
- **Vercel** - reaches Substack, but the Hobby plan caps a function at 60s, so a 6 to 8 minute generation times out. Vercel runs the **dashboard** (review, edit, approve, push), which are all fast.

So the working pattern is: **generate locally, review and approve on the dashboard.**

## Running it

From the repo root. The `unset` clears a shell variable that otherwise shadows the engine's database config:

```bash
cd scripts
unset SUPABASE_URL SUPABASE_SECRET_KEY
node --env-file=../app/.env.local run-pipeline.js
```

Let it run the full 6 to 8 minutes. The line `[pipeline] my notes fetched: N` confirms Substack is reachable.

Free modes for testing (no Claude spend):

```bash
# stub every external call - verifies plumbing only
node --env-file=../app/.env.local run-pipeline.js --dry-run

# full real pipeline (Drive, Substack, DB) with canned Claude text - the integration test
FAKE_CLAUDE=1 node --env-file=../app/.env.local run-pipeline.js

# pre-flight: checks Supabase, Drive, Substack, Anthropic, Resend
node --env-file=../app/.env.local check-connections.js
```

## Tech stack

- **Web app** - Next.js (Pages Router), Tailwind, no TypeScript. Deployed on Vercel.
- **Database** - Supabase (7 tables, see `supabase-schema.sql`).
- **LLM** - Anthropic Claude. `claude-sonnet-4-6` by default; three low-risk analysis agents run on `claude-haiku-4-5`. Roughly $0.60 to $0.70 per run.
- **Substack data** - the `substack-api` library, authenticated with a captured session cookie.
- **Drive** - `googleapis` OAuth, for article ingest.
- **Email** - Resend.

## Setup

1. Create a Supabase project, run `supabase-schema.sql` in the SQL editor.
2. Copy `.env.example` to `app/.env.local` and fill in every value (Supabase, Substack cookie, Anthropic, Google Drive OAuth, Resend). No real values are committed - `.env.local` is gitignored.
3. Capture your Substack cookie: log into substack.com, open DevTools, Application tab, Cookies, copy the `substack.sid` value.
4. Replace the example persona files (see [Make it yours](#make-it-yours)).
5. Run `check-connections.js` (above). All five checks should pass before a real run.
6. To deploy the dashboard: connect the repo to Vercel, set Root Directory to `app/`, add the same env vars.

## Repo structure

```
app/          Next.js app - pages, API routes, agents, prompts, components, libs
scripts/      Standalone pipeline runner (run-pipeline.js, check-connections.js)
supabase-schema.sql   One-time database setup
AGENTS.md     Full architecture notes and dead ends (CLAUDE.md is a symlink to it)
.env.example  Template for app/.env.local
```

The prompts in `app/prompts/` are the heart of it. `note-writing.md` is the master writing prompt; `system/*.md` is one prompt per agent.

## A note on the scheduler

The "Approve and push" button hands the CSV to a sibling project, [`substack-scheduler`](https://github.com/tomsiclucia-blip/substack-scheduler-template), which is what actually posts to Substack. It is optional - if you do not set `SCHEDULER_URL`, use **Just download CSV** and import the file yourself. The scheduler hits Substack's internal API with a captured cookie; the engine sits one level up and only generates and hands off.

## Cost and safety

A real run spends roughly $0.60 to $0.70 in Claude tokens. The repo ships with a guard (`.claude/hooks/block-real-run.sh`) that blocks AI coding assistants from triggering a real, paid run on your behalf - only `--dry-run`, `FAKE_CLAUDE=1`, and `dry_run=true` are allowed through. You trigger real runs yourself.

## License

MIT. See [LICENSE](LICENSE).

---

## About the author

<table>
<tr>
<td width="130" valign="top">
<img src="assets/branding/lucija-photo.png" alt="Lucija Tomšić" width="110">
</td>
<td valign="top">

**Lucija Tomšić**

I'm a solopreneur teaching non-technical people how to actually use AI. A truth machine, not a hype machine. brisk. is the brand: fast action, results, plain English, no fluff.

[brisk.vision](https://brisk.vision) &nbsp;|&nbsp; [LinkedIn](https://www.linkedin.com/in/lucijatomsic) &nbsp;|&nbsp; [Newsletter](https://lucijatomsic.substack.com)

</td>
</tr>
</table>

I built this engine to draft my own weekly Substack Notes, then stripped out my voice and open-sourced it as a template. Make it yours.
