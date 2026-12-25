import type { ApiErrorBody } from '@scc/shared';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** A free server that has gone to sleep needs about a minute to wake up. After that, waiting longer does not help. */
const GIVE_UP_MS = 90_000;

async function send(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
  const timeout = AbortSignal.timeout(GIVE_UP_MS);
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    if (timeout.aborted) throw new ApiError(0, 'timeout', 'The server is taking too long to answer. Try again in a moment.');
    throw new ApiError(0, 'offline', 'Could not reach the server. Check your connection and try again.');
  }
  if (!res.ok) {
    const json: unknown = await res.json().catch(() => null);
    const e = (json as ApiErrorBody | null)?.error;
    // A proxy in front of the server answers with its own page while the server is starting or down.
    throw new ApiError(res.status, e?.code ?? 'server_unavailable', e?.message ?? 'The server is not responding right now. Try again in a moment.', e?.details);
  }
  return res;
}

async function call<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const res = await send(method, path, body, signal);
  return (await res.json().catch(() => null)) as T;
}

/** Fetched first and saved after, so a problem is shown here instead of becoming a broken file. */
export async function download(path: string): Promise<string> {
  const res = await send('GET', path);
  const name = /filename="?([^";]+)/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'download';
  const url = URL.createObjectURL(await res.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return name;
}

export const api = {
  get: <T>(path: string, signal?: AbortSignal) => call<T>('GET', path, undefined, signal),
  post: <T = { ok: true }>(path: string, body: unknown = {}, signal?: AbortSignal) => call<T>('POST', path, body, signal),
  put: <T>(path: string, body: unknown) => call<T>('PUT', path, body),
  patch: <T>(path: string, body: unknown) => call<T>('PATCH', path, body),
  del: <T = { ok: true }>(path: string, body?: unknown) => call<T>('DELETE', path, body),
};

export const messageOf = (err: unknown): string => (err instanceof Error ? err.message : 'Something went wrong. Try again.');

export function toQuery(params: Record<string, string | number | string[] | undefined | null>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) continue;
    q.set(k, Array.isArray(v) ? v.join(',') : String(v));
  }
  const s = q.toString();
  return s ? `?${s}` : '';
}
