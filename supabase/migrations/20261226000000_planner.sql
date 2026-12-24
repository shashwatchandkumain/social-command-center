-- Planning posts that are made by hand, and seeing what is already scheduled on the platform.

-- What the user had planned, kept when the real post takes its place on the calendar. It shows plan and
-- result side by side, and lets a wrong match be undone.
alter table scc.post_targets add column plan jsonb;

-- "Published" needs evidence: an id from the platform, a link, or the user saying they posted it.
-- The app itself still never claims a post is live without the platform's word.
alter table scc.post_targets drop constraint published_needs_evidence;
alter table scc.post_targets add constraint published_needs_evidence check (
  status <> 'published'
  or (published_at is not null and published_via is not null
      and (platform_post_id is not null or published_url is not null or published_via = 'manual'))
);

-- When all earlier posts were last read, not only the newest ones.
alter table scc.social_accounts add column history_read_at timestamptz;
