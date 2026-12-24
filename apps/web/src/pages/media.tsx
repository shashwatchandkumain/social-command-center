import type { MediaDto, MediaKind } from '@scc/shared';
import { Download, Ellipsis, Images, LayoutGrid, List, Play, Plus, Search, SquarePen, Trash2, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button.tsx';
import { Input, Segmented, Select } from '@/components/ui/fields.tsx';
import { Card, Empty, LoadError, Notice, PageHeader, Skeleton } from '@/components/ui/misc.tsx';
import { Confirm, Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger, Sheet, SheetClose } from '@/components/ui/overlays.tsx';
import { Picture } from '@/features/posts/thumb.tsx';
import { api, messageOf } from '@/lib/api.ts';
import { cn } from '@/lib/cn.ts';
import { bytes, duration, plural, useDates } from '@/lib/format.ts';
import { refreshSchedule, useMedia, useSystem } from '@/lib/queries.ts';
import { fileProblem, startUpload } from '@/lib/uploads.ts';

type Tab = MediaKind | 'all';
const ACCEPT = 'video/mp4,video/quicktime,video/webm,video/x-matroska,video/x-msvideo,video/mpeg,image/jpeg,image/png,image/webp';

export default function MediaPage() {
  const [tab, setTab] = useState<Tab>('all');
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('newest');
  const [used, setUsed] = useState('all');
  const [limit, setLimit] = useState(60);
  const [over, setOver] = useState(false);
  const [open, setOpen] = useState<MediaDto | null>(null);
  const [removing, setRemoving] = useState<MediaDto | null>(null);
  const [confirm, setConfirm] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const { data: system } = useSystem();
  const { data, error, refetch, isPlaceholderData } = useMedia({ kind: tab === 'all' ? undefined : tab, search, sort, used: used === 'all' ? undefined : used, limit });
  const filtered = Boolean(search) || used !== 'all' || tab !== 'all';

  useEffect(() => {
    const t = setTimeout(() => setSearch(text), 300);
    return () => clearTimeout(t);
  }, [text]);

  const take = (files: FileList | null) => {
    for (const file of files ?? []) {
      const problem = fileProblem(file, 'any', system?.storage.maxUploadBytes);
      if (problem) toast.error(problem);
      // Under Thumbnails, an image is meant as a thumbnail. Otherwise the server decides from the file type.
      else startUpload(file, tab === 'thumbnail' && file.type.startsWith('image/') ? { kind: 'thumbnail' } : {});
    }
  };
  const remove = async (m: MediaDto) => {
    try {
      await api.del(`/media/${m.id}${m.activeCount ? '?force=true' : ''}`);
      toast.success('File deleted.');
      setOpen(null);
      await refreshSchedule();
    } catch (err) {
      toast.error(messageOf(err));
      throw err;
    }
  };
  const actions = {
    onOpen: setOpen,
    onDelete: (m: MediaDto) => {
      setRemoving(m);
      setConfirm(true);
    },
  };

  return (
    <div
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={(e) => e.currentTarget === e.target && setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        take(e.dataTransfer.files);
      }}
      className={cn('min-h-[70dvh] rounded-xl transition-shadow', over && 'ring-2 ring-focus ring-offset-8 ring-offset-bg')}
    >
      <PageHeader
        title="Media Library"
        sub={data ? `${plural(data.total, 'file')}. Drop files anywhere on this page to upload.` : ' '}
        actions={
          <Button variant="primary" onClick={() => input.current?.click()} disabled={system && !system.storage.configured}>
            <Upload /> Upload files
          </Button>
        }
      />
      {system && !system.storage.configured && (
        <Notice tone="busy" className="mb-3" action={<Button asChild size="xs"><Link to="/settings#system">System status</Link></Button>}>
          File storage is not set up on the server yet, so uploads are off.
        </Notice>
      )}
      {system?.storage.problem && (
        <Notice tone="bad" className="mb-3">
          {system.storage.problem}
        </Notice>
      )}
      <input
        ref={input}
        type="file"
        multiple
        accept={ACCEPT}
        className="hidden"
        aria-label="Upload files"
        onChange={(e) => {
          take(e.target.files);
          e.target.value = '';
        }}
      />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Segmented<Tab>
          label="File type"
          size="sm"
          value={tab}
          onChange={setTab}
          className="max-sm:w-full"
          options={[
            { value: 'all', label: 'All' },
            { value: 'video', label: 'Videos' },
            { value: 'image', label: 'Images' },
            { value: 'thumbnail', label: 'Thumbnails' },
            { value: 'other', label: 'Other' },
          ]}
        />
        <div className="relative min-w-40 flex-1 sm:max-w-60">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-faint" />
          <Input type="search" aria-label="Search files" placeholder="File name" className="h-8 pl-8" value={text} onChange={(e) => setText(e.target.value)} />
        </div>
        <Select size="sm" className="w-auto min-w-28" aria-label="Usage" value={used} onChange={setUsed} options={[{ value: 'all', label: 'Used or not' }, { value: 'used', label: 'Used' }, { value: 'unused', label: 'Unused' }]} />
        <Select size="sm" className="w-auto min-w-28" aria-label="Sort by" value={sort} onChange={setSort} options={[{ value: 'newest', label: 'Newest' }, { value: 'oldest', label: 'Oldest' }, { value: 'name', label: 'Name' }, { value: 'largest', label: 'Largest' }]} />
        <Segmented className="ml-auto" label="Layout" size="sm" value={view} onChange={setView} options={[{ value: 'grid', label: <LayoutGrid />, title: 'Grid' }, { value: 'list', label: <List />, title: 'List' }]} />
      </div>

      <div className={cn('transition-opacity', isPlaceholderData && 'opacity-60')}>
        {error && !data ? (
          <Card>
            <LoadError error={error} retry={() => void refetch()} />
          </Card>
        ) : !data ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">{Array.from({ length: 10 }, (_, i) => <Skeleton key={i} className="aspect-[4/3] rounded-xl" />)}</div>
        ) : !data.items.length ? (
          <Card>
            <Empty icon={<Images />} title={filtered ? 'No files match' : 'Your library is empty'} action={!filtered && <Button variant="primary" onClick={() => input.current?.click()}><Plus /> Upload files</Button>}>
              {filtered ? 'Try another type or word.' : 'Videos, images and thumbnails you upload stay here, ready to use in any post.'}
            </Empty>
          </Card>
        ) : view === 'grid' ? (
          <Grid items={data.items} {...actions} />
        ) : (
          <Table items={data.items} {...actions} />
        )}
      </div>
      {data && data.total > data.items.length && limit < 200 && (
        <div className="mt-4 text-center">
          <Button onClick={() => setLimit((l) => Math.min(200, l + 60))}>Show more</Button>
        </div>
      )}

      <Details item={open} onClose={() => setOpen(null)} onDelete={actions.onDelete} />
      <Confirm
        open={confirm}
        onOpenChange={setConfirm}
        title={removing?.activeCount ? 'Scheduled posts use this file' : 'Delete this file?'}
        body={
          removing &&
          (removing.activeCount ? (
            <>
              {plural(removing.activeCount, 'scheduled post')} {removing.activeCount === 1 ? 'needs' : 'need'} “{removing.fileName}”. If you delete it, {removing.activeCount === 1 ? 'that post moves' : 'those posts move'} back to drafts and will not go out until you add another file.
            </>
          ) : (
            <>
              “{removing.fileName}” is removed from storage.
              {removing.usedCount > 0 && ' Posts that already went out are not affected.'} This cannot be undone.
            </>
          ))
        }
        action={removing?.activeCount ? 'Delete and move to drafts' : 'Delete file'}
        danger
        onConfirm={() => removing && remove(removing)}
      />
    </div>
  );
}

