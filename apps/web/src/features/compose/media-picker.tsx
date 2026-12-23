import type { MediaDto } from '@scc/shared';
import { Images, Search } from 'lucide-react';
import { useState } from 'react';
import { Input, Segmented } from '@/components/ui/fields.tsx';
import { Empty, LoadError, Skeleton } from '@/components/ui/misc.tsx';
import { Dialog } from '@/components/ui/overlays.tsx';
import { Picture } from '@/features/posts/thumb.tsx';
import { bytes, duration } from '@/lib/format.ts';
import { useMedia } from '@/lib/queries.ts';

export function MediaPicker(props: { open: boolean; onOpenChange: (o: boolean) => void; onPick: (m: MediaDto) => void; imagesOnly?: boolean }) {
  const [kind, setKind] = useState<'video' | 'image' | 'thumbnail'>(props.imagesOnly ? 'thumbnail' : 'video');
  const [search, setSearch] = useState('');
  const { data, error, refetch } = useMedia({ kind, search, limit: 100 }, props.open);
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange} title="Choose from your library" className="sm:w-[min(820px,calc(100vw-32px))]">
      <div className="mb-4 flex flex-wrap gap-2">
        <Segmented
          label="Type"
          value={kind}
          onChange={setKind}
          options={[...(props.imagesOnly ? [] : [{ value: 'video' as const, label: 'Videos' }]), { value: 'image', label: 'Images' }, { value: 'thumbnail', label: 'Thumbnails' }]}
        />
        <div className="relative min-w-40 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-faint" />
          <Input type="search" aria-label="Search files" placeholder="File name" className="pl-8" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
      </div>
      <div className="min-h-64">
        {error ? (
          <LoadError error={error} retry={() => void refetch()} />
        ) : !data ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="aspect-video" />)}</div>
        ) : data.items.length ? (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {data.items.map((m) => (
              <li key={m.id}>
                <button
                  className="group block w-full overflow-hidden rounded-lg border bg-raised text-left transition-colors hover:border-faint"
                  onClick={() => {
                    props.onPick(m);
                    props.onOpenChange(false);
                  }}
                >
                  <span className="relative block aspect-video bg-hover">
                    <Picture url={m.posterUrl} kind={m.kind === 'video' ? 'video' : 'image'} className="object-contain" />
                    {m.durationSeconds !== null && <span className="absolute right-1 bottom-1 rounded-[4px] bg-black/75 px-1 font-mono text-[10px] leading-4 text-white">{duration(m.durationSeconds)}</span>}
                  </span>
                  <span className="block px-2 py-1.5">
                    <span className="block truncate text-xs">{m.fileName}</span>
                    <span className="block text-2xs text-faint">{bytes(m.sizeBytes)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <Empty icon={<Images />} title={search ? 'No files match' : 'Nothing here yet'}>
            {search ? 'Try another word.' : 'Files you upload are kept in the media library and can be reused.'}
          </Empty>
        )}
      </div>
    </Dialog>
  );
}
