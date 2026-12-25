import {
  NOTIFICATION_TYPE_LABEL,
  NOTIFICATION_TYPES,
  PLATFORM_NAME,
  YOUTUBE_CATEGORIES,
  zoneLabel,
  type NotificationType,
  type PrivacyStatus,
  type SystemStatusDto,
  type UserSettings,
} from '@scc/shared';
import { CircleCheck, CircleX, Copy, Download, LogOut, Moon, Search, Sun, TriangleAlert } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router';
import { toast } from 'sonner';
import { PlatformIcon } from '@/components/platform.tsx';
import { signOut } from '@/components/shell.tsx';
import { Button } from '@/components/ui/button.tsx';
import { Field, Input, Segmented, Select, SwitchRow } from '@/components/ui/fields.tsx';
import { LoadError, PageHeader, Skeleton } from '@/components/ui/misc.tsx';
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from '@/components/ui/overlays.tsx';
import { copyText } from '@/features/posts/actions.tsx';
import { api, messageOf } from '@/lib/api.ts';
import { useInstall, usePush } from '@/lib/push.ts';
import { cn } from '@/lib/cn.ts';
import { ago, bytes } from '@/lib/format.ts';
import { queryClient, useChangeTheme, useExport, useMe, useSaveSettings, useSystem } from '@/lib/queries.ts';
import { useUi } from '@/lib/ui-state.ts';

export default function Settings() {
  const { data: me } = useMe();
  const { data: system } = useSystem();
  /** These only matter when this app does the posting. */
  const auto = system?.storage.configured ?? false;
  const { hash } = useLocation();
  const ready = Boolean(me);
  useEffect(() => {
    if (ready && hash) document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'start' });
  }, [hash, ready]);
  if (!me) return <Skeleton className="h-[60dvh] w-full rounded-xl" />;
  return (
    <>
      <PageHeader title="Settings" sub="Changes are saved as you make them." />
      <div className="max-w-[960px] divide-y">
          <Profile name={me.user.displayName} email={me.user.email} />
          <Scheduling settings={me.settings} auto={auto} />
          {auto && <YoutubeDefaults settings={me.settings} />}
          <Notifications settings={me.settings} />
          <Appearance />
          <YourData />
          <System />
      </div>
    </>
  );
}

const Section = ({ id, title, hint, children }: { id: string; title: string; hint?: string; children: ReactNode }) => (
  <section id={id} className="grid scroll-mt-16 grid-cols-1 gap-x-10 gap-y-4 py-8 first:pt-2 lg:grid-cols-[240px_minmax(0,1fr)]">
    <div>
      <h2 className="text-[15px] font-semibold">{title}</h2>
      {hint && <p className="mt-1 text-[13px] leading-relaxed text-muted">{hint}</p>}
    </div>
    <div className="min-w-0">{children}</div>
  </section>
);

function YourData() {
  const exporting = useExport();
  return (
    <Section id="data" title="Your data" hint="One Excel file. It opens in Excel and Google Sheets.">
      <Button onClick={() => exporting.mutate()} loading={exporting.isPending}>
        <Download /> Export data
      </Button>
      <p className="mt-3 max-w-[60ch] text-[13px] leading-relaxed text-muted">
        Every post with its date, time, caption and numbers, how each one did next to your usual views, day by day totals, and what is planned. Passwords, access keys and your email are not in it.
      </p>
    </Section>
  );
}

function Profile({ name, email }: { name: string; email: string }) {
  const [value, setValue] = useState(name);
  const [password, setPassword] = useState('');
  const save = async () => {
    const displayName = value.trim();
    if (!displayName || displayName === name) return setValue(name);
    try {
      await api.patch('/me', { displayName });
      await queryClient.invalidateQueries({ queryKey: ['me'] });
      toast.success('Name saved.');
    } catch (err) {
      toast.error(messageOf(err));
    }
  };
  return (
    <Section id="profile" title="Profile">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Your name">{(ids) => <Input {...ids} value={value} maxLength={80} autoComplete="name" onChange={(e) => setValue(e.target.value)} onBlur={() => void save()} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />}</Field>
        <Field label="Email">{(ids) => <Input {...ids} value={email} readOnly className="text-muted" />}</Field>
      </div>
      <form
        className="mt-4 flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          api.post('/auth/password', { password }).then(
            () => (setPassword(''), toast.success('Password changed.')),
            (err: unknown) => toast.error(messageOf(err)),
          );
        }}
      >
        <input type="text" name="username" autoComplete="username" value={email} readOnly hidden />
        <Field label="New password" className="flex-1">{(ids) => <Input {...ids} type="password" autoComplete="new-password" minLength={8} placeholder="At least 8 characters" value={password} onChange={(e) => setPassword(e.target.value)} />}</Field>
        <Button type="submit" disabled={password.length < 8}>Change</Button>
      </form>
      <Button size="sm" className="mt-6" onClick={() => void signOut()}>
        <LogOut /> Sign out
      </Button>
    </Section>
  );
}

