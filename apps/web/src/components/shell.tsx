import type { AccountDto, MeDto } from '@scc/shared';
import {
  CalendarDays,
  ChartColumn,
  FileText,
  FlaskConical,
  Images,
  Lightbulb,
  ListOrdered,
  LogOut,
  Menu as MenuIcon,
  Moon,
  PanelLeft,
  Plus,
  Rows3,
  Search,
  Download,
  Settings,
  Sun,
  TriangleAlert,
  Upload,
  X,
} from 'lucide-react';
import { Suspense, useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate, useSearchParams } from 'react-router';
import { PlanDialog } from '@/features/plan/dialog.tsx';
import { usePlan } from '@/features/plan/open.tsx';
import { PostDialogs } from '@/features/posts/actions.tsx';
import { PostSheet } from '@/features/posts/sheet.tsx';
import { api } from '@/lib/api.ts';
import { cn } from '@/lib/cn.ts';
import { ago } from '@/lib/format.ts';
import { queryClient, useAccounts, useChangeTheme, useExport, useOverview, useSystem } from '@/lib/queries.ts';
import { turnOff } from '@/lib/push.ts';
import { forget } from '@/lib/saved.ts';
import { useUi } from '@/lib/ui-state.ts';
import { NotificationBell } from './notifications.tsx';
import { AccountAvatar } from './platform.tsx';
import { Button } from './ui/button.tsx';
import { Skeleton } from './ui/misc.tsx';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger, Sheet, SheetClose, Tip } from './ui/overlays.tsx';
import { UploadTray } from './upload-tray.tsx';

const NAV = [
  { to: '/', label: 'Calendar', icon: <CalendarDays /> },
  { to: '/posts', label: 'Posts', icon: <Rows3 /> },
  { to: '/ideas', label: 'Ideas', icon: <Lightbulb /> },
  { to: '/analytics', label: 'Analytics', icon: <ChartColumn /> },
];
/** Only with file storage, because without it nothing can be uploaded. */
const NAV_AUTO: Array<{ to: string; label: string; icon: ReactNode; count?: 'scheduled' | 'drafts' }> = [
  { to: '/compose', label: 'Upload and schedule', icon: <Upload /> },
  { to: '/queue', label: 'Queue', icon: <ListOrdered />, count: 'scheduled' },
  { to: '/drafts', label: 'Drafts', icon: <FileText />, count: 'drafts' },
  { to: '/media', label: 'Media Library', icon: <Images /> },
];
export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden className={cn('size-7 shrink-0', className)}>
      <rect width="32" height="32" rx="9" className="fill-primary" />
      <rect x="7.5" y="6.5" width="7.5" height="13.3" rx="2.2" className="fill-on-primary" />
      <rect x="17" y="12.2" width="7.5" height="13.3" rx="2.2" className="fill-on-primary" opacity=".42" />
    </svg>
  );
}

export async function signOut(): Promise<void> {
  await turnOff();
  await api.post('/auth/sign-out').catch(() => undefined);
  queryClient.clear();
  forget();
  window.location.assign('/login');
}

export function Shell({ me }: { me: MeDto }) {
  const [more, setMore] = useState(false);
  const exporting = useExport();
  const { pathname } = useLocation();
  useThemeFromSettings(me);
  useShortcuts();
  useOpenedFromOutside();
  useEffect(() => setMore(false), [pathname]);

  return (
    <div className="flex min-h-dvh">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[70] focus:rounded-md focus:bg-raised focus:px-3 focus:py-2">
        Skip to content
      </a>
      <Sidebar me={me} />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar />
        <Banners me={me} />
        <main id="main" className={cn('mx-auto w-full flex-1 px-4 pt-3 pb-28 sm:px-6 lg:px-8 lg:pt-7 lg:pb-12', pathname === '/' ? 'max-w-[1560px]' : 'max-w-[1240px]')}>
          <div key={pathname} className="animate-page">
            <Suspense fallback={<PageSkeleton />}>
              <Outlet />
            </Suspense>
          </div>
        </main>
      </div>
      <BottomNav onMore={() => setMore(true)} />
      <Sheet open={more} onOpenChange={setMore} title="Menu" className="max-sm:h-auto max-sm:max-h-[88dvh]">
        <div className="flex items-center justify-between px-5 pt-4 pb-2">
          <UserName me={me} />
          <SheetClose asChild>
            <Button variant="ghost" size="iconSm" aria-label="Close menu">
              <X />
            </Button>
          </SheetClose>
        </div>
        <div className="overflow-y-auto p-2 pb-[max(12px,env(safe-area-inset-bottom))]">
          <NavList collapsed={false} />
          <ul className="mt-4 space-y-0.5 border-t pt-3">
            <NavItem to="/settings" label="Settings" icon={<Settings />} collapsed={false} />
            <li>
              <button className={item({ isActive: false })} onClick={() => exporting.mutate()} disabled={exporting.isPending}>
                <Download /> Export data
              </button>
            </li>
            <li>
              <ThemeSwitch className={item({ isActive: false })} />
            </li>
            <li>
              <button className={item({ isActive: false })} onClick={() => void signOut()}>
                <LogOut /> Sign out
              </button>
            </li>
          </ul>
        </div>
      </Sheet>
      <PostSheet />
      <PostDialogs />
      <PlanDialog />
      <UploadTray />
    </div>
  );
}

