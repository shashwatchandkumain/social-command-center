import type { MediaDto, Platform } from '@scc/shared';
import { Camera, Images, Trash2, Upload as UploadIcon } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button.tsx';
import { Dialog } from '@/components/ui/overlays.tsx';
import { uploadLine } from '@/components/upload-tray.tsx';
import { cn } from '@/lib/cn.ts';
import { duration } from '@/lib/format.ts';
import { captureFrame } from '@/lib/media-file.ts';
import { fileProblem, startUpload, useUploads } from '@/lib/uploads.ts';
import { MediaPicker } from './media-picker.tsx';

export function CoverField(props: { platform: Platform; cover: MediaDto | null; video: MediaDto | null; onChange: (m: MediaDto | null) => void; hint: string; error?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [library, setLibrary] = useState(false);
  const [frames, setFrames] = useState(false);
  const [uploadId, setUploadId] = useState<string | null>(null);
  const upload = useUploads((s) => s.uploads.find((u) => u.id === uploadId));
  const label = props.platform === 'youtube' ? 'Thumbnail' : 'Cover';
  const portrait = props.platform === 'instagram';
  const picture = props.cover?.posterUrl ?? props.cover?.url ?? upload?.previewUrl ?? null;

  const take = (file: File) => {
    const problem = fileProblem(file, 'image');
    if (problem) return void toast.error(problem);
    const { id, done } = startUpload(file, { kind: 'thumbnail' });
    setUploadId(id);
    done.then(
      (asset) => {
        props.onChange(asset);
        setUploadId(null);
      },
      () => undefined,
    );
  };

  return (
    <div>
      <p className="mb-1.5 text-[13px] font-medium">{label}</p>
      <div className="flex items-start gap-3">
        <div className={cn('grid shrink-0 place-items-center overflow-hidden rounded-lg border bg-raised text-faint', portrait ? 'aspect-[9/16] w-16' : 'aspect-video w-36')}>
          {picture ? <img src={picture} alt={`${label} preview`} className="size-full object-cover" /> : props.video?.posterUrl ? <img src={props.video.posterUrl} alt="" className="size-full object-cover opacity-35" /> : <Images className="size-4" />}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap gap-1.5">
            <Button size="xs" onClick={() => input.current?.click()}>
              <UploadIcon /> Upload
            </Button>
            <Button size="xs" onClick={() => setLibrary(true)}>
              <Images /> Library
            </Button>
            {props.video?.kind === 'video' && props.video.url && (
              <Button size="xs" onClick={() => setFrames(true)}>
                <Camera /> Frame from video
              </Button>
            )}
            {props.cover && (
              <Button size="xs" variant="ghost" onClick={() => props.onChange(null)}>
                <Trash2 /> Remove
              </Button>
            )}
          </div>
          <p className={cn('mt-2 text-xs', props.error || upload?.status === 'failed' ? 'text-bad' : 'text-faint')}>{upload ? uploadLine(upload) : (props.error ?? props.hint)}</p>
        </div>
      </div>
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        aria-label={`Upload ${label.toLowerCase()}`}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) take(file);
        }}
      />
      <MediaPicker open={library} onOpenChange={setLibrary} onPick={props.onChange} imagesOnly />
      {props.video?.url && <FrameDialog open={frames} onOpenChange={setFrames} video={props.video} onCapture={take} />}
    </div>
  );
}

function FrameDialog(props: { open: boolean; onOpenChange: (o: boolean) => void; video: MediaDto; onCapture: (f: File) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [at, setAt] = useState(0);
  const length = props.video.durationSeconds ?? 0;
  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title="Choose a frame"
      footer={
        <Button
          variant="primary"
          onClick={async () => {
            const file = video.current && (await captureFrame(video.current, `${props.video.fileName.replace(/\.\w+$/, '')}-cover.jpg`));
            if (!file) return void toast.error('The browser could not read this video. Check that the storage bucket allows GET requests from this site (CORS), or upload an image.');
            props.onCapture(file);
            props.onOpenChange(false);
          }}
        >
          <Camera /> Use this frame
        </Button>
      }
    >
      <video ref={video} src={props.video.url!} crossOrigin="anonymous" muted playsInline preload="auto" className="mx-auto max-h-[52dvh] rounded-lg bg-black" />
      <label className="mt-4 flex items-center gap-3 text-xs text-muted tnum">
        {duration(at)}
        <input
          type="range"
          min={0}
          max={length}
          step={0.05}
          value={at}
          aria-label="Position in the video"
          className="h-1 flex-1 accent-[var(--text)]"
          onChange={(e) => {
            const t = Number(e.target.value);
            setAt(t);
            if (video.current) video.current.currentTime = t;
          }}
        />
        {duration(length)}
      </label>
    </Dialog>
  );
}