function Scheduling({ settings: s, auto }: { settings: UserSettings; auto: boolean }) {
  const save = useSaveSettings();
  const lead = [0, 15, 30, 60, 120, 360, 720, 1440];
  const reminders = [5, 10, 15, 30, 60, 120, 1440];
  const span = (m: number) => (m === 0 ? 'At the planned time' : m < 60 ? `${m} minutes before` : m === 60 ? '1 hour before' : m === 1440 ? '1 day before' : `${m / 60} hours before`);
  const options = (values: number[], current: number) => [...new Set([...values, current])].sort((a, b) => a - b).map((v) => ({ value: String(v), label: span(v) }));
  return (
    <Section id="scheduling" title="Time and scheduling">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Timezone" hint="Times are stored in UTC, so changing this moves nothing.">{(ids) => <TimezonePicker {...ids} value={s.timezone} onChange={(timezone) => save.mutate({ timezone })} />}</Field>
        <Field label="Usual posting time" hint="Filled in when you plan a post.">{(ids) => <Input {...ids} type="time" defaultValue={s.defaultTime} onBlur={(e) => e.target.value && e.target.value !== s.defaultTime && save.mutate({ defaultTime: e.target.value })} />}</Field>
        {auto && <Field label="Upload YouTube videos" hint="Uploaded as Private first, then released by YouTube on time.">{(ids) => <Select {...ids} value={String(s.youtubeLeadMinutes)} onChange={(v) => save.mutate({ youtubeLeadMinutes: Number(v) })} options={options(lead, s.youtubeLeadMinutes)} />}</Field>}
        <Field label="Remind me about upcoming posts">{(ids) => <Select {...ids} value={String(s.reminderMinutes)} onChange={(v) => save.mutate({ reminderMinutes: Number(v) })} options={options(reminders, s.reminderMinutes)} />}</Field>
        {auto && <Field label="If the server was offline" hint="Older posts are marked as failed instead, so nothing goes out at a strange hour.">
          {(ids) => <Select {...ids} value={String(s.lateGraceHours)} onChange={(v) => save.mutate({ lateGraceHours: Number(v) })} options={[...new Set([1, 3, 6, 12, 24, 72, s.lateGraceHours])].sort((a, b) => a - b).map((h) => ({ value: String(h), label: `Publish up to ${h} ${h === 1 ? 'hour' : 'hours'} late` }))} />}
        </Field>}
        <div>
          <p className="mb-1.5 text-[13px] font-medium">Week starts on</p>
          <Segmented label="Week starts on" value={String(s.weekStartsOn) as '0' | '1'} onChange={(v) => save.mutate({ weekStartsOn: Number(v) as 0 | 1 })} options={[{ value: '1', label: 'Monday' }, { value: '0', label: 'Sunday' }]} />
        </div>
      </div>
    </Section>
  );
}

