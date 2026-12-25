-- Ideas grow into a list of videos: parts of a series, their upload texts, and where each one is up.
alter table scc.ideas
  add column series  text not null default '',
  add column part    smallint check (part > 0),
  add column channel text not null default '',
  add column hidden  boolean not null default false,
  add column details jsonb not null default '{}';

-- What the user said about a video on one account. Without a row, the calendar is asked.
create table scc.idea_uploads (
  idea_id     uuid not null references scc.ideas (id) on delete cascade,
  account_id  uuid not null references scc.social_accounts (id) on delete cascade,
  user_id     uuid not null references scc.users (id) on delete cascade,
  state       text not null check (state in ('todo', 'done', 'skip')),
  changed_at  timestamptz not null default now(),
  primary key (idea_id, account_id)
);
create index idea_uploads_user_idx on scc.idea_uploads (user_id);
create index idea_uploads_account_idx on scc.idea_uploads (account_id);

alter table scc.idea_uploads enable row level security;
create policy own_rows on scc.idea_uploads for select to authenticated using (user_id = (select auth.uid()));
