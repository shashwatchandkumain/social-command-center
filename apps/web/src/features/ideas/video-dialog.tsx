import type { AccountDto, IdeaDto, UploadState } from '@scc/shared';
import { CalendarPlus, Copy, Pencil } from 'lucide-react';
import { AccountAvatar } from '@/components/platform.tsx';
import { Button } from '@/components/ui/button.tsx';
import { Segmented } from '@/components/ui/fields.tsx';
import { Dialog } from '@/components/ui/overlays.tsx';
import { usePlan } from '@/features/plan/open.tsx';
import { copyText } from '@/features/posts/actions.tsx';
import { useOpenPost } from '@/features/posts/sheet-link.ts';
import { duration, useDates } from '@/lib/format.ts';
import { useSaveIdea } from './data.ts';
import { STAGE_NAME } from './videos.tsx';

const STATES: Array<{ value: UploadState; label: string }> = [
  { value: 'todo', label: 'To upload' },
  { value: 'done', label: 'Uploaded' },
  { value: 'skip', label: 'Not here' },
];

/** Everything needed while uploading one video: its texts to copy, and where it is up. */
export function VideoDialog({ video: v, accounts, onClose, onEdit }: { video: IdeaDto; accounts: AccountDto[]; onClose: () => void; onEdit: () => void }) {
  const save = useSaveIdea();
  const plan = usePlan((s) => s.open);
  const openPost = useOpenPost();
  const dates = useDates();
  const d = v.details;
  const left = v.uploads.filter((u) => u.state === 'todo' && u.post === null).map((u) => u.accountId);
  const facts = [v.part ? `${v.series}, part ${v.part}` : v.series, STAGE_NAME[v.stage], d.seconds && duration(d.seconds), d.version].filter(Boolean).join(' · ');
  const texts: Array<[string, string | undefined]> = [
    ['YouTube title', d.youtubeTitle],
    ['Backup title', d.otherTitles?.join('\n')],
    ['YouTube description', d.description],
    ['YouTube tags', d.tags],
    ['Pinned comment', d.comment],
    ['Instagram caption', d.caption],
    ['Script', d.script],
    ['Notes', v.notes],
  ];
  return (
    <Dialog
      open
      onOpenChange={onClose}
      title={v.title}
      description={facts}
      className="sm:w-[min(620px,calc(100vw-32px))]"
      footer={
        <>
          <Button
            variant="ghost"
            className="sm:mr-auto"
            onClick={() => {
              onClose();
              onEdit();
            }}
          >
            <Pencil /> Edit
          </Button>
          {left.length > 0 && (
            <Button
              variant="primary"
              onClick={() => {
                onClose();
                plan({ title: d.youtubeTitle ?? v.title, accounts: left });
              }}
            >
              <CalendarPlus /> Plan
            </Button>
          )}
        </>
      }
    >
      <ul className="divide-y">
        {accounts.map((a) => {
          const u = v.uploads.find((x) => x.accountId === a.id);
          if (!u) return null;
          return (
            <li key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5 first:pt-0">
              <AccountAvatar account={a} size={28} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium">{a.label}</span>
                {u.post && u.state !== 'skip' && (
                  <button className="text-xs text-faint underline decoration-line-strong underline-offset-2 hover:text-text" onClick={() => openPost(u.post!.id)}>
                    {{ published: 'Uploaded', scheduled: 'Scheduled', planned: 'Planned' }[u.post.kind]}, {dates.day(u.post.at)}
                  </button>
                )}
              </span>
              <Segmented size="sm" label={`State on ${a.label}`} value={u.state} onChange={(state) => save.mark({ ids: [v.id], accountId: a.id, state })} options={STATES} className="max-sm:flex max-sm:w-full" />
            </li>
          );
        })}
      </ul>
      <div className="mt-5 space-y-5">
        {texts.map(
          ([label, text]) =>
            text && (
              <section key={label} aria-label={label}>
                <header className="mb-1.5 flex items-center justify-between">
                  <h3 className="text-[13px] font-medium">{label}</h3>
                  <Button size="xs" variant="ghost" aria-label={`Copy ${label}`} onClick={() => void copyText(text, label)}>
                    <Copy /> Copy
                  </Button>
                </header>
                <p className="max-h-44 overflow-y-auto rounded-lg bg-fill px-3 py-2.5 text-[13px] leading-relaxed break-words whitespace-pre-line text-muted">{text}</p>
              </section>
            ),
        )}
      </div>
    </Dialog>
  );
}
