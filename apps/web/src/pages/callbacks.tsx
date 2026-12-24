import type { AccountStatus } from '@scc/shared';
import { PLATFORM_NAME, type Platform } from '@scc/shared';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button.tsx';
import { Notice } from '@/components/ui/misc.tsx';
import { api, ApiError, messageOf } from '@/lib/api.ts';
import { queryClient } from '@/lib/queries.ts';
import { AuthFrame } from './auth.tsx';

const Working = ({ text }: { text: string }) => (
  <p className="flex items-center gap-3 text-[13px] text-muted" role="status">
    <span className="size-4 animate-spin rounded-full border-2 border-line-strong border-t-text" />
    {text}
  </p>
);

/** Google and Instagram send the browser back here. The one-time code goes to the server, which holds the secrets. */
export function OAuthCallback() {
  const { platform } = useParams() as { platform: Platform };
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);
  const name = PLATFORM_NAME[platform] ?? 'The platform';

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const [code, state, denied] = [params.get('code'), params.get('state'), params.get('error') ?? params.get('error_code')];
    // The code is single-use and short-lived, but it still has no business in the browser history.
    window.history.replaceState(null, '', window.location.pathname);
    if (denied) return setError(denied === 'access_denied' ? `You cancelled on the ${name} screen, so nothing was connected.` : `${name} answered with an error: ${params.get('error_description') ?? params.get('error_message') ?? denied}`);
    if (!code || !state) return setError('This page only works as part of connecting an account.');
    api
      .post<{ name: string; status: AccountStatus; statusReason: string | null }>(`/oauth/${platform}/complete`, { code, state })
      .then(async (r) => {
        await queryClient.invalidateQueries();
        if (r.status === 'connected') toast.success(`${r.name} is connected.`);
        else toast.warning(`${r.name} is connected, but cannot publish yet.`, { description: r.statusReason ?? undefined, duration: 12_000 });
        await navigate('/accounts', { replace: true });
      })
      .catch((err: unknown) =>
        setError(err instanceof ApiError && err.status === 401 ? 'Your session ended while you were on the other site. Sign in, then connect again.' : messageOf(err)),
      );
  }, [params, platform, navigate, name]);

  return (
    <AuthFrame>
      {error ? (
        <>
          <h1 className="mb-4 text-xl font-semibold tracking-tight">{name} was not connected</h1>
          <Notice tone="bad">{error}</Notice>
          <Button asChild variant="primary" className="mt-5">
            <Link to="/accounts">Back to Accounts</Link>
          </Button>
        </>
      ) : (
        <Working text={`Connecting ${name}…`} />
      )}
    </AuthFrame>
  );
}

/** Links in Supabase emails end here with a session in the address fragment, which servers never see. */
export function AuthCallback() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const hash = new URLSearchParams(window.location.hash.slice(1));
    window.history.replaceState(null, '', window.location.pathname);
    const [accessToken, refreshToken] = [hash.get('access_token'), hash.get('refresh_token')];
    const problem = hash.get('error_description') ?? params.get('error_description');
    if (problem || !accessToken || !refreshToken) return setError(problem ?? 'This link is incomplete or was already used.');
    api
      .post('/auth/session', { accessToken, refreshToken })
      .then(async () => {
        queryClient.clear();
        await navigate(params.get('next') === 'reset' || hash.get('type') === 'recovery' ? '/reset-password' : '/', { replace: true });
      })
      .catch((err: unknown) => setError(messageOf(err)));
  }, [navigate, params]);

  return (
    <AuthFrame>
      {error ? (
        <>
          <h1 className="mb-4 text-xl font-semibold tracking-tight">This link did not work</h1>
          <Notice tone="bad">{error}</Notice>
          <Button asChild variant="primary" className="mt-5">
            <Link to="/login">Go to sign in</Link>
          </Button>
        </>
      ) : (
        <Working text="Signing you in…" />
      )}
    </AuthFrame>
  );
}
