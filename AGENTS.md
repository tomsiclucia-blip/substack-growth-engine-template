# AGENTS.md

Cross-tool instructions for AI coding agents working on this repo.

`CLAUDE.md` is a symlink to this file. Edit this file; the other name updates automatically.

---

## What this is

A single-operator engine that drafts and schedules a week of Substack Notes every Thursday after the operator publishes the weekly article.

Pipeline produces a CSV in the exact shape consumed by the sibling repo `substack-scheduler` (`tomsiclucia-blip/substack-scheduler-template`). On approval, the engine can send that CSV to the scheduler and ask the scheduler to push it to Substack via the captured-cookie API call. **This engine does NOT push to Substack directly**; the scheduler does.

No multi-user. No login. Single `x-api-key` header guards the API; Vercel cron uses `CRON_SECRET` Bearer auth.

## Architecture

The weekly run is triggered every **Wednesday at 18:00 Berlin** (16:00 UTC in CEST summer, 17:00 UTC in CET winter) via GitHub Actions (the Vercel cron in `vercel.json` is dead — Hobby plan ignores crons; see "Cron + timezones" below). The orchestrator:

1. Looks back at the most recent run with `status='approved'` or `'pushed'`. If found, fires `learn` on it and threads its `retro_md` forward as `prior_retro_md` for the synthesizer, and its rolling `voice_corrections_md` forward into the `write` agent.
2. Ingests this week's article via `/api/articles/ingest?source=auto`. Auto-picks the file in `GOOGLE_DRIVE_ARTICLE_FOLDER` (default `Newsletter/Published`) with the newest filename date (`YYYY-MM-DD` parsed from name). Optional `article_drive_file_id` body param overrides for manual runs. RSS fallback if Drive fails.
3. Fans out FIVE analysis agents in parallel: `analyze-past`, `analyze-audience`, `analyze-competitors`, `analyze-article`, **`analyze-older-articles`** (reads 8 most-recent files from the SAME folder excluding the chosen current article — that's the evergreen pool).
4. Runs the synthesizer (`brief`, now receives `prior_retro_md` + `older_articles_md` + a hard `source_allocation`) → writer (`write`, receives `BATCH_START_DATE = tomorrow Berlin TZ` and propagates a `source` field per note) sequentially.
5. Saves the run with `status='awaiting_approval'`, default `batch_start_date`, and emails the operator via Resend.

The operator opens the dashboard at `/runs/[id]`. They can:
- Edit any of the 35 notes inline (textarea grows with content)
- Shift Day 1 to any date. Every note's `scheduled_at` shifts by the day delta, content and time-of-day stay
- See a soft warning if any slots are in the past
- Click **Approve and push to scheduler**. The engine saves edits, sends the CSV to the scheduler, triggers the scheduler's Substack push, and marks the run `pushed` only if the scheduler reports a clean push
- Click **Just download CSV** as a fallback/debug path. CSV downloads in Berlin time

The dashboard has two top tabs: Engine and Scheduler. The Scheduler tab renders the sibling scheduler app in an iframe using `NEXT_PUBLIC_SCHEDULER_URL`, with a direct external link as fallback.

The next Thursday, `learn` runs on this `approved` run, writes `retro_md`, and the loop tightens.

### Edit-learning loop

`learn` also closes a second loop: it learns from how the operator edits the drafts, not just from engagement. At run creation both orchestrators save Claude's untouched draft to `notes_jsonb_original` alongside the editable `notes_jsonb` (the dashboard PATCH allow-list deliberately excludes `_original`, so edits never destroy the baseline). When `learn` runs the following week it diffs `notes_jsonb_original[i]` against `notes_jsonb[i]` **by index, on content only** (date shifts rewrite `scheduled_at` on every note, so an object diff would false-positive; index alignment holds because the dashboard edits in place and never reorders/adds/deletes). Only changed notes are studied. The agent turns those edits into imperative voice rules and maintains a rolling, accumulating `voice_corrections_md` that threads forward into the next `write` run as a "pre-apply these" block. The doc carries forward unchanged when a week produces no edits — it never resets to null. `learn.md` parses three appended sections out of the agent text: `## Edit patterns this week`, `## Voice corrections (rolling)`, `## Recommended mix adjustments (JSON)` — these must stay in that order at the end of the output (the retro strip is greedy from the first one). The loop is dormant until a full approve → edit → next-run cycle completes; runs predating the feature have null `notes_jsonb_original` and produce an empty diff. Deferred (not built): syncing confirmed corrections from `voice_corrections_md` into `app/prompts/voice-profile.md`.

## Tech stack

- **Web app:** Next.js Pages Router, no TypeScript, Tailwind CSS — same as `substack-scheduler`. Do NOT introduce App Router; the validation hooks in this environment falsely flag Pages Router patterns.
- **Database:** Supabase (PostgreSQL), separate project from the scheduler's DB.
- **Substack data layer:** community library `substack-api` v4 (npm, jakub-k-slys). Use `client.profileForSlug(slug)`, `client.profileForId(id)`, `client.ownProfile()`. **Do NOT use `client.profile(handle)` — that method does not exist.** Optional chaining `client.profile?.(handle)` silently returns undefined; the code did this and dropped every competitor before we caught it. Library exposes `likesCount` on Notes natively. **Restacks/replies are NOT fetched** — an earlier `/api/v1/comment/{id}` helper silently dropped whole batches; current code treats them as 0 and uses likes as the engagement signal.
- **LLM:** Anthropic SDK, default model `claude-sonnet-4-6` (switched from `claude-opus-4-7` June 2026 — Sonnet is sufficient at ~10x lower cost, ~$0.60-0.70/run total). Do NOT switch back to Opus without an explicit quality regression. **Per-agent model split (June 2026):** three low-risk analysis agents run on `claude-haiku-4-5` — `analyze-past`, `analyze-audience`, `analyze-older-articles` — because they're low-reasoning (ranking / evergreen extraction / rule-driven slot mapping) and their output is filtered through the Sonnet `brief`+`write` steps downstream, so a quality drop can't corrupt the final notes (`analyze-audience` only affects posting times, never content). `analyze-article` (angle backbone, 40% mix) and `analyze-competitors` (hook-template abstraction + structured proposals, biggest input) deliberately stay on Sonnet. Single source of truth: `lib/config.js::haikuAgents` + `modelForAgent(systemPromptPath)`, mirrored in `scripts/run-pipeline.js` (which can't import config.js). `runAgent` picks the model per-agent; an explicit `model` arg still wins. Saves ~$0.50/mo — small; the real spend is `write`, which stays on Sonnet for voice.
- **Drive:** `googleapis` OAuth client. Refresh token persisted in env. Folder path configurable via `GOOGLE_DRIVE_ARTICLE_FOLDER`.
- **Notifications:** Resend.
- **Hosting:** Vercel. `vercel.json` declares the cron schedule and per-route `maxDuration: 300s` for the long-running endpoints.

## Repository structure

```
substack-growth-engine/
├── app/                        ← Next.js root (Vercel "Root Directory" = app/)
│   ├── pages/
│   │   ├── index.js                       ← dashboard
│   │   ├── scheduler.js                   ← iframe tab for sibling scheduler
│   │   ├── runs/[id].js                   ← single-run detail
│   │   ├── _app.js
│   │   └── api/
│   │       ├── agents/
│   │       │   ├── analyze-past.js
│   │       │   ├── analyze-audience.js
│   │       │   ├── analyze-competitors.js
│   │       │   ├── analyze-article.js
│   │       │   ├── analyze-older-articles.js  ← evergreen pool extractor
│   │       │   ├── brief.js                   ← receives source_allocation
│   │       │   ├── write.js                   ← propagates source field per note
│   │       │   └── learn.js
│   │       ├── pipeline/
│   │       │   ├── run.js                 ← orchestrator (cron entry)
│   │       │   ├── export-csv.js          ← scheduler-compatible CSV
│   │       │   └── push-to-scheduler.js   ← imports CSV into scheduler and triggers push
│   │       ├── competitors/
│   │       │   ├── index.js               ← GET enriched with note counts, POST/PATCH/DELETE
│   │       │   └── refresh.js             ← free fetch (no Claude) for verifying handles
│   │       ├── articles/
│   │       │   ├── ingest.js              ← accepts file_id override
│   │       │   └── list.js                ← GET candidates ranked by filename date
│   │       ├── stats/heatmap.js           ← GET 7×24 engagement heatmap
│   │       ├── diagnostics/competitor.js  ← per-handle diagnostic dump
│   │       └── runs/index.js
│   ├── lib/
│   │   ├── auth.js             ← x-api-key + CRON_SECRET
│   │   ├── config.js           ← env knobs incl. sourceMix + allocateBySource
│   │   ├── dates.js            ← inferDay1, shiftNotes, countPastSlots
│   │   ├── heatmap.js          ← buildHeatmap, topSlots, isHeatmapThin
│   │   ├── supabase.js
│   │   ├── claude.js           ← runAgent() + readPrompt()
│   │   ├── substack-client.js  ← substack-api wrapper (profileForSlug + likesCount only)
│   │   ├── drive.js            ← single-folder + filename-date + listRecentArticles + readOlderArticles
│   │   ├── csv.js              ← scheduler-format CSV (Berlin tz)
│   │   ├── notify.js           ← Resend
│   │   └── api-fetch.js        ← client-side fetch with x-api-key
│   ├── prompts/
│   │   ├── note-writing.md     ← the master note-writing prompt
│   │   ├── voice-profile.md    ← your brand voice profile
│   │   ├── anti-ai-style.md    ← your brand anti-AI rules
│   │   └── system/             ← one md per agent
│   ├── components/
│   │   ├── RunCard.js
│   │   ├── NotesGrid.js              ← grid with date-aware day headers, growing textareas
│   │   ├── CompetitorList.js         ← inline handle edit, note count, last fetched
│   │   └── EngagementHeatmap.js      ← 7×24 teal grid driven by /api/stats/heatmap
│   ├── styles/globals.css
│   ├── tailwind.config.js
│   ├── postcss.config.js
│   ├── next.config.js
│   ├── public/favicon.png
│   └── package.json
├── scripts/                    ← standalone pipeline runner (GitHub Actions)
│   ├── run-pipeline.js         ← real / --dry-run / FAKE_CLAUDE=1 modes
│   ├── check-connections.js    ← free pre-flight connectivity check
│   └── package.json            ← own "type":module + deps; own node_modules
├── .github/workflows/
│   └── weekly-run.yml          ← Wed 6pm Berlin cron + 7pm catch-up; npm install in app/ AND scripts/
├── supabase-schema.sql         ← run once in Supabase SQL Editor
├── vercel.json                 ← cron + function timeouts
├── .env.example
├── .gitignore
├── AGENTS.md
├── CLAUDE.md                   ← symlink → AGENTS.md
├── README.md
├── SECURITY.md
└── LICENSE
```

## Database schema

Seven tables. SQL in [supabase-schema.sql](supabase-schema.sql). Run it once in a fresh Supabase project, then `grant all on public.<table> to service_role` is included so the secret key works.

- `competitors` — handles + tier + active flag, seeded with the operator's 10
- `competitor_notes` — cached competitor content + engagement
- `my_notes` — cache of the operator's own notes + engagement (sourced from substack-api + the custom fetch)
- `articles` — Thursday articles (Drive or RSS)
- `runs` — per-pipeline-run state machine (running → awaiting_approval → approved → pushed; or failed/cancelled). Key columns: all agent outputs (`past_patterns_md`, `audience_md`, `posting_times_json`, `competitor_signals_md`, `article_angles_md`, `older_articles_md`, `brief_md`, `community_sub`, `notes_jsonb`, `notes_jsonb_original`, `edit_patterns_md`, `voice_corrections_md`, `retro_md`). `community_sub` (JSONB) was added manually via SQL in June 2026 — add it if recreating the schema: `alter table runs add column if not exists community_sub jsonb;`. The edit-learning columns (`notes_jsonb_original` JSONB, `edit_patterns_md` text, `voice_corrections_md` text) are in `supabase-schema.sql` both inline and as idempotent migrations.
- `insights` — cached audience / posting-times analyses
- The seed insert at the bottom adds the operator's 10 competitors

## Environment variables

See [.env.example](.env.example) for the canonical list. Server-side only unless prefixed `NEXT_PUBLIC_`. The five that BLOCK any run if missing:

- `SUPABASE_URL`, `SUPABASE_SECRET_KEY`
- `API_SECRET_KEY` + `NEXT_PUBLIC_API_SECRET_KEY` (same value)
- `SUBSTACK_COOKIE` (same value as the scheduler; refresh when push 403s)
- `ANTHROPIC_API_KEY`

Scheduler handoff also needs `SCHEDULER_URL`, `SCHEDULER_API_KEY`, and `NEXT_PUBLIC_SCHEDULER_URL`.

Set both in Vercel and in `app/.env.local`. After updating `SUBSTACK_COOKIE` in Vercel, you MUST redeploy (Vercel does not auto-redeploy on env-var change).

## API routes

All require `x-api-key`. The orchestrator endpoint also accepts Vercel's `Authorization: Bearer ${CRON_SECRET}` header.

### Agents (called by the orchestrator)
- `POST /api/agents/analyze-past` — refreshes `my_notes` from Substack, runs the past-performance agent
- `POST /api/agents/analyze-audience` — runs the audience agent; cached for 7 days in `insights`
- `POST /api/agents/analyze-competitors` — refreshes `competitor_notes` for active rows, runs the competitor agent
- `POST /api/agents/analyze-article` (body: `{ article_id? }`) — runs the article angles agent
- `POST /api/agents/brief` (body: `{ past_patterns_md, audience_md, competitor_signals_md, article_angles_md }`) — runs the synthesizer
- `POST /api/agents/write` (body: brief + posting_times + analyses) — generates the 35-note JSON
- `POST /api/agents/learn` (body: `{ run_id }`) — runs after the week; writes `retro_md`

### Pipeline
- `POST /api/pipeline/run` — orchestrator. Inserts a `runs` row, calls every agent in order, lands the run in `awaiting_approval` and emails the operator. Saves partial results to the run row on failure so a retry doesn't re-pay for completed agents.
- `POST /api/pipeline/retry` — resumes a `failed` run by skipping agents whose output columns are already populated. Shows as "Retry failed run" button on the run detail page.
- `GET /api/pipeline/export-csv?run_id=…` — downloads the CSV (read-only)
- `POST /api/pipeline/export-csv?run_id=…` — saves the CSV blob, sets `status='approved'`, downloads the CSV
- `POST /api/pipeline/push-to-scheduler` — saves the CSV blob, imports it into the scheduler, triggers the scheduler push, and sets `status='pushed'` only if the scheduler has no failed/aborted push items

### Data
- `GET/POST/PATCH/DELETE /api/competitors`
- `POST /api/articles/ingest?source=drive|substack|auto`
- `GET /api/runs[?id=…]`, `PATCH /api/runs` (body: `{ id, notes_jsonb?, brief_md?, status? }`)

## Note-writing prompt

`app/prompts/note-writing.md` is the master prompt. The `write` agent reads it verbatim and injects:

- `TOTAL_NOTES` / `NOTES_PER_DAY` / `DAYS` (overriding the prompt's hardcoded "21 / 3")
- The latest article angles
- The week's brief
- Competitor signals
- Last week's patterns

If you EDIT `note-writing.md`, do not touch the hard rules. The voice rules + 7 formats are load-bearing.

## Cron + timezones

The weekly automated run is handled by GitHub Actions (`.github/workflows/weekly-run.yml`). The Vercel cron in `vercel.json` is disabled — Vercel Hobby plan silently ignores crons. Manual runs from the dashboard still work via `POST /api/pipeline/run`.

The workflow fires on `0 16 * * 3` (Wednesday 4pm UTC = 6pm Berlin CEST summer) and `0 17 * * 3` (Wednesday 5pm UTC = 6pm Berlin CET winter) as the **primary** run. It runs `node scripts/run-pipeline.js` directly — no HTTP, no Vercel timeout. Supports `workflow_dispatch` with a `dry_run` input (stubs Claude calls, free).

GitHub Actions schedules are best-effort and silently drop runs under load (no scheduled run fired at all in the first weeks after the workflow was created — every historical run was manual). To cover that, two **catch-up** crons fire 60min after each primary (`0 17 * * 3` and `0 18 * * 3`) and run the script with `--catch-up`. That flag makes `run-pipeline.js` check Supabase for a non-failed run created today (Berlin TZ) BEFORE any Claude call: if one exists it exits with zero token spend; only if the primary was dropped does it do the real work. So the engine pays exactly once per week whether or not the primary fired. The guard fails safe — if the lookup query errors, it refuses to run rather than risk a double-spend. The crons fire year-round regardless of season; in summer the redundant catch-ups simply no-op, in winter the primary lands an hour early (5pm Berlin) which is acceptable. The route from cron string to `--catch-up` lives in the workflow's run step via `github.event.schedule`.

### `scripts/` runner (GitHub Actions standalone pipeline)

`scripts/run-pipeline.js` reimplements `run.js`'s orchestration as a standalone Node ESM script (no Next.js, no Vercel). It cannot `import` `app/lib/claude.js` because that file evaluates `process.cwd()` at import time; instead it inlines `runAgent()` with the Anthropic SDK and an absolute `PROMPTS_DIR`, and loads `substack-client.js` / `drive.js` / `notify.js` / `heatmap.js` via dynamic `import()`.

Gotchas that already bit us (do not regress):
- `scripts/` has its **own** `package.json` (`"type": "module"` + its own `dependencies`) and its own `node_modules`. Node resolves packages relative to the importing file, so the workflow runs `npm install` in **both** `app/` and `scripts/`.
- `scripts/*` was originally gitignored by a scaffold rule (`/scripts/*`). The runner files must stay committed — do not re-add that ignore.
- The weekly workflow must pass `GOOGLE_DRIVE_ARTICLE_FOLDER` as a secret (plus the rest). Missing it silently falls back to the hardcoded default path.
- Supabase query builders are thenables, **not** Promises — never chain `.catch()` directly (`supabase.from(...).insert(...).catch` throws "is not a function"). Use `try/await` or `await` then check `error`.
- Real Drive calls (`readArticleFromFolder`, `readOlderArticles`) are wrapped in a 60s `withTimeout` so a slow/hanging OAuth call can't block the whole `Promise.all`.

Three run modes:
- **real**: `node scripts/run-pipeline.js` — real Claude, costs money.
- **`--dry-run`**: stubs every external call (no Claude, no Drive, no Substack). Creates a real run row labelled `[DRY RUN] safe to delete`. Use to verify CI plumbing + secrets for free.
- **`FAKE_CLAUDE=1`**: runs the **full real pipeline** (Drive, Substack, Supabase, brief→write wiring, JSON parsing, community_state insert) but returns canned agent text instead of paying Claude. This is the integration test — it catches wiring/schema/parse bugs `--dry-run` can't. Run from `scripts/`: `FAKE_CLAUDE=1 node --env-file=../app/.env.local run-pipeline.js`. Delete the test run + its article + community_state rows afterward.

`scripts/check-connections.js` is a free pre-flight: Supabase, Drive (walks the article folder path), Substack cookie, Anthropic (1-token Haiku ping ~$0.00001), Resend. Run before any first deploy to a new env. It also `[WARN]`s when a shell-exported `SUPABASE_URL` shadows the one in `app/.env.local` — `node --env-file` does NOT override already-exported env vars, so a stray export (e.g. the scheduler's project) silently sends the engine's key to the wrong Supabase project and surfaces as a confusing "Invalid API key". Fix: `unset SUPABASE_URL SUPABASE_SECRET_KEY` or open a fresh shell. This is local-only; GitHub Actions has a clean env.

**AI agents must NEVER trigger a real, token-spending pipeline run — only the operator does.** "I need notes" is not permission to spend money; wait for an explicit go-ahead. A `PreToolUse` hook (`.claude/hooks/block-real-run.sh`, wired in `.claude/settings.json`) hard-blocks any command that executes a real run (`node ... run-pipeline.js`, `gh workflow run ... dry_run=false`, `curl .../api/pipeline/run`) and exits 2. Only `--dry-run`, `FAKE_CLAUDE=1`, and `dry_run=true` are allowed. The matcher targets execution, not mentions, so read-only `grep`/`cat`/`wc` of the runner file pass (known minor over-block: `node --check run-pipeline.js` is also blocked — validate syntax via a temp copy). Do not disable or work around the hook.

The operator publishes their article on Thursday. The engine runs Wednesday evening to catch the Drive draft before the article is live.

Pipeline timing (manual Vercel runs): ingest (1s) → fetchMyNotes + learn + 5 analyze agents in parallel (~20-28s, all with `maxTokens` right-sized) → brief (~5s) → write (~12-18s) = ~38-52s. This stays under Vercel's 60s limit. Do NOT add sequential steps before `brief` without checking total wall-clock. The dedup rule: `getMyRecentNotes` runs as slot 0 inside `Promise.all` — never before it.

If the article isn't published when cron fires, `articles/ingest?source=auto` reads the Drive draft instead of the RSS — that's the whole reason Drive is the primary source.

## Conventions

- Pages Router. No App Router. The validation hooks in this environment will repeatedly flag `next/head`, `next/router`, and missing `"use client"` directives; those flags are wrong for Pages Router and must be ignored.
- No TypeScript. JavaScript only.
- Tailwind for styling. Default palette (override with your own): cream `#F5F3EF`, ink `#1A1A1A`, teal `#00C9A7`, orange `#E8622A`.
- Every API route checks `x-api-key` via `requireAuth()`.
- All timestamps stored in UTC. `lib/csv.js` converts to `Europe/Berlin` for the export.
- Files go where the structure above puts them.
- No emoji in code, docs, commits, or rendered UI.
- No em-dashes in user-facing copy.

## Security

- `.env.local` is gitignored and must never be committed.
- `SUBSTACK_COOKIE` is a session credential. Never log, never display in UI, never include in error messages.
- `SUPABASE_SECRET_KEY` is server-only. NEVER prefix with `NEXT_PUBLIC_`.
- `ANTHROPIC_API_KEY` is server-only.
- The Substack endpoint hit by `substack-client.js` is undocumented. Substack tolerates personal-use automation but reserves the right to break it.

## Source mix (40/30/20/10)

Every 35-note weekly batch is allocated across 4 sources:
- 40% (~14 notes) — angles from this week's article
- 30% (~11 notes) — evergreens from `older_articles_md` (other files in the same Drive folder)
- 20% (~7 notes) — competitor-adapted (never copy)
- 10% (~3 notes) — community/brand-voice (no external source)

Env knobs to override: `MIX_ARTICLE_PCT`, `MIX_EVERGREENS_PCT`, `MIX_COMPETITORS_PCT`, `MIX_COMMUNITY_PCT`. `lib/config.js::allocateBySource` uses largest-remainder so per-source integer counts always sum to TOTAL_NOTES. If only one article exists (empty evergreen pool), the brief redistributes 30% to article + community (60/40).

Each note's `source` field (string: `article|evergreen|competitor|community`) drives the colored chip in `NotesGrid`.

## Open backlog (do not start without explicit user request)

1. **Phase B step 2: publication stats panel.** Subscriber count, 30-day growth, open rate, traffic sources from Substack's internal `/api/v1/publish-dashboard/*` endpoints. Cached in a new `publication_stats` table. Wired into `analyze-audience` for subscriber-count context (separate from the heatmap which already covers timing).
3. **Cache-bust on audience prompt changes.** `analyze-audience` already stores a `prompt_version` hash (SHA256 of the prompt + heatmap files, via `lib/prompt-version.js`) and invalidates the 7-day cache on mismatch. Other agents have no caching so no action needed.
4. **Voice-profile sync from the edit-learning loop.** Push confirmed corrections from the rolling `voice_corrections_md` into `app/prompts/voice-profile.md` (gated: a proposed diff the operator approves, never an auto-overwrite — the voice profile is load-bearing). Deferred until the rolling doc proves itself over a week or two.

## Do NOT build

- User accounts, login, or multi-tenant fanout — see "Future SaaS" below
- A second push-to-Substack path in this repo — that's the scheduler's job
- A WYSIWYG note editor — plain textarea cells are enough
- Restacks/replies fetching — already tried, the helper silently dropped batches. Likes alone (from the library) is enough engagement signal.

## Future SaaS (deferred)

To make this multi-tenant later:
1. Add a `tenants` table, scope every other row by `tenant_id`
2. Replace `x-api-key` with Supabase Auth (magic link)
3. Move `SUBSTACK_COOKIE` from env into a per-tenant encrypted column
4. Add a settings page where each tenant pastes their own cookie + Anthropic key
5. The scheduler repo needs the same pivot

Estimated effort if pursued: 3-5 days focused.

## Operating rules for AI agents

- If a brief is unclear, ASK. Don't fill gaps with generic filler.
- Don't over-explain. Deliver the work.
- Never delete files — archive instead.
- Increment version numbers — never overwrite drafts.
- Read `app/prompts/voice-profile.md` and `anti-ai-style.md` before writing anything the operator will publish.

## Coding behavior guidelines

Behavioral guidelines to reduce common LLM coding mistakes.

**Tradeoff:** These guidelines bias toward caution over speed. For trivial tasks, use judgment.

### 1. Think Before Coding

**Don't assume. Don't hide confusion. Surface tradeoffs.**

Before implementing:
- State your assumptions explicitly. If uncertain, ask.
- If multiple interpretations exist, present them - don't pick silently.
- If a simpler approach exists, say so. Push back when warranted.
- If something is unclear, stop. Name what's confusing. Ask.

### 2. Simplicity First

**Minimum code that solves the problem. Nothing speculative.**

- No features beyond what was asked.
- No abstractions for single-use code.
- No "flexibility" or "configurability" that wasn't requested.
- No error handling for impossible scenarios.
- If you write 200 lines and it could be 50, rewrite it.

Ask yourself: "Would a senior engineer say this is overcomplicated?" If yes, simplify.

### 3. Surgical Changes

**Touch only what you must. Clean up only your own mess.**

When editing existing code:
- Don't "improve" adjacent code, comments, or formatting.
- Don't refactor things that aren't broken.
- Match existing style, even if you'd do it differently.
- If you notice unrelated dead code, mention it - don't delete it.

When your changes create orphans:
- Remove imports/variables/functions that YOUR changes made unused.
- Don't remove pre-existing dead code unless asked.

The test: Every changed line should trace directly to the user's request.

### 4. Goal-Driven Execution

**Define success criteria. Loop until verified.**

Transform tasks into verifiable goals:
- "Add validation" → "Write tests for invalid inputs, then make them pass"
- "Fix the bug" → "Write a test that reproduces it, then make it pass"
- "Refactor X" → "Ensure tests pass before and after"

For multi-step tasks, state a brief plan:
```
1. [Step] → verify: [check]
2. [Step] → verify: [check]
3. [Step] → verify: [check]
```

Strong success criteria let you loop independently. Weak criteria ("make it work") require constant clarification.