function PageSkeleton() {
  return (
    <div role="status" aria-label="Loading" className="space-y-4">
      <Skeleton className="h-7 w-48" />
      <Skeleton className="h-24 w-full" />
      <Skeleton className="h-72 w-full" />
    </div>
  );
}

function useThemeFromSettings(me: MeDto) {
  const setTheme = useUi((s) => s.setTheme);
  const saved = me.settings.theme;
  useEffect(() => setTheme(saved), [saved, setTheme]);
}

/** C plans a post, / searches, as in other tools for heavy users. */
function useShortcuts() {
  const plan = usePlan((s) => s.open);
  const navigate = useNavigate();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.metaKey || e.ctrlKey || e.altKey || el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || document.querySelector('[role=dialog],[role=alertdialog],[role=menu]')) return;
      if (e.key === 'c') {
        e.preventDefault();
        plan();
      } else if (e.key === '/') {
        e.preventDefault();
        void navigate('/posts', { state: { find: true } });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [plan, navigate]);
}

/** A tapped notification says which page it means, and the app's icon can offer to plan a post right away. */
function useOpenedFromOutside() {
  const navigate = useNavigate();
  const plan = usePlan((s) => s.open);
  const [params, setParams] = useSearchParams();
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const onMessage = (e: MessageEvent<{ open?: unknown }>) => {
      if (typeof e.data?.open === 'string' && /^\/(?!\/)/.test(e.data.open)) void navigate(e.data.open);
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    navigator.serviceWorker.startMessages();
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, [navigate]);
  const wanted = params.get('plan') === 'new';
  useEffect(() => {
    if (!wanted) return;
    setParams((p) => (p.delete('plan'), p), { replace: true });
    plan();
  }, [wanted, plan, setParams]);
}

function Sidebar({ me }: { me: MeDto }) {
  const { collapsed, toggleSidebar } = useUi();
  const exporting = useExport();
  const plan = usePlan((s) => s.open);
  const side = collapsed ? 'right' : 'bottom';
  return (
    <aside className={cn('sticky top-0 hidden h-dvh shrink-0 flex-col bg-sidebar transition-[width] duration-200 [--under:var(--sidebar)] lg:flex', collapsed ? 'w-16' : 'w-60')}>
      <div className={cn('flex items-center gap-1 px-4 pt-5 pb-4', collapsed && 'flex-col gap-3 px-2')}>
        <Link to="/" className="mr-auto flex items-center gap-2.5" aria-label="Social Command Center">
          <Logo className={collapsed ? 'mx-1.5' : ''} />
          {!collapsed && (
            <span className="text-[13px] leading-[1.15] font-semibold wide">
              Social
              <br />
              Command Center
            </span>
          )}
        </Link>
        <NotificationBell />
      </div>
      <div className={cn('flex gap-1.5 px-3 pb-5', collapsed && 'flex-col items-center')}>
        <Tip label="Plan a post (C)" side={side}>
          <Button variant="primary" aria-label="Plan a post" className={cn('flex-1', collapsed && 'w-10 flex-none px-0')} onClick={() => plan()}>
            <Plus /> {!collapsed && 'Plan a post'}
          </Button>
        </Tip>
        <SearchButton side={side} filled={!collapsed} />
      </div>
      <nav aria-label="Main" className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        <NavList collapsed={collapsed} />
      </nav>
      <div className={cn('flex items-center gap-1 p-3', collapsed && 'flex-col')}>
        <Menu>
          <MenuTrigger asChild>
            <button className="flex min-w-0 flex-1 items-center rounded-lg p-1.5 text-left hover:bg-hover" aria-label="Your profile">
              <UserName me={me} compact={collapsed} />
            </button>
          </MenuTrigger>
          <MenuContent align="start" side="top">
            <MenuLabel className="max-w-56 truncate">{me.user.email}</MenuLabel>
            <MenuItem asChild>
              <Link to="/settings">
                <Settings /> Settings
              </Link>
            </MenuItem>
            <MenuItem onSelect={() => exporting.mutate()} disabled={exporting.isPending}>
              <Download /> Export data
            </MenuItem>
            <MenuItem asChild>
              <ThemeSwitch className="w-full" />
            </MenuItem>
            <MenuSeparator />
            <MenuItem onSelect={() => void signOut()}>
              <LogOut /> Sign out
            </MenuItem>
          </MenuContent>
        </Menu>
        <Tip label={collapsed ? 'Widen the sidebar' : 'Narrow the sidebar'} side={side}>
          <Button variant="ghost" size="iconSm" onClick={toggleSidebar} aria-label="Toggle sidebar">
            <PanelLeft />
          </Button>
        </Tip>
      </div>
    </aside>
  );
}

