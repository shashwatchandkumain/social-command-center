import type { IdeaDto, IdeaInput, IdeaStage } from '@scc/shared';
import { CheckCheck, Clapperboard, ClipboardPaste, Copy, Lightbulb, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { AccountAvatar } from '@/components/platform.tsx';
import { Button } from '@/components/ui/button.tsx';
import { Field, Input, Segmented, Select, Textarea } from '@/components/ui/fields.tsx';
import { Card, Empty, LoadError, PageHeader, Skeleton } from '@/components/ui/misc.tsx';
import { Dialog } from '@/components/ui/overlays.tsx';
import { useIdeas, useSaveIdea } from '@/features/ideas/data.ts';
import { ImportDialog } from '@/features/ideas/import-dialog.tsx';
import { categoryOf, listOf, type Shown } from '@/features/ideas/lists.ts';
import { promptFor } from '@/features/ideas/prompt.ts';
import { shared } from '@/features/ideas/shared.ts';
import { VideoDialog } from '@/features/ideas/video-dialog.tsx';
import { STAGE_NAME, Videos } from '@/features/ideas/videos.tsx';
import { Listening, SpeakButton, useSpeech } from '@/features/plan/speech.tsx';
import { copyText } from '@/features/posts/actions.tsx';
import { cn } from '@/lib/cn.ts';
import { useAccounts } from '@/lib/queries.ts';

const LISTS: Array<{ value: Shown; label: string; sub: string; empty: string; hint: string }> = [
  { value: 'idea', label: 'Ideas', sub: 'Ideas and scripts. Write it down now, make it later.', empty: 'No ideas yet', hint: 'Write the first one above. On a phone with this app installed, you can also share a Reel or a Short to it.' },
  { value: 'making', label: 'Making', sub: 'What is being made right now.', empty: 'Nothing being made', hint: 'Start one from your ideas, or bring over what Claude is working on.' },
  { value: 'ready', label: 'Ready', sub: 'Finished videos, and where each one still has to go.', empty: 'Nothing waiting', hint: 'Finished videos that are not uploaded everywhere yet show up here.' },
  { value: 'up', label: 'Uploaded', sub: 'Videos that are up everywhere they should be.', empty: 'Nothing uploaded yet', hint: 'A video comes here once it is up. Ones already on your accounts are found by their title.' },
  { value: 'hidden', label: 'Hidden', sub: 'Videos you do not want to see.', empty: 'Nothing hidden', hint: '' },
];
type Draft = Pick<IdeaInput, 'title' | 'notes' | 'stage'> & Partial<Pick<IdeaDto, 'id' | 'series' | 'part' | 'details'>>;

export default function Ideas() {
  const [params, setParams] = useSearchParams();
  const { data: all, error, refetch } = useIdeas();
  const { data: accounts } = useAccounts();
  const [importing, setImporting] = useState<'all' | 'making' | null>(null);
  const [category, setCategory] = useState('');
  const [accountId, setAccountId] = useState('');
  const [editing, setEditing] = useState<Draft | null>(null);
  const save = useSaveIdea();

  useEffect(() => {
    const draft = shared(params);
    if (!draft) return;
    setEditing(draft);
    setParams({ show: 'idea' }, { replace: true });
  }, [params, setParams]);

  const account = accounts?.find((a) => a.id === accountId);
  const of = (s: Shown, videos = all ?? []) => videos.filter((v) => listOf(v, account?.id) === s);
  const asked = LISTS.find((l) => l.value === params.get('show'));
  const list = asked ?? LISTS.find((l) => l.value === (of('ready').length ? 'ready' : 'idea'))!;
  const shown = list.value;
  const show = (to: Shown) => {
    setCategory('');
    setParams({ show: to }, { replace: true });
  };
  const listed = of(shown);
  const categories = [...new Set(listed.filter((v) => v.series || v.details.category).map(categoryOf))].sort();
  const chosen = categories.includes(category) ? category : '';
  const visible = chosen ? listed.filter((v) => categoryOf(v) === chosen) : listed;
  const open = all?.find((v) => v.id === params.get('video'));
  const setOpen = (v: IdeaDto | null) => setParams({ show: shown, ...(v && { video: v.id }) }, { replace: true });

  return (
    <>
      <PageHeader
        title="Ideas"
        sub={list.sub}
        actions={
          <>
            {(shown === 'making' || shown === 'ready') && (
              <Button onClick={() => setEditing({ title: '', notes: '', stage: shown })}>
                <Plus /> Add
              </Button>
            )}
            {shown !== 'making' && (
              <Button onClick={() => setImporting('all')}>
                <ClipboardPaste /> Update list
              </Button>
            )}
          </>
        }
      />
      <div className="-mx-4 mb-4 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:px-0">
        <Segmented
          label="List"
          className="max-sm:flex max-sm:w-max max-sm:min-w-full"
          value={shown}
          onChange={show}
          options={LISTS.filter((l) => l.value !== 'hidden' || shown === 'hidden' || of('hidden').length).map((l) => ({
            value: l.value,
            label: (
              <>
                {l.label} <span className="text-faint">{of(l.value).length}</span>
              </>
            ),
          }))}
        />
      </div>
      {error && !all ? (
        <Card>
          <LoadError error={error} retry={() => void refetch()} />
        </Card>
      ) : !all || !accounts ? (
        <Skeleton className="h-64 rounded-xl" />
      ) : (
        <>
          {shown === 'idea' && <QuickAdd onAdd={(title) => save.add({ title })} />}
          {shown === 'making' && (
            <Card className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-3 px-5 py-4 max-sm:px-4">
              <div className="min-w-52 flex-1">
                <h2 className="text-sm font-semibold">What is Claude working on?</h2>
                <p className="mt-0.5 text-[13px] text-muted">Copy a prompt for your video chat, then paste its answer.</p>
              </div>
              <div className="flex gap-2">
                <Button variant="primary" onClick={() => void copyText(promptFor(accounts, all, true), 'Prompt')}>
                  <Copy /> Copy prompt
                </Button>
                <Button onClick={() => setImporting('making')}>
                  <ClipboardPaste /> Paste answer
                </Button>
              </div>
            </Card>
          )}
          {shown !== 'idea' && all.length > 0 && (
            <div className="mb-5 flex items-center gap-3">
              <div className="no-scrollbar flex min-w-0 flex-1 gap-1.5 overflow-x-auto" role="group" aria-label="Category">
                {categories.length > 1 &&
                  ['', ...categories].map((c) => (
                    <button key={c} aria-pressed={chosen === c} onClick={() => setCategory(c)} className={cn('h-9 shrink-0 rounded-full px-3.5 text-[13px] font-medium transition-colors', chosen === c ? 'bg-primary text-on-primary' : 'bg-fill text-muted hover:bg-fill-strong hover:text-text')}>
                      {c || 'All'} <span className="opacity-60 max-sm:hidden">{c ? listed.filter((v) => categoryOf(v) === c).length : listed.length}</span>
                    </button>
                  ))}
              </div>
              <Select
                aria-label="Account"
                className="w-44 shrink-0 max-sm:w-36 max-sm:text-[13px]"
                value={account?.id ?? 'all'}
                onChange={(v) => setAccountId(v === 'all' ? '' : v)}
                options={[{ value: 'all', label: 'All accounts' }, ...accounts.map((a) => ({ value: a.id, label: a.label, icon: <AccountAvatar account={a} size={20} /> }))]}
              />
            </div>
          )}
          {visible.length ? (
            <Videos key={shown} videos={visible} all={all} shown={shown} account={account} accounts={accounts} onOpen={(v) => (v.stage === 'idea' && !v.series ? setEditing(v) : setOpen(v))} onEdit={setEditing} />
          ) : (
            <Card>
              <Empty
                icon={shown === 'idea' ? <Lightbulb /> : shown === 'ready' ? <CheckCheck /> : <Clapperboard />}
                title={list.empty}
                action={
                  shown === 'ready' && !all.some((v) => v.series) ? (
                    <Button variant="primary" onClick={() => setImporting('all')}>
                      Add my videos
                    </Button>
                  ) : undefined
                }
              >
                {list.hint}
              </Empty>
            </Card>
          )}
        </>
      )}
      {open && accounts && <VideoDialog video={open} accounts={accounts} onClose={() => setOpen(null)} onEdit={() => setEditing(open)} />}
      {importing && <ImportDialog ideas={all ?? []} accounts={accounts ?? []} making={importing === 'making'} onClose={() => setImporting(null)} />}
      {editing && (
        <Editor
          draft={editing}
          categories={[...new Set((all ?? []).map((v) => v.details.category).filter((c) => c !== undefined))]}
          onClose={() => setEditing(null)}
          onSave={({ id, ...rest }) => {
            if (id) save.change(id, rest);
            else save.add(rest, () => show(rest.stage));
            setEditing(null);
          }}
        />
      )}
    </>
  );
}

function QuickAdd({ onAdd }: { onAdd: (title: string) => void }) {
  const [text, setText] = useState('');
  const speech = useSpeech((heard) => setText(heard.slice(0, 200)));
  return (
    <form
      className="mb-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!text.trim()) return;
        speech.stop();
        onAdd(text);
        setText('');
      }}
    >
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Input aria-label="New idea" placeholder="What could you make?" autoComplete="off" maxLength={200} className={cn('h-11 px-4 text-sm', speech.supported && 'pr-12')} value={text} onChange={(e) => setText(e.target.value)} />
          <SpeakButton speech={speech} className="absolute top-1.5 right-1.5" />
        </div>
        <Button type="submit" variant="primary" size="lg" disabled={!text.trim()}>
          Add
        </Button>
      </div>
      <Listening speech={speech}>Say your idea</Listening>
    </form>
  );
}

