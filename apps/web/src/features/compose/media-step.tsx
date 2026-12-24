import type { MediaDto } from '@scc/shared';
import { Check, Images, RotateCcw, Trash2, Upload as UploadIcon } from 'lucide-react';
import { useRef, useState, type DragEvent } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button.tsx';
import { UploadBar, uploadLine } from '@/components/upload-tray.tsx';
import { cn } from '@/lib/cn.ts';
import { bytes, duration } from '@/lib/format.ts';
import { useSystem } from '@/lib/queries.ts';
import { fileProblem, isActive, removeUpload, retryUpload, type Upload } from '@/lib/uploads.ts';
import { MediaPicker } from './media-picker.tsx';

const ACCEPT = 'video/mp4,video/quicktime,video/webm,video/x-matroska,video/x-msvideo,video/mpeg,image/jpeg,image/png,image/webp';
const TYPE_NAME: Record<string, string> = { 'video/mp4': 'MP4', 'video/quicktime': 'MOV', 'video/webm': 'WebM', 'video/x-matroska': 'MKV', 'video/x-msvideo': 'AVI', 'video/mpeg': 'MPEG', 'image/jpeg': 'JPEG', 'image/png': 'PNG', 'image/webp': 'WebP' };

function shape(w: number, h: number): string {
  const r = w / h;
  const known: Array<[number, string]> = [[9 / 16, '9:16'], [16 / 9, '16:9'], [1, '1:1'], [4 / 5, '4:5'], [4 / 3, '4:3']];
  return known.find(([v]) => Math.abs(v - r) < 0.02)?.[1] ?? '';
}

export function MediaStep(props: { media: MediaDto | null; upload: Upload | undefined; error?: string; onFile: (f: File) => void; onPick: (m: MediaDto) => void; onRemove: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [library, setLibrary] = useState(false);
  const { data: system } = useSystem();
  const { media, upload } = props;

  const take = (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    const problem = fileProblem(file, 'any', system?.storage.maxUploadBytes);
    if (problem) return void toast.error(problem);
    if (files.length > 1) toast.info('Using the first file. To schedule many at once, use Bulk schedule.');
    props.onFile(file);
  };
  const drop = {
    onDragOver: (e: DragEvent) => {
      e.preventDefault();
      setOver(true);
    },
    onDragLeave: () => setOver(false),
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      setOver(false);
      take(e.dataTransfer.files);
    },
  };
  const picker = (
    <>
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        className="hidden"
        aria-label="Upload a video or image"
        onChange={(e) => {
          take(e.target.files);
          e.target.value = '';
        }}
      />
      <MediaPicker open={library} onOpenChange={setLibrary} onPick={props.onPick} />
    </>
  );

  if (!media && !upload)
    return (
      <div {...drop}>
        <div className={cn('flex flex-col items-center rounded-xl border border-dashed px-6 py-9 text-center transition-colors', over ? 'border-focus bg-info-soft' : props.error ? 'border-bad' : 'border-line-strong')}>
          <UploadIcon className="size-5 text-faint" />
          <p className="mt-3 text-[13px] font-medium">Drop a video or image here</p>
          <p className="mt-1 text-xs text-faint">MP4, MOV, WebM, MKV, JPEG, PNG{system ? `, up to ${bytes(system.storage.maxUploadBytes)}` : ''}. Large files continue after interruptions.</p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <Button variant="primary" size="sm" onClick={() => input.current?.click()} disabled={system && !system.storage.configured}>
              Choose file
            </Button>
            <Button size="sm" onClick={() => setLibrary(true)}>
              <Images /> Browse library
            </Button>
          </div>
          {system && !system.storage.configured && <p className="mt-3 text-xs text-bad">File storage is not set up yet. See Settings, then System status.</p>}
        </div>
        {props.error && <p role="alert" className="mt-1.5 text-xs text-bad">{props.error}</p>}
        {picker}
      </div>
    );

  const picture = media?.posterUrl ?? upload?.previewUrl ?? null;
  const facts = media
    ? [
        TYPE_NAME[media.mimeType] ?? media.mimeType,
        bytes(media.sizeBytes),
        media.durationSeconds !== null && duration(media.durationSeconds),
        media.width && media.height && `${media.width} × ${media.height}${shape(media.width, media.height) ? ` (${shape(media.width, media.height)})` : ''}`,
      ].filter(Boolean)
    : [bytes(upload!.size)];
  return (
    <div {...drop} className={cn('rounded-xl border border-transparent bg-surface p-3 transition-colors', over && 'border-focus', props.error && 'border-bad')}>
      <div className="flex gap-4">
        <div className="grid h-28 w-28 shrink-0 place-items-center overflow-hidden rounded-lg bg-black sm:w-40">
          {media?.status === 'ready' && media.kind === 'video' && media.url ? (
            <video src={media.url} poster={picture ?? undefined} controls preload="none" playsInline className="size-full object-contain" />
          ) : picture ? (
            <img src={picture} alt="" className="size-full object-contain" />
          ) : null}
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          <p className="truncate text-[13px] font-medium">{media?.fileName ?? upload?.name}</p>
          <p className="mt-0.5 text-xs text-faint">{facts.join(' · ')}</p>
          {upload && upload.status !== 'done' ? (
            <div className="mt-3">
              <UploadBar upload={upload} />
              <p className={cn('mt-1.5 text-xs', upload.status === 'failed' ? 'text-bad' : upload.status === 'waiting' ? 'text-busy' : 'text-muted')}>
                {uploadLine(upload)}
                {upload.resumed && upload.status === 'uploading' && ' · continued from before'}
              </p>
            </div>
          ) : (
            <p className="mt-2 flex items-center gap-1.5 text-xs text-good">
              <Check className="size-3.5" /> Ready{upload?.converted && ', converted to JPEG'}
            </p>
          )}
          <div className="mt-auto flex flex-wrap gap-1.5 pt-3">
            {upload?.status === 'failed' && (
              <Button size="xs" onClick={() => void retryUpload(upload.id)}>
                <RotateCcw /> Retry upload
              </Button>
            )}
            <Button size="xs" onClick={() => input.current?.click()}>
              Replace
            </Button>
            <Button size="xs" onClick={() => setLibrary(true)}>
              Library
            </Button>
            <Button
              size="xs"
              variant="ghost"
              onClick={() => {
                if (upload && (isActive(upload) || upload.status === 'failed')) removeUpload(upload.id);
                props.onRemove();
              }}
            >
              <Trash2 /> {upload && isActive(upload) ? 'Cancel upload' : 'Remove'}
            </Button>
          </div>
        </div>
      </div>
      {props.error && <p role="alert" className="mt-2 text-xs text-bad">{props.error}</p>}
      {picker}
    </div>
  );
}
