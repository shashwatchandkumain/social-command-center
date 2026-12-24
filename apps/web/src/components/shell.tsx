import type { AccountDto, MeDto } from '@scc/shared';
import {
  CalendarDays,
  ChartColumn,
  FileText,
  FlaskConical,
  Images,
  ListOrdered,
  LogOut,
  Menu as MenuIcon,
  Moon,
  PanelLeft,
  Plus,
  Rows3,
  Search,
  Settings,
  Sun,
  TriangleAlert,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { PlanDialog } from '@/features/plan/dialog.tsx';
import { usePlan } from '@/features/plan/open.tsx';
import { PostDialogs } from '@/features/posts/actions.tsx';
import { PostSheet } from '@/features/posts/sheet.tsx';
import { api } from '@/lib/api.ts';
import { cn } from '@/lib/cn.ts';
import { ago } from '@/lib/format.ts';
import { queryClient, useAccounts, useOverview, useSaveSettings, useSystem } from '@/lib/queries.ts';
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
  { to: '/analytics', label: 'Analytics', icon: <ChartColumn /> },
];
/** Only with file storage, because without it nothing can be uploaded. */
const NAV_AUTO: Array<{ to: string; label: string; icon: ReactNode; count?: 'scheduled' | 'drafts' }> = [
  { to: '/compose', label: 'Upload and schedule', icon: <Upload /> },
  { to: '/queue', label: 'Queue', icon: <ListOrdered />, count: 'scheduled' },
  { to: '/drafts', label: 'Drafts', icon: <FileText />, count: 'drafts' },
  { to: '/media', label: 'Media Library', icon: <Images /> },
];
const NAV_END = [
  { to: '/accounts', label: 'Accounts', icon: <Users /> },
  { to: '/settings', label: 'Settings', icon: <Settings /> },
];

export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden className={cn('size-7 shrink-0', className)}>
      <rect width="32" height="32" rx="8" className="fill-primary" />
      <g className="fill-on-primary">
        <rect x="7" y="8" width="12" height="3.4" rx="1.7" />
        <rect x="13" y="14.3" width="12" height="3.4" rx="1.7" />
        <rect x="9" y="20.6" width="8" height="3.4" rx="1.7" />
      </g>
      <circle cx="22.5" cy="9.7" r="1.9" className="fill-youtube" />
      <circle cx="20.5" cy="22.3" r="1.9" className="fill-instagram" />
    </svg>
  );
}

export async function signOut(): Promise<void> {
  await api.post('/auth/sign-out').catch(() => undefined);
  queryClient.clear();
  window.location.assign('/login');
}

export function Shell({ me }: { me: MeDto }) {
  const [more, setMore] = useState(false);
  const { pathname } = useLocation();
  useThemeFromSettings(me);
  useShortcuts();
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
        <main id="main" className="mx-auto w-full max-w-[1480px] flex-1 px-4 pt-5 pb-28 sm:px-6 lg:pb-10">
          <Suspense fallback={<PageSkeleton />}>
            <Outlet />
          </Suspense>
        </main>
      </div>
      <BottomNav onMore={() => setMore(true)} />
      <Sheet open={more} onOpenChange={setMore} title="Menu" className="max-sm:h-auto max-sm:max-h-[88dvh]">
        <div className="flex items-center justify-between border-b px-4 py-3">
          <UserName me={me} />
          <SheetClose asChild>
            <Button variant="ghost" size="iconSm" aria-label="Close menu">
              <X />
            </Button>
          </SheetClose>
        </div>
        <div className="overflow-y-auto p-2 pb-[max(12px,env(safe-area-inset-bottom))]">
          <NavList collapsed={false} />
          <div className="mt-2 flex gap-2 border-t px-2 pt-3">
            <ThemeButton label />
            <Button variant="ghost" size="sm" onClick={() => void signOut()}>
              <LogOut /> Sign out
            </Button>
          </div>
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
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.metaKey || e.ctrlKey || e.altKey || el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || document.querySelector('[role=dialog],[role=alertdialog],[role=menu]')) return;
      if (e.key === 'c') {
        e.preventDefault();
        plan();
      } else if (e.key === '/') {
        e.preventDefault();
        document.getElementById('global-search')?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [plan]);
}