const TEXTS = [
  { key: 'youtubeTitle', label: 'YouTube title', max: 200 },
  { key: 'description', label: 'YouTube description', max: 6000 },
  { key: 'tags', label: 'YouTube tags', max: 1500 },
  { key: 'caption', label: 'Instagram caption', max: 3000 },
] as const;

function Editor({ draft, categories, onClose, onSave }: { draft: Draft; categories: string[]; onClose: () => void; onSave: (d: Draft) => void }) {
  const [d, setD] = useState(draft);
  const [strict, setStrict] = useState(false);
  const texts = d.details ?? {};
  const setText = (key: keyof typeof texts, value: string) => setD({ ...d, details: { ...texts, [key]: value } });
  // Only what was changed is sent, so a list that is updated meanwhile keeps the rest.
  const changed = Object.fromEntries((['category', 'progress', 'script', ...TEXTS.map((t) => t.key)] as const).filter((k) => (texts[k] ?? '').trim() !== (draft.details?.[k] ?? '')).map((k) => [k, texts[k]!.trim()]));
  return (
    <Dialog
      open
      keep={JSON.stringify(d) !== JSON.stringify(draft)}
      onOpenChange={onClose}
      title={draft.id ? (draft.stage === 'idea' ? 'Idea' : 'Edit video') : draft.stage === 'idea' ? 'New idea' : 'New video'}
      footer={
        <Button variant="primary" type="submit" form="idea">
          Save
        </Button>
      }
    >
      <form
        id="idea"
        noValidate
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          setStrict(true);
          if (d.title.trim()) onSave({ id: d.id, title: d.title.trim(), notes: d.notes.trim(), stage: d.stage, series: d.series?.trim() ?? '', part: d.part ?? null, details: changed });
        }}
      >
        <Field label={d.stage === 'idea' ? 'Idea' : 'Name'} error={strict && !d.title.trim() ? 'Give it a name.' : undefined}>
          {(ids) => <Input {...ids} autoFocus={!d.title} maxLength={200} autoComplete="off" value={d.title} onChange={(e) => setD({ ...d, title: e.target.value })} />}
        </Field>
        <div>
          <p className="mb-1.5 text-[13px] font-medium">Stage</p>
          <Segmented label="Stage" className="flex" value={d.stage} onChange={(stage) => setD({ ...d, stage })} options={(Object.keys(STAGE_NAME) as IdeaStage[]).map((s) => ({ value: s, label: STAGE_NAME[s] }))} />
        </div>
        {d.stage === 'making' && (
          <Field label="How far is it?" aside="Optional">
            {(ids) => <Input {...ids} maxLength={200} autoComplete="off" placeholder="Voice is done, editing left" value={texts.progress ?? ''} onChange={(e) => setText('progress', e.target.value)} />}
          </Field>
        )}
        <Field label={d.stage === 'idea' ? 'Hook, script, links' : 'Notes'} aside="Optional">
          {(ids) => <Textarea {...ids} className={cn('max-h-[40dvh]', d.stage === 'idea' ? 'min-h-40' : 'min-h-20')} maxLength={30_000} value={d.notes} onChange={(e) => setD({ ...d, notes: e.target.value })} />}
        </Field>
        {draft.details?.script && (
          <Field label="Script">{(ids) => <Textarea {...ids} className="max-h-[40dvh] min-h-32" maxLength={30_000} value={texts.script ?? ''} onChange={(e) => setText('script', e.target.value)} />}</Field>
        )}
        <div className="grid grid-cols-[1fr_72px] gap-3 sm:grid-cols-[1fr_72px_140px]">
          <Field label="Series" aside="Optional">
            {(ids) => <Input {...ids} maxLength={120} autoComplete="off" value={d.series ?? ''} onChange={(e) => setD({ ...d, series: e.target.value })} />}
          </Field>
          <Field label="Part">
            {(ids) => <Input {...ids} type="number" inputMode="numeric" min={1} max={999} value={d.part ?? ''} onChange={(e) => setD({ ...d, part: Math.min(999, Math.max(0, Math.floor(e.target.valueAsNumber || 0))) || null })} />}
          </Field>
          <Field label="Category" className="max-sm:col-span-2">
            {(ids) => (
              <>
                <Input {...ids} list="categories" maxLength={40} autoComplete="off" value={texts.category ?? ''} onChange={(e) => setText('category', e.target.value)} />
                <datalist id="categories">
                  {categories.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              </>
            )}
          </Field>
        </div>
        <details className="group" open={d.stage === 'ready'}>
          <summary className="cursor-pointer text-[13px] font-medium">Texts for the upload</summary>
          <div className="mt-3 space-y-4">
            {TEXTS.map((t) => (
              <Field key={t.key} label={t.label}>
                {(ids) =>
                  t.key === 'youtubeTitle' || t.key === 'tags' ? (
                    <Input {...ids} maxLength={t.max} autoComplete="off" value={texts[t.key] ?? ''} onChange={(e) => setText(t.key, e.target.value)} />
                  ) : (
                    <Textarea {...ids} className="max-h-60 min-h-20" maxLength={t.max} value={texts[t.key] ?? ''} onChange={(e) => setText(t.key, e.target.value)} />
                  )
                }
              </Field>
            ))}
          </div>
        </details>
      </form>
    </Dialog>
  );
}
