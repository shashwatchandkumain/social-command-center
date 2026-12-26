import type { AccountDto, IdeaDto } from '@scc/shared';
import { Ban } from 'lucide-react';
import type { KeyboardEvent } from 'react';
import { Button } from '@/components/ui/button.tsx';
import { leftOn, seriesOf } from '@/features/ideas/lists.ts';
import { duration } from '@/lib/format.ts';

/** Moves between the videos with the arrow keys, starting from the field above. */
export function moveInList(e: KeyboardEvent<HTMLElement>): void {
  const by = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  const rows = [...(e.currentTarget.querySelectorAll<HTMLElement>('[data-video], input') ?? [])];
  const next = by && rows[rows.indexOf(document.activeElement as HTMLElement) + by];
  if (!next || !rows.includes(document.activeElement as HTMLElement)) return;
  e.preventDefault();
  next.focus();
}

/** The finished videos that still have to go up on the chosen accounts. */
export function VideoPicker({ videos, chosen, onPick, onSkip }: { videos: IdeaDto[]; chosen: AccountDto[]; onPick: (v: IdeaDto) => void; onSkip: (v: IdeaDto) => void }) {
  const ids = chosen.map((a) => a.id);
  return (
    <div className="mt-2 max-h-[min(340px,44dvh)] overflow-y-auto rounded-xl bg-raised pb-1.5 shadow-[inset_0_0_0_1px_var(--line)]" role="group" aria-label="Ready videos">
      {seriesOf(videos).map((s) => (
        <section key={s.name} aria-label={s.name}>
          <h3 className="sticky top-0 z-10 bg-raised px-3.5 pt-3 pb-1.5 text-xs font-semibold text-muted">
            {s.name} <span className="font-normal text-faint">{s.videos.length}</span>
          </h3>
          <ul>
            {s.videos.map((v) => {
              const left = leftOn(v, ids);
              const only = left.length < ids.length && chosen.filter((a) => left.includes(a.id)).map((a) => a.label).join(', ');
              return (
                <li key={v.id} className="group relative flex items-center gap-2.5 py-2 pr-2 pl-3.5 transition-colors focus-within:bg-hover hover:bg-hover">
                  <button type="button" data-video className="min-w-0 flex-1 text-left outline-none after:absolute after:inset-0" onClick={() => onPick(v)}>
                    <span className="block truncate text-[13px] font-medium">{v.part ? `${v.part}. ${v.title}` : v.title}</span>
                    <span className="block truncate text-xs text-faint">{only ? `Only for ${only}` : (v.details.youtubeTitle ?? v.details.caption ?? v.notes)}</span>
                  </button>
                  {ids.length > 0 && (
                    <Button size="xs" variant="ghost" className="relative z-10 max-sm:size-9 max-sm:px-0" aria-label={`${v.title}: not for ${chosen.filter((a) => left.includes(a.id)).map((a) => a.label).join(', ')}`} onClick={() => onSkip(v)}>
                      <Ban /> <span className="hidden group-focus-within:inline group-hover:inline max-sm:hidden!">{left.length > 1 ? 'Not for these' : 'Not for this channel'}</span>
                    </Button>
                  )}
                  {v.details.seconds !== undefined && <span className="w-8 shrink-0 text-right text-xs text-faint tnum">{duration(v.details.seconds)}</span>}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