function Sidebar({ me }: { me: MeDto }) {
  const { collapsed } = useUi();
  const plan = usePlan((s) => s.open);
  return (
    <aside className={cn('sticky top-0 hidden h-dvh shrink-0 flex-col border-r bg-sidebar transition-[width] duration-200 lg:flex', collapsed ? 'w-[60px]' : 'w-[232px]')}>
      <Link to="/" className="flex h-14 items-center gap-2.5 px-4" aria-label="Social Command Center">
        <Logo />
        {!collapsed && <span className="text-[11px] leading-[1.2] font-semibold tracking-[0.08em]">SOCIAL<br />COMMAND CENTER</span>}
      </Link>
      <div className="px-3 pt-1 pb-3">
        <Tip label={<>Plan a post (C)</>} side="right">
          <Button variant="primary" aria-label="Plan a post" className={cn('w-full', collapsed && 'px-0')} onClick={() => plan()}>
            <Plus /> {!collapsed && 'Plan a post'}
          </Button>
        </Tip>
      </div>
      <nav aria-label="Main" className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        <NavList collapsed={collapsed} />
      </nav>
      <div className={cn('flex items-center gap-1 border-t p-2.5', collapsed && 'flex-col')}>
        <Menu>
          <MenuTrigger asChild>
            <button className="flex min-w-0 flex-1 items-center rounded-md p-1.5 text-left hover:bg-hover" aria-label="Your profile">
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
            <MenuSeparator />
            <MenuItem onSelect={() => void signOut()}>
              <LogOut /> Sign out
            </MenuItem>
          </MenuContent>
        </Menu>
        <Tip label="Settings" side={collapsed ? 'right' : 'top'}>
          <Button asChild variant="ghost" size="iconSm">
            <Link to="/settings" aria-label="Settings">
              <Settings />
            </Link>
          </Button>
        </Tip>
        <ThemeButton />
      </div>
    </aside>
  );
}

function UserName({ me, compact }: { me: MeDto; compact?: boolean }) {
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <span className="grid size-7 shrink-0 place-items-center rounded-full border border-line-strong bg-raised text-xs font-semibold">{me.user.displayName.slice(0, 1).toUpperCase()}</span>
      {!compact && <span className="truncate text-[13px] font-medium">{me.user.displayName}</span>}
    </span>
  );
}

function ThemeButton({ label }: { label?: boolean }) {
  const { theme, setTheme } = useUi();
  const save = useSaveSettings();
  const next = theme === 'dark' ? 'light' : 'dark';
  const button = (
    <Button
      variant="ghost"
      size={label ? 'sm' : 'iconSm'}
      aria-label={`Switch to ${next} theme`}
      onClick={() => {
        setTheme(next);
        save.mutate({ theme: next });
      }}
    >
      {theme === 'dark' ? <Sun /> : <Moon />}
      {label && `Use ${next} theme`}
    </Button>
  );
  return label ? button : <Tip label={`Switch to ${next} theme`}>{button}</Tip>;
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
      <div className={cn('mt-4', !collapsed && 'mb-1')}>
        {collapsed ? <div className="mx-2 mb-2 border-t" /> : <h2 className="px-2.5 pb-1.5 text-xs text-faint">Channels</h2>}
        <ul className="space-y-0.5">{accounts?.map((a) => <ChannelItem key={a.id} account={a} collapsed={collapsed} />)}</ul>
      </div>
      {system?.storage.configured && (
        <div className="mt-4">
          {collapsed ? <div className="mx-2 mb-2 border-t" /> : <h2 className="px-2.5 pb-1.5 text-xs text-faint">Auto-posting</h2>}
          <ul className="space-y-0.5">
            {NAV_AUTO.map((n) => (
              <NavItem key={n.to} {...n} collapsed={collapsed} badge={n.count && overview ? overview.counts[n.count] || undefined : undefined} />
            ))}
          </ul>
        </div>
      )}
      <ul className="mt-4 space-y-0.5">
        {NAV_END.map((n) => (
          <NavItem key={n.to} {...n} collapsed={collapsed} />
        ))}
      </ul>
    </>
  );
}

const item = ({ isActive }: { isActive: boolean }) =>
  cn(
    'group flex h-8 items-center gap-2.5 rounded-md px-2.5 text-[13px] transition-colors max-lg:h-10 [&>svg]:size-4 [&>svg]:shrink-0',
    isActive ? 'bg-hover font-medium text-text' : 'text-muted hover:bg-hover/70 hover:text-text',
  );

