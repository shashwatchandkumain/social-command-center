import type { AccountDto, IdeaDto, UploadState } from '@scc/shared';
import { CalendarPlus, Pencil } from 'lucide-react';
import { AccountAvatar } from '@/components/platform.tsx';
import { Button } from '@/components/ui/button.tsx';
import { Segmented } from '@/components/ui/fields.tsx';
import { Dialog } from '@/components/ui/overlays.tsx';
import { usePlan } from '@/features/plan/open.tsx';
import { useOpenPost } from '@/features/posts/sheet-link.ts';
import { duration, useDates } from '@/lib/format.ts';
import { CopyTexts } from './copy-texts.tsx';
import { useSaveIdea } from './data.ts';
import { leftOn, meantFor } from './lists.ts';
import { textsFor, type Text } from './texts.ts';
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
  const left = leftOn(v, accounts.map((a) => a.id));
  const facts = [v.part ? `${v.series}, part ${v.part}` : v.series, STAGE_NAME[v.stage], d.seconds && duration(d.seconds), d.version].filter(Boolean).join(' · ');
  const meant = meantFor(v).map((u) => accounts.find((a) => a.id === u.accountId)?.platform);
  const texts = [...(['youtube', 'instagram'] as const).flatMap((p) => (meant.includes(p) || !meant.length ? textsFor({ ...v, notes: '' }, p) : [])).filter(([label, text]) => label !== 'Title' || text !== v.title || d.youtubeTitle), ...(d.script ? [['Script', d.script] as Text] : []), ...(v.notes ? [['Notes', v.notes] as Text] : [])];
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
                plan({ videoId: v.id, accounts: v.series || v.channel ? left : [] });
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
              <Segmented size="sm" label={`State on ${a.label}`} value={u.state} onChange={(state) => save.say([v], [a], state)} options={STATES} className="max-sm:flex max-sm:w-full" />
            </li>
          );
        })}
      </ul>
      <div className="mt-5">
        {texts.length ? <CopyTexts texts={texts} /> : <p className="text-[13px] text-muted">No title, description or caption saved yet. Add them with Edit.</p>}
      </div>
    </Dialog>
  );
}
