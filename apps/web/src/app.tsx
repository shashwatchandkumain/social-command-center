import { lazy, Suspense, type ReactNode } from 'react';
import { createBrowserRouter, Navigate, Outlet, RouterProvider, useLocation, useRouteError } from 'react-router';
import { Shell } from './components/shell.tsx';
import { Button } from './components/ui/button.tsx';
import { Empty, LoadError } from './components/ui/misc.tsx';
import { ApiError } from './lib/api.ts';
import { useMe } from './lib/queries.ts';
import { AuthPage } from './pages/auth.tsx';
import { AuthCallback, OAuthCallback } from './pages/callbacks.tsx';
import { SetupScreen } from './pages/setup-screen.tsx';

const loadCalendar = () => import('./pages/calendar.tsx');
const CalendarPage = lazy(loadCalendar);
// The page people open the site on should not wait for the sign-in check before it starts loading.
if (window.location.pathname === '/') void loadCalendar().catch(() => undefined);
const Posts = lazy(() => import('./pages/posts.tsx'));
const Compose = lazy(() => import('./pages/compose.tsx'));
const Bulk = lazy(() => import('./pages/bulk.tsx'));
const Queue = lazy(() => import('./pages/queue.tsx'));
const Drafts = lazy(() => import('./pages/drafts.tsx'));
const Media = lazy(() => import('./pages/media.tsx'));
const Analytics = lazy(() => import('./pages/analytics.tsx'));
const Accounts = lazy(() => import('./pages/accounts.tsx'));
const Channel = lazy(() => import('./pages/channel.tsx'));
const Privacy = lazy(() => import('./pages/privacy.tsx'));
const SettingsPage = lazy(() => import('./pages/settings.tsx'));

/** Every page behind this needs a session. The server checks again on every request. */
function Protected() {
  const { data, error, refetch } = useMe();
  const location = useLocation();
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
