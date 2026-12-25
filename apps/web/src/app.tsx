import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { createBrowserRouter, Navigate, Outlet, RouterProvider, useLocation, useRouteError } from 'react-router';
import { Shell } from './components/shell.tsx';
import { Button } from './components/ui/button.tsx';
import { Empty, LoadError } from './components/ui/misc.tsx';
import { ApiError } from './lib/api.ts';
import { page } from './lib/page.tsx';
import { useMe } from './lib/queries.ts';
import { SetupScreen } from './pages/setup-screen.tsx';

const AuthPage = lazy(() => import('./pages/auth.tsx').then((m) => ({ default: m.AuthPage })));
const AuthCallback = lazy(() => import('./pages/callbacks.tsx').then((m) => ({ default: m.AuthCallback })));
const OAuthCallback = lazy(() => import('./pages/callbacks.tsx').then((m) => ({ default: m.OAuthCallback })));
const CalendarPage = page(() => import('./pages/calendar.tsx'));
const Ideas = page(() => import('./pages/ideas.tsx'));
const Posts = page(() => import('./pages/posts.tsx'));
const Compose = page(() => import('./pages/compose.tsx'));
const Bulk = page(() => import('./pages/bulk.tsx'));
const Queue = page(() => import('./pages/queue.tsx'));
const Drafts = page(() => import('./pages/drafts.tsx'));
const Media = page(() => import('./pages/media.tsx'));
const Analytics = page(() => import('./pages/analytics.tsx'));
const Accounts = page(() => import('./pages/accounts.tsx'));
const Channel = page(() => import('./pages/channel.tsx'));
const Privacy = page(() => import('./pages/privacy.tsx'));
const SettingsPage = page(() => import('./pages/settings.tsx'));

/** Fetches the code of the page being opened before the first drawing. If that takes long, the loading sign shows after all. */
export function firstPage(path = window.location.pathname): Promise<unknown> {
  const load = path === '/' ? CalendarPage.load : path === '/posts' ? Posts.load : path === '/analytics' ? Analytics.load : path === '/ideas' ? Ideas.load : path.startsWith('/channels/') ? Channel.load : null;
  return Promise.race([load?.().catch(() => undefined), new Promise((done) => setTimeout(done, load ? 1_500 : 0))]);
}

/** Once the first page is up, the ones in the menu are fetched too, so that opening them does not wait. */
function useLoadAhead(ready: boolean) {
  useEffect(() => {
    if (!ready) return;
    const timer = setTimeout(() => [CalendarPage.load, Posts.load, Analytics.load, Channel.load, Ideas.load].forEach((load) => void load().catch(() => undefined)), 2_000);
    return () => clearTimeout(timer);
  }, [ready]);
}

/** Every page behind this needs a session. The server checks again on every request. */
function Protected() {
  const { data, error, refetch } = useMe();
  const location = useLocation();
  useLoadAhead(Boolean(data));
  if (error instanceof ApiError && error.code === 'setup_required') return <SetupScreen details={error.details} retry={() => void refetch()} />;
  if (error instanceof ApiError && error.status === 401) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  if (data) return <Shell me={data} />;
  if (error) return <Centered><LoadError error={error} retry={() => void refetch()} /></Centered>;
  return <Splash />;
}

export const Centered = ({ children }: { children: ReactNode }) => <div className="grid min-h-dvh place-items-center p-4">{children}</div>;
const Splash = () => (
  <Centered>
    <div className="size-5 animate-spin rounded-full border-2 border-line-strong border-t-text" role="status" aria-label="Loading" />
  </Centered>
);

function CrashPage() {
  const error = useRouteError();
  // After an update, an open tab may ask for page files that no longer exist.
  const outdated = error instanceof Error && /dynamically imported module|Importing a module script/i.test(error.message);
  return (
    <Centered>
      <Empty
        icon={<span className="font-semibold">!</span>}
        title={outdated ? 'The app was updated' : 'Something broke on this page'}
        action={<Button variant="primary" onClick={() => window.location.reload()}>Reload</Button>}
      >
        {outdated ? 'Reload to get the new version.' : 'Your posts are safe on the server. Reload to continue.'}
      </Empty>
    </Centered>
  );
}
const NotFound = () => (
  <Empty icon={<span className="font-mono text-xs">404</span>} title="There is no page here" action={<Button asChild><a href="/">Go to Calendar</a></Button>} />
);

/** Keeps old bookmarks working. */
function Moved({ to, add = '' }: { to: string; add?: string }) {
  const { search } = useLocation();
  return <Navigate replace to={`${to}${search || (add && '?')}${search && add ? '&' : ''}${add}`} />;
}

const router = createBrowserRouter([
  {
    element: (
      <Suspense fallback={<Splash />}>
        <Outlet />
      </Suspense>
    ),
    errorElement: <CrashPage />,
    children: [
      { path: '/login', element: <AuthPage key="in" mode="sign-in" /> },
      { path: '/signup', element: <AuthPage key="up" mode="sign-up" /> },
      { path: '/forgot-password', element: <AuthPage key="forgot" mode="recover" /> },
      { path: '/reset-password', element: <AuthPage key="reset" mode="reset" /> },
      { path: '/privacy', element: <Privacy /> },
      { path: '/auth/callback', element: <AuthCallback /> },
      { path: '/oauth/:platform/callback', element: <OAuthCallback /> },
      {
        element: <Protected />,
        children: [
          { index: true, element: <CalendarPage /> },
          { path: 'calendar', element: <Moved to="/" /> },
          { path: 'posts', element: <Posts /> },
          { path: 'ideas', element: <Ideas /> },
          { path: 'compose', element: <Compose key="new" /> },
          { path: 'compose/:postId', element: <Compose /> },
          { path: 'bulk', element: <Bulk /> },
          { path: 'queue', element: <Queue /> },
          { path: 'published', element: <Moved to="/posts" add="status=published" /> },
          { path: 'drafts', element: <Drafts /> },
          { path: 'media', element: <Media /> },
          { path: 'analytics', element: <Analytics /> },
          { path: 'accounts', element: <Accounts /> },
          { path: 'channels/:id', element: <Channel /> },
          { path: 'settings', element: <SettingsPage /> },
          { path: '*', element: <NotFound /> },
        ],
      },
    ],
  },
]);

export const App = () => <RouterProvider router={router} />;
