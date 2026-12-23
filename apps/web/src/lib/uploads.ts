import { UPLOAD_MIME_TYPES, type MediaDto, type MediaKind, type UploadSessionDto } from '@scc/shared';
import { create } from 'zustand';
import { api, ApiError, messageOf } from './api.ts';
import { prepareFile } from './media-file.ts';
import { queryClient } from './queries.ts';

/**
 * Uploads go straight from the browser to storage in parts, so the server never handles the bytes.
 * They live outside any page: moving around the app does not stop them. After a reload or a crash,
 * choosing the same file again continues from the parts that already arrived.
 */
export interface Upload {
  id: string;
  name: string;
  size: number;
  status: 'preparing' | 'uploading' | 'waiting' | 'finishing' | 'done' | 'failed';
  sent: number;
  /** Bytes per second over the last few seconds. */
  speed: number;
  resumed: boolean;
  converted: boolean;
  error: string | null;
  asset: MediaDto | null;
  previewUrl: string | null;
}

interface Store {
  uploads: Upload[];
  set: (id: string, patch: Partial<Upload>) => void;
}
export const useUploads = create<Store>((set) => ({
  uploads: [],
  set: (id, patch) => set((s) => ({ uploads: s.uploads.map((u) => (u.id === id ? { ...u, ...patch } : u)) })),
}));

const PARALLEL = 3;
const RETRIES = 6;
const jobs = new Map<string, { controller: AbortController; run: () => Promise<MediaDto> }>();

// ── Remembering unfinished uploads ──
type Saved = Record<string, { assetId: string; at: number }>;
const KEY = 'scc-uploads';
const fingerprint = (file: File, kind?: string) => `${file.name}|${file.size}|${file.lastModified}|${kind ?? ''}`;
const readSaved = (): Saved => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Saved;
  } catch {
    return {};
  }
};
function remember(print: string, assetId: string | null): void {
  const saved = readSaved();
  for (const [k, v] of Object.entries(saved)) if (Date.now() - v.at > 2 * 86_400_000) delete saved[k];
  if (assetId) saved[print] = { assetId, at: Date.now() };
  else delete saved[print];
  localStorage.setItem(KEY, JSON.stringify(saved));
}

export function fileProblem(file: File, accept: 'any' | 'image', maxBytes?: number): string | null {
  if (/\.hei[cf]$/i.test(file.name) || file.type.includes('heic')) return 'iPhone HEIC photos are not supported by YouTube or Instagram. Export it as JPEG first.';
  const kind = UPLOAD_MIME_TYPES[file.type];
  if (!kind) return `“${file.name}” is not a supported file. Use MP4, MOV, WebM, MKV, AVI or MPEG video, or JPEG, PNG or WebP images.`;
  if (accept === 'image' && kind !== 'image') return 'Choose an image: JPEG, PNG or WebP.';
  if (maxBytes && file.size > maxBytes) return `“${file.name}” is larger than the ${Math.round(maxBytes / 1024 ** 2).toLocaleString('en-IN')} MB limit set on the server.`;
  return null;
}

/** Starts an upload at once and returns its id. `done` settles when the file is ready to use. */
export function startUpload(file: File, options: { kind?: MediaKind } = {}): { id: string; done: Promise<MediaDto> } {
  const id = crypto.randomUUID();
  const controller = new AbortController();
  const { set } = useUploads.getState();
  useUploads.setState((s) => ({
    uploads: [
      { id, name: file.name, size: file.size, status: 'preparing', sent: 0, speed: 0, resumed: false, converted: false, error: null, asset: null, previewUrl: null },
      ...s.uploads,
    ],
  }));
  const run = async () => {
    try {
      const asset = await transfer(id, file, options.kind, controller.signal);
      set(id, { status: 'done', asset, sent: asset.sizeBytes });
      void queryClient.invalidateQueries({ queryKey: ['media'] });
      return asset;
    } catch (err) {
      if (!controller.signal.aborted) set(id, { status: 'failed', error: messageOf(err), speed: 0 });
      throw err;
    }
  };
  jobs.set(id, { controller, run });
  const done = run();
  done.catch(() => undefined);
  return { id, done };
}

export function retryUpload(id: string): Promise<MediaDto> | null {
  const job = jobs.get(id);
  if (!job) return null;
  useUploads.getState().set(id, { status: 'preparing', error: null });
  const done = job.run();
  done.catch(() => undefined);
  return done;
}

export function removeUpload(id: string): void {
  const job = jobs.get(id);
  const upload = useUploads.getState().uploads.find((u) => u.id === id);
  if (upload?.previewUrl) URL.revokeObjectURL(upload.previewUrl);
  if (upload && upload.status !== 'done') {
    job?.controller.abort();
    if (upload.asset) void api.del(`/media/${upload.asset.id}`).catch(() => undefined);
  }
  jobs.delete(id);
  useUploads.setState((s) => ({ uploads: s.uploads.filter((u) => u.id !== id) }));
}