interface ListProps {
  items: MediaDto[];
  onOpen: (m: MediaDto) => void;
  onDelete: (m: MediaDto) => void;
}
const Use = ({ m }: { m: MediaDto }) => (m.activeCount ? <span className="text-info">In {plural(m.activeCount, 'scheduled post')}</span> : m.usedCount ? <span>Used in {plural(m.usedCount, 'post')}</span> : <span className="text-faint">Unused</span>);

async function download(m: MediaDto) {
  try {
    const { url } = await api.get<{ url: string }>(`/media/${m.id}/download`);
    const a = document.createElement('a');
    a.href = url;
    a.rel = 'noreferrer';
    a.click();
  } catch (err) {
    toast.error(messageOf(err));
  }
}

function FileMenu({ m, onDelete, className }: { m: MediaDto; onDelete: ListProps['onDelete']; className?: string }) {
  return (
    <Menu>
      <MenuTrigger asChild>
        <Button variant="ghost" size="iconSm" aria-label={`Actions for ${m.fileName}`} className={className}>
          <Ellipsis />
        </Button>
      </MenuTrigger>
      <MenuContent>
        {m.kind !== 'thumbnail' && (
          <MenuItem asChild>
            <Link to={`/compose?media=${m.id}`}>
              <SquarePen /> Create a post
            </Link>
          </MenuItem>
        )}
        <MenuItem onSelect={() => void download(m)}>
          <Download /> Download
        </MenuItem>
        <MenuSeparator />
        <MenuItem danger onSelect={() => onDelete(m)}>
          <Trash2 /> Delete
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}

function Grid({ items, onOpen, onDelete }: ListProps) {
  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">
      {items.map((m) => (
        <li key={m.id} className="group relative overflow-hidden rounded-xl border bg-surface transition-colors hover:border-line-strong">
          <div className="relative aspect-video border-b bg-raised">
            <Picture url={m.posterUrl} kind={m.kind === 'video' ? 'video' : 'image'} className="object-contain" />
            {m.kind === 'video' && (
              <span className="absolute inset-0 grid place-items-center opacity-0 transition-opacity group-hover:opacity-100">
                <span className="grid size-9 place-items-center rounded-full bg-black/70 text-white">
                  <Play className="size-4 fill-current" />
                </span>
              </span>
            )}
            {m.durationSeconds !== null && <span className="absolute right-1.5 bottom-1.5 rounded-[4px] bg-black/75 px-1 text-[10px] leading-4 text-white tnum">{duration(m.durationSeconds)}</span>}
          </div>
          <div className="flex items-start gap-1 p-2.5">
            <div className="min-w-0 flex-1">
              <button className="block max-w-full truncate text-left text-[13px] font-medium after:absolute after:inset-0" onClick={() => onOpen(m)}>
                {m.fileName}
              </button>
              <p className="mt-0.5 truncate text-xs text-muted">
                <span className="text-faint">{bytes(m.sizeBytes)} · </span>
                <Use m={m} />
              </p>
            </div>
            <FileMenu m={m} onDelete={onDelete} className="relative z-10 -mr-1" />
          </div>
        </li>
      ))}
    </ul>
  );
}

