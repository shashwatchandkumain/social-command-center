import type { IdeaDto, IdeaStage } from '@scc/shared';
import { DndContext, DragOverlay, PointerSensor, useDraggable, useDroppable, useSensor, useSensors } from '@dnd-kit/core';
import { ArrowRight, CalendarPlus, Ellipsis, Lightbulb, Pencil, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Button } from '@/components/ui/button.tsx';
import { Field, Input, Segmented, Textarea } from '@/components/ui/fields.tsx';
import { Card, Empty, LoadError, PageHeader, Skeleton } from '@/components/ui/misc.tsx';
import { Dialog, Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@/components/ui/overlays.tsx';
import { useIdeas, useSaveIdea } from '@/features/ideas/data.ts';
import { shared, type SharedIdea } from '@/features/ideas/shared.ts';
import { usePlan } from '@/features/plan/open.tsx';
import { Listening, SpeakButton, useSpeech } from '@/features/plan/speech.tsx';
import { cn } from '@/lib/cn.ts';
import { ago } from '@/lib/format.ts';

const STAGES: Array<{ value: IdeaStage; label: string; hint: string }> = [
  { value: 'idea', label: 'Ideas', hint: 'Anything you might make' },
  { value: 'making', label: 'Making', hint: 'Shooting or editing now' },
  { value: 'ready', label: 'Ready', hint: 'Finished, only needs a date' },
];
type Draft = SharedIdea & { id?: string };

export default function Ideas() {
  const [params, setParams] = useSearchParams();
  const { data: ideas, error, refetch } = useIdeas();
  const save = useSaveIdea();
  const plan = usePlan((s) => s.open);
  const [stage, setStage] = useState<IdeaStage>('idea');
  const [editing, setEditing] = useState<Draft | null>(null);
  const [dragged, setDragged] = useState<IdeaDto | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  useEffect(() => {
    const draft = shared(params);
    if (!draft) return;
    setEditing(draft);
    setParams({}, { replace: true });
  }, [params, setParams]);

  const of = (s: IdeaStage) => ideas?.filter((i) => i.stage === s) ?? [];
  const card = (i: IdeaDto) => (
    <Idea
      key={i.id}
      idea={i}
      onEdit={() => setEditing(i)}
      onPlan={() => plan({ title: i.title, notes: i.notes, ideaId: i.id })}
      onMove={(to) => save.change(i.id, { stage: to })}
      onDelete={() => save.remove(i.id)}
    />
  );

  return (
    <>
      <PageHeader title="Ideas" sub="Write it down now, give it a date later." />
      <QuickAdd onAdd={(title) => save.add({ title }, () => setStage('idea'))} />
      {error && !ideas ? (
        <Card>
          <LoadError error={error} retry={() => void refetch()} />
        </Card>
      ) : !ideas ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {STAGES.map((s) => (
            <Skeleton key={s.value} className="h-64 rounded-xl max-lg:not-first:hidden" />
          ))}
        </div>
      ) : (
        <>
          <Segmented className="mb-4 flex lg:hidden" label="Stage" value={stage} onChange={setStage} options={STAGES.map((s) => ({ value: s.value, label: <>{s.label} <span className="text-faint">{of(s.value).length}</span></> }))} />
          <DndContext
            sensors={sensors}
            onDragStart={(e) => setDragged(ideas.find((i) => i.id === e.active.id) ?? null)}
            onDragCancel={() => setDragged(null)}
            onDragEnd={(e) => {
              setDragged(null);
              const to = e.over?.id as IdeaStage | undefined;
              if (to && dragged && dragged.stage !== to) save.change(dragged.id, { stage: to });
            }}
          >
            <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-3">
              {STAGES.map((s) => (
                <Column key={s.value} stage={s} count={of(s.value).length} dragging={dragged !== null} className={cn(stage !== s.value && 'max-lg:hidden')}>
                  {of(s.value).map(card)}
                </Column>
              ))}
            </div>
            <DragOverlay dropAnimation={null}>{dragged && <div className="rotate-1 rounded-xl bg-raised p-4 text-sm font-medium shadow-pop">{dragged.title}</div>}</DragOverlay>
          </DndContext>
        </>
      )}
      {editing && (
        <Editor
          draft={editing}
          onClose={() => setEditing(null)}
          onSave={({ id, ...rest }) => {
            if (id) save.change(id, rest);
            else save.add(rest);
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

function Column({ stage, count, dragging, className, children }: { stage: (typeof STAGES)[number]; count: number; dragging: boolean; className?: string; children: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: stage.value });
  return (
    <section ref={setNodeRef} aria-label={stage.label} className={cn('rounded-xl transition-colors lg:min-h-64', dragging && isOver && 'lg:bg-fill lg:shadow-[0_0_0_8px_var(--color-fill)]', className)}>
      <header className="flex items-baseline gap-2 px-1 pb-2.5 max-lg:hidden">
        <h2 className="text-[13px] font-semibold">{stage.label}</h2>
        <span className="text-xs text-faint">{count || stage.hint}</span>
      </header>
      {count ? (
        <ul className="space-y-2">{children}</ul>
      ) : (
        <>
        <div className="h-24 rounded-xl border border-dashed max-lg:hidden" aria-hidden />
        <div className="lg:hidden">
          <Empty icon={<Lightbulb />} title={stage.value === 'idea' ? 'No ideas yet' : 'Nothing here'}>
            {stage.value === 'idea' ? 'Write the first one above. On a phone with this app installed, you can also share a Reel or a Short to it.' : stage.hint}
          </Empty>
        </div>
        </>
      )}
    </section>
  );
}

function Idea({ idea: i, onEdit, onPlan, onMove, onDelete }: { idea: IdeaDto; onEdit: () => void; onPlan: () => void; onMove: (to: IdeaStage) => void; onDelete: () => void }) {
  const { setNodeRef, listeners, isDragging } = useDraggable({ id: i.id });
  const next = STAGES[STAGES.findIndex((s) => s.value === i.stage) + 1];
  return (
    <li ref={setNodeRef} {...listeners} className={cn('group relative rounded-xl bg-surface p-4 pr-3 transition-colors hover:bg-raised lg:cursor-grab', isDragging && 'opacity-40')}>
      <button className="block w-full text-left after:absolute after:inset-0" onClick={onEdit}>
        <span className="block pr-7 text-sm leading-snug font-medium break-words">{i.title}</span>
        {i.notes && <span className="mt-1 line-clamp-3 text-[13px] leading-relaxed break-words whitespace-pre-line text-muted">{i.notes}</span>}
      </button>
      <div className="relative z-10 mt-3 flex items-center gap-1.5">
        <Button size="xs" variant={i.stage === 'ready' ? 'primary' : 'secondary'} onClick={onPlan}>
          <CalendarPlus /> Plan
        </Button>
        {next && (
          <Button size="xs" variant="ghost" onClick={() => onMove(next.value)}>
            {next.label} <ArrowRight />
          </Button>
        )}
        <span className="ml-auto text-2xs text-faint">{ago(i.createdAt)}</span>
      </div>
      <Menu>
        <MenuTrigger asChild>
          <Button variant="ghost" size="iconSm" aria-label={`Actions for ${i.title}`} className="absolute top-2 right-2 z-10">
            <Ellipsis />
          </Button>
        </MenuTrigger>
        <MenuContent>
          <MenuItem onSelect={onEdit}>
            <Pencil /> Edit
          </MenuItem>
          {STAGES.filter((s) => s.value !== i.stage).map((s) => (
            <MenuItem key={s.value} onSelect={() => onMove(s.value)}>
              <ArrowRight /> Move to {s.label}
            </MenuItem>
          ))}
          <MenuSeparator />
          <MenuItem danger onSelect={onDelete}>
            <Trash2 /> Delete
          </MenuItem>
        </MenuContent>
      </Menu>
    </li>
  );
}

function Editor({ draft, onClose, onSave }: { draft: Draft; onClose: () => void; onSave: (d: Draft) => void }) {
  const [d, setD] = useState(draft);
  const [strict, setStrict] = useState(false);
  return (
    <Dialog
      open
      keep={d.title !== draft.title || d.notes !== draft.notes}
      onOpenChange={onClose}
      title={draft.id ? 'Idea' : 'New idea'}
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
          if (d.title.trim()) onSave({ id: d.id, title: d.title.trim(), notes: d.notes.trim(), stage: d.stage });
        }}
      >
        <Field label="Idea" error={strict && !d.title.trim() ? 'Give it a name.' : undefined}>
          {(ids) => <Input {...ids} autoFocus={!d.title} maxLength={200} autoComplete="off" value={d.title} onChange={(e) => setD({ ...d, title: e.target.value })} />}
        </Field>
        <Field label="Hook, script, links" aside="Optional">
          {(ids) => <Textarea {...ids} className="max-h-[40dvh] min-h-32" maxLength={5000} value={d.notes} onChange={(e) => setD({ ...d, notes: e.target.value })} />}
        </Field>
        <div>
          <p className="mb-1.5 text-[13px] font-medium">Stage</p>
          <Segmented label="Stage" className="flex" value={d.stage} onChange={(stage) => setD({ ...d, stage })} options={STAGES.map((s) => ({ value: s.value, label: s.label }))} />
        </div>
      </form>
    </Dialog>
  );
}
