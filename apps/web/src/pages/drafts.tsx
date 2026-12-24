import type { PostDto } from '@scc/shared';
import { CopyPlus, FileText, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { AccountAvatar } from '@/components/platform.tsx';
import { Button } from '@/components/ui/button.tsx';
import { Card, Empty, LoadError, PageHeader, Skeleton } from '@/components/ui/misc.tsx';
import { Confirm, Tip } from '@/components/ui/overlays.tsx';
import { useDuplicate } from '@/features/posts/actions.tsx';
import { Picture } from '@/features/posts/thumb.tsx';
import { api } from '@/lib/api.ts';
import { ago, plural, useDates } from '@/lib/format.ts';
import { useAction, useDrafts } from '@/lib/queries.ts';

const nameOf = (p: PostDto) => p.title || p.targets.find((t) => t.title)?.title || p.media?.fileName || 'Untitled draft';

export default function Drafts() {
  const { data, error, refetch } = useDrafts();
  const [removing, setRemoving] = useState<PostDto | null>(null);
  const [confirm, setConfirm] = useState(false);
  const duplicate = useDuplicate();
  const dates = useDates();
  const remove = useAction((p: PostDto) => api.del(`/posts/${p.id}`), { success: 'Draft deleted.' });

  return (
    <>
      <PageHeader
        title="Drafts"
        sub={data ? `${plural(data.length, 'draft')} saved` : ' '}
        actions={
          <Button asChild variant="primary">
            <Link to="/compose">
              <Plus /> Create post
            </Link>
          </Button>
        }
      />
      {error && !data ? (
        <Card>
          <LoadError error={error} retry={() => void refetch()} />
        </Card>
      ) : !data ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-32 rounded-xl" />)}</div>
      ) : !data.length ? (
        <Card>
          <Empty
            icon={<FileText />}
            title="No drafts"
            action={
              <Button asChild variant="primary">
                <Link to="/compose">Start a post</Link>
              </Button>
            }
          >
            Save unfinished posts and come back to them from any device.
          </Empty>
        </Card>
      ) : (
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {data.map((p) => {
            const planned = p.targets.map((t) => t.scheduledAt).find((v) => v && Date.parse(v) > Date.now());
            return (
              <li key={p.id} className="relative flex gap-3.5 rounded-xl border bg-surface p-3.5 transition-colors hover:border-line-strong">
                <span className="h-24 w-20 shrink-0 overflow-hidden rounded-lg border bg-raised">
                  <Picture url={p.media?.posterUrl ?? null} kind={p.media?.kind ?? null} />
                </span>
                <div className="flex min-w-0 flex-1 flex-col">
                  <Link to={`/compose/${p.id}`} className="line-clamp-2 text-[13px] leading-snug font-medium after:absolute after:inset-0">
                    {nameOf(p)}
                  </Link>
                  <p className="mt-1 text-xs text-faint">
                    {planned ? `Planned for ${dates.day(planned)}, ${dates.time(planned)}` : p.media ? 'No time set' : 'No file yet'}
                    <br />
                    Edited {ago(p.updatedAt)}
                  </p>
                  <div className="mt-auto flex items-center gap-3 pt-2">
                    <span className="flex gap-2">
                      {p.targets.map((t) => (
                        <AccountAvatar key={t.id} size={22} account={{ platform: t.platform, slot: t.accountSlot, label: t.accountLabel, avatarUrl: t.accountAvatarUrl }} />
                      ))}
                    </span>
                    <span className="relative z-10 ml-auto flex">
                      <Tip label="Edit">
                        <Button asChild variant="ghost" size="iconSm">
                          <Link to={`/compose/${p.id}`} aria-label={`Edit ${nameOf(p)}`}>
                            <Pencil />
                          </Link>
                        </Button>
                      </Tip>
                      <Tip label="Duplicate">
                        <Button variant="ghost" size="iconSm" aria-label={`Duplicate ${nameOf(p)}`} onClick={() => duplicate.mutate(p.id)}>
                          <CopyPlus />
                        </Button>
                      </Tip>
                      <Tip label="Delete">
                        <Button
                          variant="ghost"
                          size="iconSm"
                          aria-label={`Delete ${nameOf(p)}`}
                          onClick={() => {
                            setRemoving(p);
                            setConfirm(true);
                          }}
                        >
                          <Trash2 />
                        </Button>
                      </Tip>
                    </span>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <Confirm
        open={confirm}
        onOpenChange={setConfirm}
        title="Delete this draft?"
        body={removing && <>“{nameOf(removing)}” and its text are removed. The file stays in your media library. This cannot be undone.</>}
        action="Delete draft"
        danger
        onConfirm={() => removing && remove.mutateAsync(removing)}
      />
    </>
  );
}