function UserName({ me, compact }: { me: MeDto; compact?: boolean }) {
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <span className="grid size-7 shrink-0 place-items-center rounded-full bg-fill-strong text-xs font-semibold">{me.user.displayName.slice(0, 1).toUpperCase()}</span>
      {!compact && <span className="truncate text-[13px] font-medium">{me.user.displayName}</span>}
    </span>
  );
}

function ThemeSwitch({ className, ...props }: ComponentProps<'button'>) {
  const { theme } = useUi();
  const change = useChangeTheme();
  const next = theme === 'dark' ? 'light' : 'dark';
  return (
    <button {...props} className={className} onClick={() => change(next)}>
      {theme === 'dark' ? <Sun /> : <Moon />} Use {next} theme
    </button>
  );
}

function NavList({ collapsed }: { collapsed: boolean }) {
  const { data: overview } = useOverview();
  const { data: accounts } = useAccounts();
  const { data: system } = useSystem();
  return (
    <>
      <ul className="space-y-0.5">
        {NAV.map((n) => (
          <NavItem key={n.to} {...n} collapsed={collapsed} />
        ))}
      </ul>
      <NavGroup
        title="Accounts"
        collapsed={collapsed}
        aside={
          <Link to="/accounts" className="text-muted hover:text-text max-lg:py-2">
            Manage
          </Link>
        }
      >
        {accounts?.map((a) => <ChannelItem key={a.id} account={a} collapsed={collapsed} />)}
      </NavGroup>
      {system?.storage.configured && (
        <NavGroup title="Auto-posting" collapsed={collapsed}>
          {NAV_AUTO.map((n) => (
            <NavItem key={n.to} {...n} collapsed={collapsed} badge={n.count && overview ? overview.counts[n.count] || undefined : undefined} />
          ))}
        </NavGroup>
      )}
    </>
  );
}

function NavGroup(props: { title: string; collapsed: boolean; aside?: ReactNode; children: ReactNode }) {
  return (
    <div className="mt-6">
      {props.collapsed ? (
        <div className="mx-2 mb-2 border-t" />
      ) : (
        <div className="flex items-baseline justify-between px-2.5 pb-1.5 text-xs">
          <h2 className="text-faint">{props.title}</h2>
          {props.aside}
        </div>
      )}
      <ul className="space-y-0.5">{props.children}</ul>
    </div>
  );
}

const item = ({ isActive }: { isActive: boolean }) =>
  cn(
    'group flex h-9 w-full items-center gap-3 rounded-lg px-2.5 text-[13px] transition-colors max-lg:h-11 max-lg:text-sm [&>svg]:size-[17px] [&>svg]:shrink-0',
    isActive ? 'bg-fill font-medium text-text' : 'text-muted hover:bg-hover hover:text-text',
  );

function NavItem(props: { to: string; label: string; icon: ReactNode; collapsed: boolean; badge?: number }) {
  const link = (
    <NavLink to={props.to} end={props.to === '/'} className={item} aria-label={props.collapsed ? props.label : undefined}>
      {props.icon}
      {!props.collapsed && <span className="flex-1 truncate">{props.label}</span>}
      {!props.collapsed && props.badge !== undefined && <span className="text-xs text-faint">{props.badge}</span>}
    </NavLink>
  );
  return <li>{props.collapsed ? <Tip label={props.label} side="right">{link}</Tip> : link}</li>;
}

