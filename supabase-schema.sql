-- substack-growth-engine schema
-- Run once in the Supabase SQL Editor on first setup.

create table competitors (
  id uuid default gen_random_uuid() primary key,
  display_name text not null,
  handle text unique,
  publication_url text,
  publication_id text,
  tier int default 3 check (tier between 1 and 3),
  source text not null check (source in ('seed', 'discovered', 'approved')) default 'seed',
  active boolean default true,
  added_at timestamp with time zone default now(),
  resolved_at timestamp with time zone
);

create table competitor_notes (
  id uuid default gen_random_uuid() primary key,
  competitor_id uuid references competitors(id) on delete cascade,
  substack_note_id text not null unique,
  content text not null,
  published_at timestamp with time zone,
  likes int default 0,
  restacks int default 0,
  replies int default 0,
  fetched_at timestamp with time zone default now()
);

create index on competitor_notes (competitor_id, published_at desc);

create table my_notes (
  id uuid default gen_random_uuid() primary key,
  substack_note_id text unique,
  content text not null,
  published_at timestamp with time zone,
  likes int default 0,
  restacks int default 0,
  replies int default 0,
  scheduler_note_id uuid,
  topic text,
  format text,
  word_count int,
  fetched_at timestamp with time zone default now()
);

create index on my_notes (published_at desc);

create table articles (
  id uuid default gen_random_uuid() primary key,
  source text not null check (source in ('drive', 'substack')),
  title text not null,
  body text not null,
  published_at timestamp with time zone,
  url text,
  drive_path text,
  drive_file_id text,
  ingested_at timestamp with time zone default now()
);

create index on articles (published_at desc);

create table runs (
  id uuid default gen_random_uuid() primary key,
  triggered_at timestamp with time zone default now(),
  trigger_type text check (trigger_type in ('cron', 'manual')) default 'cron',
  status text check (status in ('running', 'awaiting_approval', 'approved', 'pushed', 'failed', 'cancelled')) default 'running',
  article_id uuid references articles(id),
  past_patterns_md text,
  audience_md text,
  posting_times_json jsonb,
  competitor_signals_md text,
  article_angles_md text,
  older_articles_md text,
  brief_md text,
  notes_jsonb jsonb,
  notes_jsonb_original jsonb,
  edit_patterns_md text,
  voice_corrections_md text,
  batch_start_date date,
  csv_blob text,
  approved_at timestamp with time zone,
  pushed_at timestamp with time zone,
  retro_md text,
  error text
);

create index on runs (triggered_at desc);

create table insights (
  id uuid default gen_random_uuid() primary key,
  kind text not null check (kind in ('audience', 'posting_times', 'topics')),
  data jsonb not null,
  computed_at timestamp with time zone default now()
);

create index on insights (kind, computed_at desc);

grant all on
  public.competitors,
  public.competitor_notes,
  public.my_notes,
  public.articles,
  public.runs,
  public.insights
to service_role;

-- Migration for existing installs (idempotent):
alter table runs add column if not exists batch_start_date date;
alter table runs add column if not exists older_articles_md text;
alter table articles add column if not exists drive_file_id text;

-- Community subtype state (identity + story bucket cooldowns).
create table if not exists community_state (
  id uuid default gen_random_uuid() primary key,
  run_id uuid references runs(id) on delete cascade,
  bucket_kind text not null check (bucket_kind in ('identity','story')),
  bucket_name text not null,
  used_at timestamp with time zone default now()
);
create index if not exists community_state_kind_used_at_idx
  on community_state (bucket_kind, used_at desc);
grant all on public.community_state to service_role;

-- Phase 2: adaptive source mix. Run once on existing installs.
alter table runs add column if not exists recommended_mix jsonb;

-- Edit-learning loop: capture Claude's original draft (immutable) alongside the
-- editable notes_jsonb, plus the extracted edit patterns and a rolling,
-- accumulating voice-corrections doc threaded forward into the next write run.
alter table runs add column if not exists notes_jsonb_original jsonb;
alter table runs add column if not exists edit_patterns_md text;
alter table runs add column if not exists voice_corrections_md text;

-- Phase 3: competitor bucket proposals.
create table if not exists proposed_buckets (
  id uuid default gen_random_uuid() primary key,
  run_id uuid references runs(id) on delete cascade,
  kind text not null check (kind in ('identity_bucket', 'note_format')),
  name text not null,
  description text not null,
  evidence text not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'dismissed')),
  created_at timestamp with time zone default now(),
  reviewed_at timestamp with time zone
);
create index if not exists proposed_buckets_status_idx on proposed_buckets (status);
grant all on public.proposed_buckets to service_role;

-- Seed competitor list (EXAMPLE placeholders; replace with real Substack
-- creators in your niche). The engine resolves their handles at runtime, or you
-- can set them later in the dashboard Competitors tab. Tier 1 = closest peers
-- you study most, tier 3 = looser references.
insert into competitors (display_name, tier, source) values
  ('Example Creator One', 1, 'seed'),
  ('Example Creator Two', 1, 'seed'),
  ('Example Creator Three', 1, 'seed'),
  ('Example Creator Four', 2, 'seed'),
  ('Example Creator Five', 2, 'seed'),
  ('Example Creator Six', 3, 'seed');
