-- What the platform says about a post besides its numbers: { kind, seconds, tags }.
alter table scc.post_targets add column details jsonb not null default '{}'::jsonb;

-- The next sync reads every earlier post again, so that old ones get theirs too.
update scc.social_accounts set history_read_at = null;