export const isActive = (u: Upload) => ['preparing', 'uploading', 'waiting', 'finishing'].includes(u.status);

window.addEventListener('beforeunload', (e) => {
  if (useUploads.getState().uploads.some(isActive)) e.preventDefault();
});

async function transfer(id: string, original: File, kind: MediaKind | undefined, signal: AbortSignal): Promise<MediaDto> {
  const { set } = useUploads.getState();
  const { file, poster, durationSeconds, width, height, converted } = await prepareFile(original);
  const previewUrl = poster ? URL.createObjectURL(poster) : null;
  set(id, { previewUrl, size: file.size, converted });

  const print = fingerprint(original, kind);
  let session: (UploadSessionDto & { posterUploadUrl?: string }) | null = null;
  const saved = readSaved()[print];
  if (saved) {
    session = await api.get<UploadSessionDto>(`/media/${saved.assetId}/parts`, signal).catch((err: unknown) => {
      if (err instanceof ApiError && err.status >= 400 && err.status < 500) return null;
      throw err;
    });
    // A converted image can differ by a few bytes, in which case the old parts do not fit.
    if (session && session.asset.sizeBytes !== file.size) session = null;
    if (session?.uploadedParts.length) set(id, { resumed: true });
  }
  if (!session) {
    session = await api.post<UploadSessionDto & { posterUploadUrl: string }>(
      '/media/uploads',
      { fileName: file.name, mimeType: file.type, sizeBytes: file.size, kind, durationSeconds, width, height },
      signal,
    );
    remember(print, session.asset.id);
    // The preview picture is a nicety. The upload goes on without it.
    if (poster && session.posterUploadUrl) await put(session.posterUploadUrl, poster, signal, undefined, 'image/jpeg').catch(() => undefined);
  }

  const { asset, partSize, partCount } = session;
  set(id, { asset, status: 'uploading' });
  const have = new Set(session.uploadedParts);
  const partBytes = (n: number) => Math.min(partSize, file.size - (n - 1) * partSize);
  const loaded = new Map<number, number>([...have].map((n) => [n, partBytes(n)]));
  const samples: Array<[number, number]> = [];
  const report = () => {
    const sent = [...loaded.values()].reduce((a, b) => a + b, 0);
    const now = performance.now();
    samples.push([now, sent]);
    while (samples.length > 2 && now - samples[0]![0] > 4000) samples.shift();
    const [t0, s0] = samples[0]!;
    set(id, { sent, speed: now > t0 ? Math.max(0, ((sent - s0) / (now - t0)) * 1000) : 0 });
  };
  report();

  const queue = Array.from({ length: partCount }, (_, i) => i + 1).filter((n) => !have.has(n));
  const worker = async () => {
    for (let n = queue.shift(); n !== undefined; n = queue.shift()) {
      const part = n;
      const body = file.slice((part - 1) * partSize, part * partSize);
      for (let attempt = 1; ; attempt++) {
        try {
          const urls = await api.post<Record<number, string>>(`/media/${asset.id}/parts`, { partNumbers: [part] }, signal);
          await put(urls[part]!, body, signal, (sent) => {
            loaded.set(part, sent);
            report();
          });
          loaded.set(part, body.size);
          report();
          set(id, { status: 'uploading', error: null });
          break;
        } catch (err) {
          if (signal.aborted || attempt > RETRIES || (err instanceof ApiError && err.status >= 400 && err.status < 500)) throw err;
          loaded.set(part, 0);
          set(id, { status: 'waiting', speed: 0, error: navigator.onLine ? 'Upload interrupted. Retrying…' : 'You are offline. The upload continues when you are back.' });
          await pause(attempt, signal);
        }
      }
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));

  set(id, { status: 'finishing', speed: 0 });
  const ready = await api.post<MediaDto>(`/media/${asset.id}/complete`, {}, signal);
  remember(print, null);
  return ready;
}

/** Waits a little longer each time, or until the connection returns. */
function pause(attempt: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = navigator.onLine ? setTimeout(finish, Math.min(20_000, 1000 * 2 ** (attempt - 1))) : undefined;
    function finish() {
      clearTimeout(timer);
      window.removeEventListener('online', finish);
      resolve();
    }
    window.addEventListener('online', finish);
    signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
  });
}

function put(url: string, body: Blob, signal: AbortSignal, onProgress?: (sent: number) => void, type?: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    if (type) xhr.setRequestHeader('content-type', type);
    xhr.upload.onprogress = (e) => onProgress?.(e.loaded);
    xhr.onload = () =>
      xhr.status < 300 ? resolve() : reject(new Error(xhr.status === 403 ? 'Storage refused the upload. Check the storage keys and the bucket’s CORS rules.' : `Storage answered with an error (${xhr.status}).`));
    xhr.onerror = () => reject(new Error('The connection to storage failed. If this keeps happening, check the bucket’s CORS rules.'));
    signal.addEventListener('abort', () => (xhr.abort(), reject(new DOMException('Aborted', 'AbortError'))), { once: true });
    xhr.send(body);
  });
}
