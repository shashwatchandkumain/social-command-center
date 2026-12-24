import { Check, ChevronDown, RotateCcw, TriangleAlert, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router';
import { cn } from '@/lib/cn.ts';
import { bytes, duration, plural } from '@/lib/format.ts';
import { isActive, removeUpload, retryUpload, useUploads, type Upload } from '@/lib/uploads.ts';
import { Button } from './ui/button.tsx';

export const uploadLine = (u: Upload): string => {
  const left = u.speed > 0 ? Math.ceil((u.size - u.sent) / u.speed) : null;
  switch (u.status) {
    case 'preparing':
      return 'Reading file…';
    case 'uploading':
      return `${bytes(u.sent)} of ${bytes(u.size)}${u.speed ? `, ${bytes(u.speed)}/s` : ''}${left !== null && left > 2 ? `, ${duration(left)} left` : ''}`;
    case 'waiting':
      return u.error ?? 'Waiting…';
    case 'finishing':
      return 'Checking file…';
    case 'done':
      return u.converted ? 'Uploaded as JPEG' : 'Uploaded';
    case 'failed':
      return u.error ?? 'Upload failed.';
  }
};

export function UploadBar({ upload, className }: { upload: Upload; className?: string }) {
  const percent = upload.size ? Math.min(100, Math.round((upload.sent / upload.size) * 100)) : 0;
  return (
    <div className={cn('h-1 overflow-hidden rounded-full bg-hover', className)} role="progressbar" aria-label={`Uploading ${upload.name}`} aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
      <div className={cn('h-full rounded-full transition-[width] duration-300', upload.status === 'failed' ? 'bg-bad' : upload.status === 'waiting' ? 'bg-busy' : 'bg-primary')} style={{ width: `${percent}%` }} />
    </div>
  );
}

/** Follows uploads from any page. Hidden in the studio, which shows its own progress. */
export function UploadTray() {
  const { pathname } = useLocation();
  const uploads = useUploads((s) => s.uploads);
  const [open, setOpen] = useState(true);
  const active = uploads.filter(isActive).length;

  // Finished uploads tidy themselves away once everything is done.
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    clearTimeout(timer.current);
    if (uploads.length && uploads.every((u) => u.status === 'done')) timer.current = setTimeout(() => uploads.forEach((u) => removeUpload(u.id)), 8000);
  }, [uploads]);

  // The studio has already shown these as finished.
  const inStudio = pathname.startsWith('/compose') || pathname.startsWith('/bulk');
  const wasInStudio = useRef(inStudio);
  useLayoutEffect(() => {
    if (wasInStudio.current && !inStudio) for (const u of useUploads.getState().uploads) if (u.status === 'done') removeUpload(u.id);
    wasInStudio.current = inStudio;
  }, [inStudio]);

  if (!uploads.length || inStudio) return null;
  return (
    <section aria-label="Uploads" className="fixed right-4 bottom-24 z-40 w-[min(360px,calc(100vw-32px))] rounded-xl border border-line-strong bg-raised shadow-pop animate-in lg:bottom-4">
      <button className="flex h-10 w-full items-center justify-between px-3.5 text-[13px] font-medium" onClick={() => setOpen(!open)} aria-expanded={open}>
        {active ? `Uploading ${plural(active, 'file')}` : 'Uploads'}
        <ChevronDown className={cn('size-4 text-faint transition-transform', !open && 'rotate-180')} />
      </button>
      {open && (
        <ul className="max-h-64 overflow-y-auto border-t">
          {uploads.map((u) => (
            <li key={u.id} className="flex items-center gap-3 px-3.5 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px]">{u.name}</p>
                <p className={cn('mt-0.5 text-xs', u.status === 'failed' ? 'text-bad' : 'truncate text-faint tnum')}>{uploadLine(u)}</p>
                {u.status !== 'done' && <UploadBar upload={u} className="mt-1.5" />}
              </div>
              {u.status === 'done' ? (
                <Check className="size-4 text-good" />
              ) : u.status === 'failed' ? (
                <>
                  <TriangleAlert className="size-4 text-bad" />
                  <Button variant="ghost" size="iconSm" aria-label={`Retry ${u.name}`} onClick={() => void retryUpload(u.id)}>
                    <RotateCcw />
                  </Button>
                </>
              ) : null}
              <Button variant="ghost" size="iconSm" aria-label={u.status === 'done' ? `Dismiss ${u.name}` : `Cancel ${u.name}`} onClick={() => removeUpload(u.id)}>
                <X />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
