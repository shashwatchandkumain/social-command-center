-- A plan remembers which video it is for, so its texts are at hand and the video ticks itself off.
alter table scc.posts add column idea_id uuid references scc.ideas (id) on delete set null;
create index posts_idea_idx on scc.posts (idea_id) where idea_id is not null;
