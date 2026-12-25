import type { AccountDto, PostDto, UserSettings } from '@scc/shared';
import { Check, Lightbulb, Undo2, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { AccountAvatar } from '@/components/platform.tsx';
import { Button } from '@/components/ui/button.tsx';
import { Field, Input, Textarea } from '@/components/ui/fields.tsx';
import { LoadError, Skeleton } from '@/components/ui/misc.tsx';
import { Dialog } from '@/components/ui/overlays.tsx';
import { times, useGoodTimes } from '@/features/coach/data.ts';
import { useSaveIdea } from '@/features/ideas/data.ts';
import { DateTimeFields } from '@/features/posts/actions.tsx';
import { api } from '@/lib/api.ts';
import { cn } from '@/lib/cn.ts';
import { useDates } from '@/lib/format.ts';
import { useAccounts, useAction, usePost, useSettings, useSystem } from '@/lib/queries.ts';
import { useOneLine } from './one-line.ts';
import { usePlan, type PlanRequest } from './open.tsx';
import { Listening, SpeakButton, useSpeech } from './speech.tsx';
import { defaultWhen, isOpen, isPast, planFrom, planTime, timeOn, toPost, type PlanForm } from './state.ts';

const LAST_USED = 'scc-plan-accounts';
function lastUsed(): string[] {
  try {
    return JSON.parse(localStorage.getItem(LAST_USED) ?? '[]') as string[];
  } catch {
    return [];
  }
}

function newPlan(request: PlanRequest, accounts: AccountDto[], settings: UserSettings): PlanForm {
  const chosen = request.accounts ?? lastUsed();
  return {
    title: request.title ?? '',
    notes: request.notes ?? '',
    accounts: accounts.filter((a) => chosen.includes(a.id)).map((a) => a.id),
    when: request.date ? { date: request.date, time: request.time ?? timeOn(request.date, settings) } : defaultWhen(settings),
    own: null,
  };
}

export function PlanDialog() {
  const { request, turn, isOpen: open, close } = usePlan();
  const { data: accounts } = useAccounts();
  const settings = useSettings();
  const navigate = useNavigate();
  const { data, error, refetch } = usePost(open ? (request?.postId ?? null) : null);
  const post = request?.postId && data?.id === request.postId ? data : null;
  const form = post && planFrom(post, settings.timezone);
  // A file, or a text per account, needs the larger form.
  const tooBig = open && post !== null && form === null;
  useEffect(() => {
    if (!tooBig || !request?.postId) return;
    close();
    void navigate(`/compose/${request.postId}`);
  }, [tooBig, request?.postId, close, navigate]);
  if (!request) return null;

  const title = request.postId ? 'Edit plan' : 'Plan a post';
  const waiting = !accounts || (request.postId && !form);
  if (waiting)
    return (
      <Dialog open={open} onOpenChange={close} title={title}>
        {error ? <LoadError error={error} retry={() => void refetch()} /> : <Skeleton className="h-64 w-full" />}
      </Dialog>
    );
  return <Form key={turn} title={title} open={open} close={close} accounts={accounts} post={post} ideaId={request.ideaId} initial={form ?? newPlan(request, accounts, settings)} />;
}

function Form({ title, open, close, accounts, post, ideaId, initial }: { title: string; open: boolean; close: () => void; accounts: AccountDto[]; post: PostDto | null; ideaId?: string; initial: PlanForm }) {
  const [form, setForm] = useState(initial);
  const [strict, setStrict] = useState(false);
  const token = useRef(crypto.randomUUID());
  const dates = useDates();
  const navigate = useNavigate();
  const { data: system } = useSystem();
  const patch = (p: Partial<PlanForm>) => setForm((f) => ({ ...f, ...p }));
  const settings = useSettings();
  const ideas = useSaveIdea();
  const line = useOneLine(form, setForm, { accounts, settings, enabled: !post && !initial.title });
  const speech = useSpeech((text, done) => {
    line.type(text);
    if (done) line.finish(text);
  });
  const good = useGoodTimes(form.accounts, open && !post);
  const save = useAction(
    (form: PlanForm) => {
      const body = toPost(form, accounts, post, dates.timezone);
      return post ? api.put<PostDto>(`/posts/${post.id}`, body) : api.post<PostDto>('/posts', { ...body, clientToken: token.current });
    },
    {
      success: () => (post ? 'Plan saved.' : `On your calendar for ${dates.full(planTime(form, form.accounts[0]!, dates.timezone)!)}.`),
      // Closes once it is saved. The calendar behind it catches up a moment later.
      onSuccess: () => {
        if (ideaId) ideas.remove(ideaId);
        close();
      },
    },
  );
  const chosen = accounts.filter((a) => form.accounts.includes(a.id));
  const settled = new Set(post?.targets.filter((t) => !isOpen(t)).map((t) => t.accountId));
  const summary = [
    planTime(form, '', dates.timezone) && dates.inText(planTime(form, '', dates.timezone)!).replace(/^./, (c) => c.toUpperCase()),
    chosen.length === 1 ? chosen[0]!.label : chosen.length > 1 && (chosen.length === accounts.length ? 'all accounts' : `${chosen.length} accounts`),
  ].filter(Boolean);
  const timeError = (id: string) => (!planTime(form, id, dates.timezone) ? 'Choose a date and time.' : isPast(form, id, dates.timezone, post) ? 'That time has already passed.' : undefined);
  const ready = form.title.trim() !== '' && chosen.length > 0 && chosen.every((a) => !timeError(a.id));
  const toggle = (id: string) =>
    patch({
      accounts: form.accounts.includes(id) ? form.accounts.filter((x) => x !== id) : [...form.accounts, id],
      ...(form.own && !form.own[id] ? { own: { ...form.own, [id]: form.when } } : {}),
    });

  return (
    <Dialog
      keep={form.title !== initial.title || form.notes !== initial.notes}
      open={open}
      onOpenChange={close}
      title={title}
      footer={
        <>
          {system?.storage.configured && (
            <Button
              variant="ghost"
              className="mr-auto -ml-2 text-muted"
              onClick={() => {
                close();
                void navigate(post ? `/compose/${post.id}` : `/compose?date=${form.when.date}&time=${form.when.time}&accounts=${form.accounts.join(',')}`);
              }}
            >
              <Upload /> Upload and auto-post
            </Button>
          )}
          {!post && !ideaId && !system?.storage.configured && (
            <Button
              variant="ghost"
              className="mr-auto -ml-2 text-muted"
              disabled={!form.title.trim() || ideas.saving}
              onClick={() =>
                ideas.add({ title: line.finish(), notes: form.notes.trim() }, () => {
                  toast.success('Kept in Ideas.', { action: { label: 'Open', onClick: () => void navigate('/ideas') } });
                  close();
                })
              }
            >
              <Lightbulb /> Keep as idea
            </Button>
          )}
          <Button variant="primary" type="submit" form="plan" loading={save.isPending}>
            {post ? 'Save' : 'Add to calendar'}
          </Button>
        </>
      }
    >
      <form
        id="plan"
        noValidate
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          setStrict(true);
          const title = line.finish();
          if (!ready || !title.trim() || save.isPending) return;
          if (!post) localStorage.setItem(LAST_USED, JSON.stringify(form.accounts));
          save.mutate({ ...form, title });
        }}
      >
        <div>
          <Field
            label="What are you posting?"
            error={strict && !form.title.trim() ? 'Give it a name you will recognise.' : undefined}
            hint={line.on && !line.reading && !line.understood && !speech.listening ? 'Or say it all at once: “Goa vlog kal shaam 7 baje dono insta”.' : undefined}
          >
            {(ids) => (
              <div className="relative">
                <Input
                  {...ids}
                  autoFocus={!post}
                  maxLength={200}
                  autoComplete="off"
                  placeholder="Goa vlog, part 1"
                  className={cn(!post && speech.supported && 'pr-10')}
                  value={form.title}
                  onChange={(e) => line.type(e.target.value)}
                  onBlur={() => !speech.listening && line.finish()}
                  // The first Enter shows what was understood, the next one saves it.
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter' || !line.reading) return;
                    e.preventDefault();
                    line.finish();
                  }}
                />
                {!post && <SpeakButton speech={speech} className="absolute top-0.5 right-0.5" />}
              </div>
            )}
          </Field>
          {(line.reading || line.understood) && !speech.listening && (
            <p className="mt-1.5 flex min-h-4 items-center gap-2 text-xs text-muted" role="status">
              <Check className="size-3.5 shrink-0 text-good" />
              <span className="min-w-0 truncate">{summary.join(', ')}</span>
              {line.understood && (
                <button type="button" className="ml-auto inline-flex shrink-0 items-center gap-1 underline-offset-4 hover:text-text hover:underline" onClick={line.takeBack}>
                  <Undo2 className="size-3.5" /> Undo
                </button>
              )}
            </p>
          )}
          <Listening speech={speech}>Say what, when and where</Listening>
        </div>

        <div role="group" aria-label="Where">
          <p className="mb-1.5 text-[13px] font-medium">Where</p>
          <div className="grid grid-cols-2 gap-2">
            {accounts.map((a) => {
              const [on, done] = [form.accounts.includes(a.id), settled.has(a.id)];
              return (
                <button
                  key={a.id}
                  type="button"
                  aria-pressed={on || done}
                  disabled={done}
                  onClick={() => toggle(a.id)}
                  className={cn('flex min-w-0 items-center gap-2 rounded-lg px-3 py-2.5 text-left text-[13px] transition-[background-color,box-shadow] disabled:opacity-60', on || done ? 'bg-fill-strong font-medium shadow-[inset_0_0_0_1.5px_var(--text)]' : 'bg-fill text-muted hover:bg-fill-strong hover:text-text')}
                >
                  <AccountAvatar account={a} size={24} />
                  <span className="min-w-0 flex-1 truncate">{a.label}</span>
                  {(on || done) && <Check className="size-3.5 shrink-0" aria-label={done ? 'Already posted' : undefined} />}
                </button>
              );
            })}
          </div>
          {strict && !chosen.length && (
            <p role="alert" className="mt-1.5 text-xs text-bad">
              Choose at least one account.
            </p>
          )}
        </div>

        <div>
          {form.own ? (
            <div className="space-y-4">
              {chosen.map((a) => (
                <div key={a.id}>
                  <p className="mb-2 flex items-center gap-2 text-[13px] text-muted">
                    <AccountAvatar account={a} size={20} /> {a.label}
                  </p>
                  <DateTimeFields value={form.own![a.id]!} onChange={(v) => patch({ own: { ...form.own, [a.id]: v } })} error={timeError(a.id)} />
                </div>
              ))}
            </div>
          ) : (
            <DateTimeFields value={form.when} onChange={(when) => patch({ when })} error={chosen[0] ? timeError(chosen[0].id) : undefined} />
          )}
          {good.length > 0 && !form.own && (
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5" role="group" aria-label="Good times">
              <span className="mr-0.5 text-xs text-faint">{good[0]!.lift ? 'Does best' : 'Your usual hour'}</span>
              {good.map((g) => {
                const when = dates.parts(g.at);
                const on = when.date === form.when.date && when.time === form.when.time;
                return (
                  <button
                    key={g.at}
                    type="button"
                    aria-pressed={on}
                    title={g.lift ? `Your posts at this time get ${times(g.lift)} the views of your others` : 'When you usually post'}
                    onClick={() => patch({ when })}
                    className={cn('h-7 rounded-full px-2.5 text-xs font-medium transition-colors', on ? 'bg-primary text-on-primary' : 'bg-fill text-muted hover:bg-fill-strong hover:text-text')}
                  >
                    {dates.chip(g.at)}
                    {g.lift && <span className={cn('ml-1.5', on ? 'opacity-70' : 'text-good')}>{times(g.lift)}</span>}
                  </button>
                );
              })}
            </div>
          )}
          {chosen.length > 1 && (
            <button
              type="button"
              className="mt-2 text-xs text-muted underline underline-offset-4 hover:text-text"
              onClick={() => patch(form.own ? { own: null, when: form.own[chosen[0]!.id]! } : { own: Object.fromEntries(chosen.map((a) => [a.id, form.when])) })}
            >
              {form.own ? 'Use one time for all' : 'Different time for each account'}
            </button>
          )}
        </div>

        <Field label="Caption or notes" aside="Optional">
          {(ids) => <Textarea {...ids} className="max-h-60 min-h-20" maxLength={10_000} value={form.notes} onChange={(e) => patch({ notes: e.target.value })} />}
        </Field>
      </form>
    </Dialog>
  );
}
