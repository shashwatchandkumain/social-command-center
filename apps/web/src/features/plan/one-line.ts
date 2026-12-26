import { parseQuick, type AccountDto, type QuickPlan, type UserSettings } from '@scc/shared';
import { useRef, useState } from 'react';
import type { PlanForm } from './state.ts';

type Fields = Pick<PlanForm, 'when' | 'accounts' | 'own'>;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Lets the title hold the whole plan, as in "Goa vlog kal shaam 7 baje dono insta". The date and the
 * accounts below follow while it is being written, and the title keeps only the name once it is done.
 */
export function useOneLine(form: PlanForm, setForm: (change: (f: PlanForm) => PlanForm) => void, options: { accounts: AccountDto[]; settings: UserSettings; enabled: boolean }) {
  const { accounts, settings, enabled } = options;
  const [on, setOn] = useState(enabled);
  const [read, setRead] = useState<QuickPlan | null>(null);
  const [undo, setUndo] = useState<{ text: string; fields: Fields } | null>(null);
  /** The fields as they were before any words changed them. */
  const before = useRef<Fields>({ when: form.when, accounts: form.accounts, own: form.own });
  const parse = (text: string) => parseQuick(text, { accounts, now: new Date(), zone: settings.timezone, defaultTime: settings.defaultTime });

  /** Follows the words. A field the user has set by hand since stays, until the words say something new about it. */
  function type(text: string): void {
    if (!on) return setForm((f) => ({ ...f, title: text }));
    const next = parse(text);
    if (next.when && !read?.when) before.current = { ...before.current, when: form.when, own: form.own };
    if (next.accounts && !read?.accounts) before.current.accounts = form.accounts;
    const change: Partial<PlanForm> = { title: text };
    if (!same(next.when, read?.when ?? null)) Object.assign(change, next.when ? { when: next.when, own: null } : { when: before.current.when, own: before.current.own });
    if (!same(next.accounts, read?.accounts ?? null)) change.accounts = next.accounts ?? before.current.accounts;
    setRead(next.when || next.accounts ? next : null);
    setUndo(null);
    setForm((f) => ({ ...f, ...change }));
  }

  /** Takes the understood words out of the title. Returns the title that is left. */
  function finish(text = form.title): string {
    const done = on ? parse(text) : null;
    if (!done || (!done.when && !done.accounts)) return text;
    setUndo({ text, fields: { ...before.current } });
    setRead(null);
    setForm((f) => ({ ...f, title: done.title }));
    return done.title;
  }

  /** The words were part of the name after all. */
  function takeBack(): void {
    if (!undo) return;
    setOn(false);
    setUndo(null);
    setForm((f) => ({ ...f, ...undo.fields, title: undo.text }));
  }
  /** The name alone, while the rest of the line is still in it. */
  const name = read?.title ?? form.title;
  /** A video was chosen, so there is nothing left to understand. */
  function settle(): void {
    setRead(null);
    setUndo(null);
  }
  return { name, settle, type, finish, takeBack, reading: read !== null, understood: undo !== null, on };
}