function TimezonePicker({ value, onChange, ...ids }: { value: string; onChange: (v: string) => void; id: string }) {
  const [search, setSearch] = useState('');
  const zones = useMemo(() => {
    const all = Intl.supportedValuesOf('timeZone');
    // Some browsers still list India under its old name.
    return [...new Set(['Asia/Kolkata', ...all.filter((z) => z !== 'Asia/Calcutta'), 'UTC'])];
  }, []);
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = zones.filter((z) => words.every((w) => z.toLowerCase().replaceAll('_', ' ').includes(w))).slice(0, 80);
  const pretty = (z: string) => z.replaceAll('_', ' ');
  return (
    <Popover onOpenChange={(o) => !o && setSearch('')}>
      <PopoverTrigger asChild>
        <button {...ids} className="flex h-9 w-full items-center justify-between rounded-lg bg-fill px-3 text-left text-[13px] hover:bg-fill-strong">
          <span className="truncate">{pretty(value)}</span>
          <span className="text-xs text-faint">{zoneLabel(value)}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-0">
        <div className="relative border-b p-2">
          <Search className="absolute top-1/2 left-4 size-4 -translate-y-1/2 text-faint" />
          <Input className="h-8 pl-8" placeholder="City or region" aria-label="Search timezones" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <div className="max-h-64 overflow-y-auto p-1">
          {shown.map((z) => (
            <PopoverClose key={z} asChild>
              <button className={cn('flex w-full justify-between gap-3 rounded-[7px] px-2.5 py-1.5 text-left text-[13px] hover:bg-hover', z === value && 'bg-hover')} onClick={() => onChange(z)}>
                <span className="truncate">{pretty(z)}</span>
                <span className="shrink-0 text-xs text-faint">{zoneLabel(z)}</span>
              </button>
            </PopoverClose>
          ))}
          {!shown.length && <p className="px-3 py-6 text-center text-[13px] text-muted">No timezone matches.</p>}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function YoutubeDefaults({ settings }: { settings: UserSettings }) {
  const save = useSaveSettings();
  const d = settings.youtubeDefaults;
  const set = (patch: Partial<UserSettings['youtubeDefaults']>) => save.mutate({ youtubeDefaults: { ...d, ...patch } });
  return (
    <Section id="youtube" title="YouTube defaults" hint="Used for new posts. Every post can still differ.">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Visibility">{(ids) => <Select {...ids} value={d.privacyStatus} onChange={(v) => set({ privacyStatus: v as PrivacyStatus })} options={[{ value: 'public', label: 'Public' }, { value: 'unlisted', label: 'Unlisted' }, { value: 'private', label: 'Private' }]} />}</Field>
        <Field label="Category">{(ids) => <Select {...ids} value={d.categoryId} onChange={(categoryId) => set({ categoryId })} options={YOUTUBE_CATEGORIES.map((c) => ({ value: c.id, label: c.name }))} />}</Field>
      </div>
      <div className="mt-3 divide-y">
        <SwitchRow label="Made for kids" checked={d.madeForKids} onChange={(madeForKids) => set({ madeForKids })} />
        <SwitchRow label="Notify subscribers" checked={d.notifySubscribers} onChange={(notifySubscribers) => set({ notifySubscribers })} />
      </div>
    </Section>
  );
}

function Notifications({ settings }: { settings: UserSettings }) {
  const save = useSaveSettings();
  const set = (type: NotificationType, on: boolean) => save.mutate({ notificationPrefs: { ...settings.notificationPrefs, [type]: on } });
  return (
    <Section id="notifications" title="Notifications" hint="Shown in this app, and on every device where you turn them on.">
      <ThisDevice />
      <div className="divide-y">
        {NOTIFICATION_TYPES.map((t) => (
          <SwitchRow key={t} label={NOTIFICATION_TYPE_LABEL[t]} checked={settings.notificationPrefs[t] ?? true} onChange={(on) => set(t, on)} />
        ))}
      </div>
    </Section>
  );
}

const DEVICE_HINT: Partial<Record<ReturnType<typeof usePush>['state'], string>> = {
  off: 'Arrive even while this site is closed.',
  on: 'Arrive even while this site is closed.',
  blocked: 'Blocked in this browser. Allow them for this site in the browser’s settings, then come back.',
  install: 'On an iPhone or iPad, first tap Share, then Add to Home Screen. Open the app from there and turn them on here.',
  unsupported: 'This browser cannot do this. Chrome, Edge, Firefox and Safari can.',
};

function ThisDevice() {
  const push = usePush();
  const { installed, install } = useInstall();
  return (
    <div className="mb-3 divide-y rounded-xl bg-surface px-4 py-1.5">
      <SwitchRow
        label="Notifications on this device"
        hint={DEVICE_HINT[push.state]}
        checked={push.state === 'on'}
        disabled={push.busy || !['on', 'off'].includes(push.state)}
        onChange={(on) => void (on ? push.turnOn() : push.turnOff())}
      />
      {install && !installed && (
        <div className="flex items-center justify-between gap-4 py-2.5">
          <div>
            <p className="text-[13px] font-medium">Install as an app</p>
            <p className="mt-0.5 text-xs text-faint">Its own icon and window. On a phone you can share Reels and Shorts to it as ideas.</p>
          </div>
          <Button size="sm" onClick={install}>
            <Download /> Install
          </Button>
        </div>
      )}
    </div>
  );
}

function Appearance() {
  const { theme } = useUi();
  const setTheme = useChangeTheme();
  return (
    <Section id="appearance" title="Appearance">
      <Segmented label="Theme" value={theme} onChange={setTheme} options={[{ value: 'dark', label: <><Moon /> Dark</> }, { value: 'light', label: <><Sun /> Light</> }]} />
    </Section>
  );
}

function System() {
  const { data: s, error, refetch } = useSystem();
  return (
    <Section id="system" title="System status" hint="What the server is connected to. Secrets are never shown here.">
      {error && !s ? (
        <LoadError error={error} retry={() => void refetch()} />
      ) : !s ? (
        <Skeleton className="h-48 w-full" />
      ) : (
        <ul className="divide-y">
          <Row ok={s.worker.online} title="Background worker">
            {s.worker.online ? 'Running. Reminders, numbers and automatic posts work even when this website is closed.' : s.worker.lastSeenAt ? `Last seen ${ago(s.worker.lastSeenAt)}. Reminders and automatic posts wait until it is back.` : 'Has never run. Start the worker, or set WORKER_MODE=embedded on the API.'}
          </Row>
          <Row ok title="Database">
            Connected.
          </Row>
          <Row ok={!s.speed || s.speed.p95Ms < 1500} title="Speed">
            {s.speed ? `95 of 100 answers are ready within ${s.speed.p95Ms} ms, going by the latest ${s.speed.answers}. The way to you comes on top.` : 'Measured once the server has answered a few more requests.'}
          </Row>
          <Row ok={s.storage.configured && !s.storage.problem} title="File storage" missing={s.storage.missing}>
            {s.storage.problem ?? (!s.storage.configured ? 'Only needed to upload files and post automatically. Planning works without it.' : `Connected. Files up to ${bytes(s.storage.maxUploadBytes)}.${s.storage.publicForInstagram ? '' : ' Instagram cannot reach this address, so Instagram posts will fail.'}`)}
          </Row>
          <PlatformRow platform="youtube" status={s.youtube} />
          <PlatformRow platform="instagram" status={s.instagram} />
        </ul>
      )}
      <p className="mt-3 text-xs text-faint">
        Step-by-step instructions are in <span className="font-mono">docs/SETUP.md</span> of the project. Manage sign-ins under{' '}
        <Link to="/accounts" className="text-muted underline underline-offset-4 hover:text-text">Accounts</Link>.
      </p>
    </Section>
  );
}

function PlatformRow({ platform, status }: { platform: 'youtube' | 'instagram'; status: SystemStatusDto['youtube'] }) {
  return (
    <Row ok={status.configured} title={<><PlatformIcon platform={platform} /> {PLATFORM_NAME[platform]} API</>} missing={status.missing}>
      {status.configured ? 'App credentials are set.' : 'Needed to show your earlier posts and their numbers.'}
      <span className="mt-2 flex items-center gap-2 text-xs">
        <span className="text-faint">Redirect URI</span>
        <code className="min-w-0 truncate rounded bg-fill px-1.5 py-0.5 font-mono text-2xs">{status.redirectUri}</code>
        <Button variant="ghost" size="xs" aria-label={`Copy ${PLATFORM_NAME[platform]} redirect URI`} onClick={() => void copyText(status.redirectUri, 'Redirect URI')}>
          <Copy />
        </Button>
      </span>
    </Row>
  );
}

function Row({ ok, title, missing = [], children }: { ok: boolean; title: ReactNode; missing?: string[]; children?: ReactNode }) {
  return (
    <li className="flex gap-3 py-3">
      {ok ? <CircleCheck className="mt-0.5 size-4 shrink-0 text-good" aria-label="Working" /> : missing.length ? <CircleX className="mt-0.5 size-4 shrink-0 text-faint" aria-label="Not set up" /> : <TriangleAlert className="mt-0.5 size-4 shrink-0 text-busy" aria-label="Needs attention" />}
      <div className="min-w-0 flex-1 text-[13px]">
        <p className="flex items-center gap-1.5 font-medium">{title}</p>
        {missing.length > 0 && (
          <p className="mt-1 text-muted">
            Not set up. Add{' '}
            {missing.map((m, i) => (
              <span key={m}>
                {i > 0 && ', '}
                <code className="font-mono text-xs text-text">{m}</code>
              </span>
            ))}{' '}
            to the server environment and restart it.
          </p>
        )}
        <div className="mt-0.5 text-muted">{children}</div>
      </div>
    </li>
  );
}