function ChannelItem({ account: a, collapsed }: { account: AccountDto; collapsed: boolean }) {
  const attention = a.status !== 'connected' && a.status !== 'disconnected';
  const link = (
    <NavLink to={`/channels/${a.id}`} className={item} aria-label={collapsed ? a.label : undefined}>
      <AccountAvatar account={a} size={22} className={cn('-mx-[2.5px]', a.status === 'disconnected' && 'opacity-50')} />
      {!collapsed && <span className={cn('flex-1 truncate', a.status === 'disconnected' && 'text-faint')}>{a.label}</span>}
      {!collapsed && attention && <TriangleAlert className="text-bad" aria-label="Needs attention" />}
    </NavLink>
  );
  return <li>{collapsed ? <Tip label={a.label} side="right">{link}</Tip> : link}</li>;
}

/** Opens the posts with the cursor in their search field. */
const SearchButton = ({ side, filled }: { side?: 'right' | 'bottom'; filled?: boolean }) => (
  <Tip label="Search posts (/)" side={side}>
    <Button asChild variant={filled ? 'secondary' : 'ghost'} size="icon">
      <Link to="/posts" state={{ find: true }} aria-label="Search posts">
        <Search />
      </Link>
    </Button>
  </Tip>
);

/** Phones only. Larger screens have all of this in the sidebar. */
function Topbar() {
  return (
    <div className="sticky top-0 z-30 flex h-14 items-center gap-3 bg-bg/90 px-4 backdrop-blur-md sm:px-6 lg:hidden">
      <Link to="/" aria-label="Social Command Center">
        <Logo />
      </Link>
      <div className="ml-auto flex items-center gap-1">
        <SearchButton side="bottom" />
        <NotificationBell />
      </div>
    </div>
  );
}

function BottomNav({ onMore }: { onMore: () => void }) {
  const plan = usePlan((s) => s.open);
  const cell = ({ isActive }: { isActive: boolean }) => cn('flex flex-1 flex-col items-center gap-1 pt-2.5 text-[11px] [&_svg]:size-[21px]', isActive ? 'font-medium text-text' : 'text-faint');
  return (
    <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 flex bg-sidebar/95 shadow-[0_-1px_0_var(--line)] pb-[max(8px,env(safe-area-inset-bottom))] backdrop-blur-md lg:hidden">
      <NavLink to="/" end className={cell}>
        <CalendarDays /> Calendar
      </NavLink>
      <NavLink to="/posts" className={cell}>
        <Rows3 /> Posts
      </NavLink>
      <button aria-label="Plan a post" className="flex flex-1 items-center justify-center pt-1.5" onClick={() => plan()}>
        <span className="grid h-10 w-12 place-items-center rounded-xl bg-primary text-on-primary">
          <Plus className="size-5" />
        </span>
      </button>
      <NavLink to="/analytics" className={cell}>
        <ChartColumn /> Analytics
      </NavLink>
      <button className={cell({ isActive: false })} onClick={onMore}>
        <MenuIcon /> More
      </button>
    </nav>
  );
}

function Banners({ me }: { me: MeDto }) {
  const { data: system } = useSystem();
  const offline = system && !system.worker.online;
  return (
    <>
      {me.sandbox && (
        <div role="status" className="flex items-center justify-center gap-2 bg-busy-soft px-4 py-1.5 text-center text-xs font-medium text-busy">
          <FlaskConical className="size-3.5 shrink-0" /> Sandbox mode. Accounts are simulated and nothing is posted to YouTube or Instagram.
        </div>
      )}
      {offline && (
        <div role="alert" className="flex items-center justify-center gap-2 bg-bad-soft px-4 py-1.5 text-center text-xs text-bad">
          <TriangleAlert className="size-3.5 shrink-0" />
          <span>
            The background worker is not running{system.worker.lastSeenAt ? ` (last seen ${ago(system.worker.lastSeenAt)})` : ''}. Reminders, new numbers and automatic posts wait until it is back.{' '}
            <Link to="/settings#system" className="font-medium underline underline-offset-2">
              See status
            </Link>
          </span>
        </div>
      )}
    </>
  );
}