function NavItem(props: { to: string; label: string; icon: ReactNode; collapsed: boolean; badge?: number }) {
  const link = (
    <NavLink to={props.to} end={props.to === '/'} className={item} aria-label={props.collapsed ? props.label : undefined}>
      {props.icon}
      {!props.collapsed && <span className="flex-1 truncate">{props.label}</span>}
      {!props.collapsed && props.badge !== undefined && <span className="text-xs text-faint tnum">{props.badge}</span>}
    </NavLink>
  );
  return <li>{props.collapsed ? <Tip label={props.label} side="right">{link}</Tip> : link}</li>;
}

function ChannelItem({ account: a, collapsed }: { account: AccountDto; collapsed: boolean }) {
  const attention = a.status !== 'connected' && a.status !== 'disconnected';
  const link = (
    <NavLink to={`/channels/${a.id}`} className={item} aria-label={collapsed ? a.label : undefined}>
      <AccountAvatar account={a} size={20} className={cn('-mx-0.5',a.status === 'disconnected' && 'opacity-50')} />
      {!collapsed && <span className={cn('flex-1 truncate', a.status === 'disconnected' && 'text-faint')}>{a.label}</span>}
      {!collapsed && attention && <TriangleAlert className="text-bad" aria-label="Needs attention" />}
    </NavLink>
  );
  return <li>{collapsed ? <Tip label={a.label} side="right">{link}</Tip> : link}</li>;
}

function Topbar() {
  const toggle = useUi((s) => s.toggleSidebar);
  const navigate = useNavigate();
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b bg-bg/90 px-4 backdrop-blur-md sm:px-6 lg:px-4">
      <Tip label="Collapse sidebar" side="bottom">
        <Button variant="ghost" size="iconSm" className="hidden lg:inline-flex" onClick={toggle} aria-label="Toggle sidebar">
          <PanelLeft />
        </Button>
      </Tip>
      <Link to="/" className="mr-1 lg:hidden" aria-label="Social Command Center">
        <Logo />
      </Link>
      <form
        role="search"
        className="relative w-full max-w-sm"
        onSubmit={(e) => {
          e.preventDefault();
          const q = input.current?.value.trim();
          void navigate(q ? `/posts?search=${encodeURIComponent(q)}` : '/posts');
          input.current?.blur();
        }}
      >
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-faint" />
        <input
          ref={input}
          id="global-search"
          type="search"
          placeholder="Search posts"
          aria-label="Search posts"
          className="h-8 w-full rounded-md border border-transparent bg-hover pr-8 pl-8 text-[13px] placeholder:text-faint hover:border-line-strong focus:border-focus focus:outline-none max-sm:text-base"
        />
      </form>
      <div className="flex-1" />
      <NotificationBell />
    </div>
  );
}

function BottomNav({ onMore }: { onMore: () => void }) {
  const plan = usePlan((s) => s.open);
  const cell = ({ isActive }: { isActive: boolean }) => cn('flex flex-1 flex-col items-center gap-1 pt-2 text-[10.5px] [&_svg]:size-5', isActive ? 'text-text' : 'text-faint');
  return (
    <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 flex border-t bg-sidebar/95 pb-[max(8px,env(safe-area-inset-bottom))] backdrop-blur-md lg:hidden">
      <NavLink to="/" end className={cell}>
        <CalendarDays /> Calendar
      </NavLink>
      <NavLink to="/posts" className={cell}>
        <Rows3 /> Posts
      </NavLink>
      <button aria-label="Plan a post" className="flex flex-1 items-center justify-center pt-1.5" onClick={() => plan()}>
        <span className="grid size-11 place-items-center rounded-xl bg-primary text-on-primary">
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
        <div role="status" className="flex items-center justify-center gap-2 border-b border-busy/30 bg-busy-soft px-4 py-1.5 text-center text-xs font-medium text-busy">
          <FlaskConical className="size-3.5 shrink-0" /> Sandbox mode. Accounts are simulated and nothing is posted to YouTube or Instagram.
        </div>
      )}
      {offline && (
        <div role="alert" className="flex items-center justify-center gap-2 border-b border-bad/30 bg-bad-soft px-4 py-1.5 text-center text-xs text-bad">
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
