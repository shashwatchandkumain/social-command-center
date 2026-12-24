-- How published posts perform.

-- YouTube hands out thumbnail impressions as one file per day. Keeping the days apart lets a corrected
-- file replace its day, and shows when a day is missing.
create table scc.reach_reports (
  account_id         uuid not null references scc.social_accounts (id) on delete cascade,
  user_id            uuid not null references scc.users (id) on delete cascade,
  metric_date        date not null,
  videos             jsonb not null,  -- { video id: impressions }
  report_created_at  timestamptz not null,
  primary key (account_id, metric_date)
);
create index reach_reports_user_idx on scc.reach_reports (user_id);
alter table scc.reach_reports enable row level security;
create policy own_rows on scc.reach_reports for select to authenticated using (user_id = (select auth.uid()));

-- Daily YouTube rows now hold the net change in subscribers. The next sync reads the past year again.
delete from scc.analytics_snapshots s using scc.social_accounts a
where a.id = s.account_id and a.platform = 'youtube' and s.target_id is null;