function Table({ items, onOpen, onDelete }: ListProps) {
  const dates = useDates();
  return (
    <Card className="overflow-hidden">
      <table className="w-full table-fixed text-[13px]">
        <thead>
          <tr className="border-b text-left text-xs text-faint [&>th]:h-9 [&>th]:font-normal">
            <th className="w-[88px] pl-4"><span className="sr-only">Preview</span></th>
            <th>Name</th>
            <th className="w-28 max-sm:hidden">Size</th>
            <th className="w-32 max-lg:hidden">Resolution</th>
            <th className="w-32 max-md:hidden">Added</th>
            <th className="w-44 max-md:hidden">Usage</th>
            <th className="w-12"><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {items.map((m) => (
            <tr key={m.id} className="hover:bg-hover/60">
              <td className="py-2 pl-4">
                <span className="block h-10 w-16 overflow-hidden rounded-md border bg-raised">
                  <Picture url={m.posterUrl} kind={m.kind === 'video' ? 'video' : 'image'} />
                </span>
              </td>
              <td className="py-2 pr-4 pl-2">
                <button className="block max-w-full truncate text-left font-medium" onClick={() => onOpen(m)}>{m.fileName}</button>
                {m.durationSeconds !== null && <span className="text-xs text-faint tnum">{duration(m.durationSeconds)}</span>}
              </td>
              <td className="text-muted tnum max-sm:hidden">{bytes(m.sizeBytes)}</td>
              <td className="text-muted tnum max-lg:hidden">{m.width ? `${m.width} × ${m.height}` : 'Unknown'}</td>
              <td className="text-muted tnum max-md:hidden">{dates.date(m.createdAt)}</td>
              <td className="text-xs text-muted max-md:hidden"><Use m={m} /></td>
              <td className="pr-2 text-right"><FileMenu m={m} onDelete={onDelete} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

function Details({ item, onClose, onDelete }: { item: MediaDto | null; onClose: () => void; onDelete: ListProps['onDelete'] }) {
  const dates = useDates();
  // Kept while the panel slides away, so it does not go blank.
  const [shown, setShown] = useState(item);
  useEffect(() => void (item && setShown(item)), [item]);
  const m = item ?? shown;
  if (!m) return null;
  const facts: Array<[string, string]> = [
    ['Type', m.mimeType],
    ['Size', bytes(m.sizeBytes)],
    ...(m.durationSeconds !== null ? ([['Length', duration(m.durationSeconds)]] as Array<[string, string]>) : []),
    ['Resolution', m.width ? `${m.width} × ${m.height}` : 'Unknown'],
    ['Added', dates.full(m.createdAt)],
  ];
  return (
    <Sheet open={item !== null} onOpenChange={(o) => !o && onClose()} title={m.fileName}>
      <div className="flex min-h-14 items-center gap-2 border-b px-5">
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">{m.fileName}</h2>
        <SheetClose asChild>
          <Button variant="ghost" size="sm">Close</Button>
        </SheetClose>
      </div>
      <div className="flex-1 overflow-y-auto p-5">
        <div className="grid max-h-[46dvh] place-items-center overflow-hidden rounded-xl border bg-black">
          {m.kind === 'video' && m.url ? <video src={m.url} poster={m.posterUrl ?? undefined} controls playsInline preload="metadata" className="max-h-[46dvh] w-full" /> : <img src={m.url ?? m.posterUrl ?? ''} alt={m.fileName} className="max-h-[46dvh] object-contain" />}
        </div>
        <dl className="mt-5 divide-y text-[13px]">
          {facts.map(([k, v]) => (
            <div key={k} className="flex justify-between gap-4 py-2">
              <dt className="text-faint">{k}</dt>
              <dd className="text-right tnum">{v}</dd>
            </div>
          ))}
          <div className="flex justify-between gap-4 py-2">
            <dt className="text-faint">Usage</dt>
            <dd><Use m={m} /></dd>
          </div>
        </dl>
      </div>
      <div className="flex gap-2 border-t px-5 py-3.5">
        {m.kind !== 'thumbnail' && (
          <Button asChild variant="primary" className="flex-1">
            <Link to={`/compose?media=${m.id}`}><SquarePen /> Create a post</Link>
          </Button>
        )}
        <Button onClick={() => void download(m)}><Download /> Download</Button>
        <Button variant="danger" size="icon" aria-label="Delete" onClick={() => onDelete(m)}><Trash2 /></Button>
      </div>
    </Sheet>
  );
}
