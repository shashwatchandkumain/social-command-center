import { dehydrate, hydrate, type DehydratedState, type QueryClient } from '@tanstack/react-query';

/**
 * Remembers what was last on screen, so the next visit starts with it instead of with an empty page.
 * Everything is asked for again right away, and the server still checks the session on every request.
 */
const KEY = 'scc-last-seen';
const KINDS = new Set(['me', 'accounts', 'overview', 'system', 'results', 'analytics', 'targets', 'coach', 'ideas']);
const MAX_AGE = 7 * 86_400_000;
const MAX_SIZE = 2_000_000;

export function restore(client: QueryClient): void {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { build: string; at: number; state: DehydratedState } | null;
    if (!saved) return;
    // Another version may expect other fields.
    if (saved.build !== __BUILD__ || Date.now() - saved.at > MAX_AGE) return forget();
    for (const q of saved.state.queries) q.state.dataUpdatedAt = 1;
    hydrate(client, saved.state);
  } catch {
    forget();
  }
}

export function remember(client: QueryClient): void {
  const me = client.getQueryState(['me']);
  // Signed out, or no longer let in.
  if (!me?.data || me.error) return forget();
  const state = dehydrate(client, { shouldDehydrateQuery: (q) => q.state.status === 'success' && KINDS.has(String(q.queryKey[0])), shouldDehydrateMutation: () => false });
  const text = JSON.stringify({ build: __BUILD__, at: Date.now(), state });
  try {
    if (text.length <= MAX_SIZE) localStorage.setItem(KEY, text);
  } catch {
    forget();
  }
}

export function forget(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Storage is blocked, so nothing was kept either.
  }
}

/** Phones often end a page without closing it, so hiding it counts as leaving. */
export function rememberOnLeave(client: QueryClient): void {
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && remember(client));
  window.addEventListener('pagehide', () => remember(client));
}
