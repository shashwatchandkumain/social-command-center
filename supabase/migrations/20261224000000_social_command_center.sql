-- Social Command Center: complete schema.
--
-- Everything lives in its own schema, `scc`, which Supabase does not expose through its
-- public REST API. The browser never talks to these tables; only the API server does, and
-- it scopes every query to the signed-in user. Row Level Security is enabled on top, so the
-- data stays private even if the schema is exposed later by mistake.
--
-- All instants are timestamptz (stored in UTC). The interface converts to the user's zone.

create schema if not exists scc;
revoke all on schema scc from public;

create or replace function scc.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- ───────────────────────────── People ─────────────────────────────

create table scc.users (
  id            uuid primary key references auth.users (id) on delete cascade,
  email         text not null,
  display_name  text not null default '',
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table scc.user_settings (
  user_id              uuid primary key references scc.users (id) on delete cascade,
  timezone             text not null default 'Asia/Kolkata',
  theme                text not null default 'dark' check (theme in ('dark', 'light')),
  week_starts_on       smallint not null default 1 check (week_starts_on in (0, 1)),
  default_time         text not null default '18:00' check (default_time ~ '^([01]\d|2[0-3]):[0-5]\d$'),
  reminder_minutes     integer not null default 30 check (reminder_minutes between 5 and 1440),
  youtube_lead_minutes integer not null default 60 check (youtube_lead_minutes between 0 and 1440),
  late_grace_hours     integer not null default 6 check (late_grace_hours between 1 and 72),
  youtube_defaults     jsonb not null default '{}'::jsonb,
  notification_prefs   jsonb not null default '{}'::jsonb,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

-- ───────────────────────── Social accounts ─────────────────────────

create table scc.social_accounts (
  id                   uuid primary key default gen_random_uuid(),
  user_id              uuid not null references scc.users (id) on delete cascade,
  platform             text not null check (platform in ('youtube', 'instagram')),
  slot                 smallint not null check (slot >= 1),
  label                text not null,
  status               text not null default 'disconnected'
                       check (status in ('connected', 'disconnected', 'token_expired', 'reauth_required', 'publishing_unavailable')),
  status_reason        text,
  platform_account_id  text,
  name                 text,
  username             text,
  avatar_url           text,
  profile_url          text,
  account_type         text,
  followers_count      bigint,
  metadata             jsonb not null default '{}'::jsonb,
  analytics_note       text,
  connected_at         timestamptz,
  last_synced_at       timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  unique (user_id, platform, slot),
  unique (user_id, platform, platform_account_id),
  -- Target of the composite foreign key that stops a post pointing at someone else's account.
  unique (id, user_id, platform)
);

-- Encrypted with AES-256-GCM before it reaches the database. Server access only.
create table scc.oauth_tokens (
  account_id          uuid primary key references scc.social_accounts (id) on delete cascade,
  user_id             uuid not null references scc.users (id) on delete cascade,
  access_token_enc    text not null,
  refresh_token_enc   text,
  access_expires_at   timestamptz,
  scopes              text[] not null default '{}',
  last_refreshed_at   timestamptz not null default now(),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create index oauth_tokens_user_idx on scc.oauth_tokens (user_id);

-- One-time OAuth `state` values. Only a hash is stored.
create table scc.oauth_states (
  state_hash         text primary key,
  user_id            uuid not null references scc.users (id) on delete cascade,
  account_id         uuid not null references scc.social_accounts (id) on delete cascade,
  platform           text not null,
  code_verifier_enc  text,
  expires_at         timestamptz not null,
  created_at         timestamptz not null default now()
);
create index oauth_states_user_idx on scc.oauth_states (user_id);
create index oauth_states_account_idx on scc.oauth_states (account_id);

-- ───────────────────────────── Media ─────────────────────────────

create table scc.media_assets (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references scc.users (id) on delete cascade,
  kind              text not null check (kind in ('video', 'image', 'thumbnail', 'other')),
  file_name         text not null,
  mime_type         text not null,
  size_bytes        bigint not null check (size_bytes > 0),
  storage_key       text not null unique,
  poster_key        text,
  status            text not null default 'uploading' check (status in ('uploading', 'ready')),
  upload_id         text,
  part_size         integer,
  duration_seconds  numeric(10, 3),
  width             integer,
  height            integer,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (id, user_id)
);
create index media_assets_user_idx on scc.media_assets (user_id, created_at desc);
create index media_assets_uploading_idx on scc.media_assets (created_at) where status = 'uploading';

-- ───────────────────────────── Posts ─────────────────────────────

create table scc.posts (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references scc.users (id) on delete cascade,
  title           text not null default '',
  media_asset_id  uuid references scc.media_assets (id) on delete set null,
  source          text not null default 'app' check (source in ('app', 'imported')),
  client_token    text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (id, user_id),
  unique (user_id, client_token)
);
create index posts_user_idx on scc.posts (user_id, created_at desc);
create index posts_media_idx on scc.posts (media_asset_id) where media_asset_id is not null;

-- One row per account a post goes to. Content, schedule, status and errors are independent.
create table scc.post_targets (
  id                      uuid primary key default gen_random_uuid(),
  post_id                 uuid not null,
  user_id                 uuid not null,
  account_id              uuid not null,
  platform                text not null check (platform in ('youtube', 'instagram')),
  title                   text not null default '',
  caption                 text not null default '',
  metadata                jsonb not null default '{}'::jsonb,
  cover_asset_id          uuid references scc.media_assets (id) on delete set null,
  publish_method          text not null default 'auto' check (publish_method in ('auto', 'manual')),
  status                  text not null default 'draft'
                          check (status in ('draft', 'scheduled', 'uploading', 'processing', 'published', 'failed', 'cancelled')),
  scheduled_at            timestamptz,
  published_at            timestamptz,
  published_via           text check (published_via in ('api', 'manual', 'imported')),
  platform_post_id        text,
  published_url           text,
  platform_thumbnail_url  text,
  progress                smallint check (progress between 0 and 100),
  error_code              text,
  error_message           text,
  retryable               boolean not null default false,
  warnings                text[] not null default '{}',
  reminded_at             timestamptz,
  -- Resume data for the worker: upload session, container id, current step.
  publish_state           jsonb not null default '{}'::jsonb,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  foreign key (post_id, user_id) references scc.posts (id, user_id) on delete cascade,
  foreign key (account_id, user_id, platform) references scc.social_accounts (id, user_id, platform) on delete cascade,
  unique (post_id, account_id),
  constraint scheduled_needs_time check (status <> 'scheduled' or scheduled_at is not null),
  -- A post is only ever "published" with evidence: an id from the platform, or a link the user supplied.
  constraint published_needs_evidence check (
    status <> 'published'
    or (published_at is not null and published_via is not null and (platform_post_id is not null or published_url is not null))
  )
);
create unique index post_targets_platform_post_idx on scc.post_targets (account_id, platform_post_id) where platform_post_id is not null;
create index post_targets_schedule_idx on scc.post_targets (user_id, scheduled_at);
create index post_targets_published_idx on scc.post_targets (user_id, published_at desc) where status = 'published';
create index post_targets_status_idx on scc.post_targets (user_id, status);
create index post_targets_account_idx on scc.post_targets (account_id, status);
create index post_targets_cover_idx on scc.post_targets (cover_asset_id) where cover_asset_id is not null;

-- ─────────────────────────── Scheduling ───────────────────────────

-- The queue. It lives in the same database as the posts, so scheduling a post and creating
-- its job commit together or not at all. Workers claim rows with FOR UPDATE SKIP LOCKED and
-- hold a lease; a crashed worker's lease runs out and another worker resumes the job.
create table scc.scheduled_jobs (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references scc.users (id) on delete cascade,
  kind          text not null check (kind in ('publish', 'sync_account')),
  target_id     uuid references scc.post_targets (id) on delete cascade,
  account_id    uuid references scc.social_accounts (id) on delete cascade,
  run_at        timestamptz not null,
  status        text not null default 'pending' check (status in ('pending', 'running', 'succeeded', 'failed', 'cancelled')),
  attempts      integer not null default 0,
  max_attempts  integer not null default 6,
  lease_token   uuid,
  locked_by     text,
  locked_until  timestamptz,
  last_error    text,
  started_at    timestamptz,
  finished_at   timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check ((kind = 'publish') = (target_id is not null)),
  check ((kind = 'sync_account') = (account_id is not null))
);
create index scheduled_jobs_due_idx on scc.scheduled_jobs (run_at) where status = 'pending';
create index scheduled_jobs_lease_idx on scc.scheduled_jobs (locked_until) where status = 'running';
-- At most one live job per post target and per account: the first guard against double posting.
create unique index scheduled_jobs_one_per_target on scc.scheduled_jobs (target_id) where status in ('pending', 'running') and target_id is not null;
create unique index scheduled_jobs_one_per_account on scc.scheduled_jobs (account_id) where status in ('pending', 'running') and account_id is not null;
create index scheduled_jobs_target_idx on scc.scheduled_jobs (target_id) where target_id is not null;
create index scheduled_jobs_user_idx on scc.scheduled_jobs (user_id);

create table scc.publishing_logs (
  id            bigint generated always as identity primary key,
  user_id       uuid not null references scc.users (id) on delete cascade,
  target_id     uuid references scc.post_targets (id) on delete set null,
  account_id    uuid references scc.social_accounts (id) on delete set null,
  job_id        uuid references scc.scheduled_jobs (id) on delete set null,
  level         text not null default 'info' check (level in ('info', 'warn', 'error')),
  event         text not null,
  message       text not null,
  http_status   integer,
  attempt       integer,
  -- Platform response with every credential and signed link removed.
  response      jsonb,
  created_at    timestamptz not null default now()
);
create index publishing_logs_target_idx on scc.publishing_logs (target_id, id desc);
create index publishing_logs_user_idx on scc.publishing_logs (user_id, id desc);
create index publishing_logs_account_idx on scc.publishing_logs (account_id);
create index publishing_logs_job_idx on scc.publishing_logs (job_id);

create table scc.worker_heartbeats (
  worker_id     text primary key,
  started_at    timestamptz not null default now(),
  last_seen_at  timestamptz not null default now()
);

-- ───────────────────── Notifications and insights ─────────────────────

create table scc.notifications (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references scc.users (id) on delete cascade,
  type        text not null,
  title       text not null,
  body        text not null default '',
  target_id   uuid references scc.post_targets (id) on delete cascade,
  account_id  uuid references scc.social_accounts (id) on delete cascade,
  dedupe_key  text not null,
  read_at     timestamptz,
  created_at  timestamptz not null default now(),
  unique (user_id, dedupe_key)
);
create index notifications_user_idx on scc.notifications (user_id, created_at desc);
create index notifications_target_idx on scc.notifications (target_id);
create index notifications_account_idx on scc.notifications (account_id);

-- target_id null: what the account earned on metric_date.
-- target_id set:  a post's lifetime totals as they stood on metric_date.
-- A metric missing from the JSON was not available. It is never recorded as zero.
create table scc.analytics_snapshots (
  id           bigint generated always as identity primary key,
  user_id      uuid not null references scc.users (id) on delete cascade,
  account_id   uuid not null references scc.social_accounts (id) on delete cascade,
  target_id    uuid references scc.post_targets (id) on delete cascade,
  metric_date  date not null,
  metrics      jsonb not null,
  captured_at  timestamptz not null default now(),
  unique nulls not distinct (account_id, target_id, metric_date)
);
create index analytics_snapshots_user_idx on scc.analytics_snapshots (user_id, metric_date);
create index analytics_snapshots_target_idx on scc.analytics_snapshots (target_id, metric_date desc) where target_id is not null;

create table scc.post_templates (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references scc.users (id) on delete cascade,
  name        text not null,
  kind        text not null check (kind in ('post', 'caption', 'hashtags')),
  platform    text check (platform in ('youtube', 'instagram')),
  title       text not null default '',
  caption     text not null default '',
  tags        text[] not null default '{}',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index post_templates_user_idx on scc.post_templates (user_id, created_at desc);

-- ───────────────────── Triggers and Row Level Security ─────────────────────

do $$
declare t text;
begin
  foreach t in array array['users', 'user_settings', 'social_accounts', 'oauth_tokens', 'media_assets',
                           'posts', 'post_targets', 'scheduled_jobs', 'post_templates'] loop
    execute format('create trigger touch_updated_at before update on scc.%I for each row execute function scc.touch_updated_at()', t);
  end loop;

  foreach t in array array['users', 'user_settings', 'social_accounts', 'oauth_tokens', 'oauth_states', 'media_assets',
                           'posts', 'post_targets', 'scheduled_jobs', 'publishing_logs', 'worker_heartbeats',
                           'notifications', 'analytics_snapshots', 'post_templates'] loop
    execute format('alter table scc.%I enable row level security', t);
  end loop;

  -- Read-only access to your own rows. There are deliberately no write policies, and no policy
  -- at all on oauth_tokens, oauth_states or worker_heartbeats: those are for the server alone.
  execute 'create policy own_rows on scc.users for select to authenticated using (id = (select auth.uid()))';
  foreach t in array array['user_settings', 'social_accounts', 'media_assets', 'posts', 'post_targets', 'scheduled_jobs',
                           'publishing_logs', 'notifications', 'analytics_snapshots', 'post_templates'] loop
    execute format('create policy own_rows on scc.%I for select to authenticated using (user_id = (select auth.uid()))', t);
  end loop;
end $$;
