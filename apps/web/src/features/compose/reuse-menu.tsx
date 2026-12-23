import type { Platform, TemplateDto } from '@scc/shared';
import { BookmarkPlus, History, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button.tsx';
import { Input, Segmented } from '@/components/ui/fields.tsx';
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from '@/components/ui/overlays.tsx';
import { PlatformIcon } from '@/components/platform.tsx';
import { api, messageOf } from '@/lib/api.ts';
import { queryClient, useRecentCaptions, useTemplates } from '@/lib/queries.ts';

export interface ReusableText {
  title: string;
  caption: string;
  tags: string[];
}

/** Bring back earlier captions and hashtags, or keep the current text as a template. */
export function ReuseMenu({ platform, current, onUse }: { platform: Platform; current: ReusableText; onUse: (t: ReusableText) => void }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'templates' | 'recent'>('recent');
  const [name, setName] = useState('');
  const { data: templates } = useTemplates();
  const { data: recent } = useRecentCaptions(open);
  const hasText = Boolean(current.title || current.caption || current.tags.length);

  const save = async () => {
    try {
      await api.post<TemplateDto>('/templates', { name: name.trim(), kind: 'post', platform, ...current });
      await queryClient.invalidateQueries({ queryKey: ['templates'] });
      setName('');
      setTab('templates');
      toast.success('Template saved.');
    } catch (err) {
      toast.error(messageOf(err));
    }
  };
  const remove = async (id: string) => {
    await api.del(`/templates/${id}`).catch((err: unknown) => toast.error(messageOf(err)));
    await queryClient.invalidateQueries({ queryKey: ['templates'] });
  };
  const list = tab === 'recent' ? recent?.map((r) => ({ id: r.targetId, head: r.accountLabel, platform: r.platform, title: r.title, caption: r.caption, tags: r.hashtags })) : templates?.map((t) => ({ id: t.id, head: t.name, platform: t.platform, title: t.title, caption: t.caption, tags: t.tags }));

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="xs">
          <History /> Reuse text
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(380px,calc(100vw-24px))] p-0">
        <div className="p-2.5">
          <Segmented className="w-full" size="sm" label="Source" value={tab} onChange={setTab} options={[{ value: 'recent', label: 'Recent captions' }, { value: 'templates', label: 'Templates' }]} />
        </div>
        <ul className="max-h-72 overflow-y-auto border-t p-1">
          {list?.map((x) => (
            <li key={x.id} className="group relative">
              <PopoverClose asChild>
                <button className="block w-full rounded-md px-2.5 py-2 text-left hover:bg-hover" onClick={() => onUse({ title: x.title, caption: x.caption, tags: x.tags })}>
                  <span className="flex items-center gap-1.5 text-xs text-faint">
                    {x.platform && <PlatformIcon platform={x.platform} className="size-3" />}
                    <span className="truncate">{x.head}</span>
                  </span>
                  <span className="mt-0.5 line-clamp-2 pr-6 text-[13px] break-words">{x.caption || x.title || x.tags.map((t) => `#${t}`).join(' ')}</span>
                </button>
              </PopoverClose>
              {tab === 'templates' && (
                <Button variant="ghost" size="xs" aria-label={`Delete template ${x.head}`} className="absolute top-1.5 right-1.5 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 max-sm:opacity-100" onClick={() => void remove(x.id)}>
                  <Trash2 />
                </Button>
              )}
            </li>
          ))}
          {list && !list.length && <li className="px-3 py-8 text-center text-[13px] text-muted">{tab === 'recent' ? 'Captions you have used appear here.' : 'Save the current text below to start.'}</li>}
        </ul>
        <form
          className="flex gap-2 border-t p-2.5"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <Input className="h-8" placeholder={hasText ? 'Name this text to save it' : 'Write something first'} aria-label="Template name" value={name} onChange={(e) => setName(e.target.value)} disabled={!hasText} />
          <Button type="submit" size="sm" disabled={!hasText || !name.trim()}>
            <BookmarkPlus /> Save
          </Button>
        </form>
      </PopoverContent>
    </Popover>
  );
}
