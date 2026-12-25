-- Ideas for posts, before they have a date.
create table scc.ideas (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references scc.users (id) on delete cascade,
  title       text not null check (title <> ''),
  notes       text not null default '',
  stage       text not null default 'idea' check (stage in ('idea', 'making', 'ready')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index ideas_user_idx on scc.ideas (user_id, updated_at desc);
create trigger touch_updated_at before update on scc.ideas for each row execute function scc.touch_updated_at();

-- Browsers and phones that asked for notifications. The address and keys come from the browser itself.
create table scc.push_devices (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references scc.users (id) on delete cascade,
  endpoint    text not null unique,
  p256dh      text not null,
  auth        text not null,
  created_at  timestamptz not null default now()
);
create index push_devices_user_idx on scc.push_devices (user_id);

-- Keys the server makes for itself, encrypted.
create table scc.server_keys (
  name        text primary key,
  value_enc   text not null,
  created_at  timestamptz not null default now()
);

-- When a notification left for the user's devices. The ones from before count as sent.
alter table scc.notifications add column pushed_at timestamptz;
update scc.notifications set pushed_at = created_at;
create index notifications_unsent_idx on scc.notifications (created_at) where pushed_at is null;

alter table scc.ideas enable row level security;
alter table scc.push_devices enable row level security;
alter table scc.server_keys enable row level security;
create policy own_rows on scc.ideas for select to authenticated using (user_id = (select auth.uid()));
