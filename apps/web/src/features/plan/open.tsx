import type { TargetDto } from '@scc/shared';
import { CalendarPlus } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { create } from 'zustand';
import { Button } from '@/components/ui/button.tsx';
import type { Moment } from './state.ts';

export interface PlanRequest extends Partial<Moment> {
  /** Edits this post instead of adding one. */
  postId?: string;
  accounts?: string[];
  title?: string;
  notes?: string;
  /** The idea this plan comes from. It leaves the list once it is planned. */
  ideaId?: string;
}
interface PlanState {
  request: PlanRequest | null;
  /** Counts openings, so each one starts from a fresh form. */
  turn: number;
  isOpen: boolean;
  open: (request?: PlanRequest) => void;
  close: () => void;
}
/** One dialog for the whole app, opened from the calendar, the menus and the keyboard. */
export const usePlan = create<PlanState>((set) => ({
  request: null,
  turn: 0,
  isOpen: false,
  open: (request = {}) => set((s) => ({ request, turn: s.turn + 1, isOpen: true })),
  close: () => set({ isOpen: false }),
}));

export function PlanButton({ children = 'Plan a post', request, ...props }: { children?: ReactNode; request?: PlanRequest } & ComponentProps<typeof Button>) {
  const open = usePlan((s) => s.open);
  return (
    <Button onClick={() => open(request)} {...props}>
      <CalendarPlus /> {children}
    </Button>
  );
}

/** Opens a post in the form that fits it. */
export function useEditPost(): (t: TargetDto) => void {
  const open = usePlan((s) => s.open);
  const navigate = useNavigate();
  return (t) => (t.publishMethod === 'manual' && t.mediaAssetId === null ? open({ postId: t.postId, accounts: [t.accountId] }) : void navigate(`/compose/${t.postId}?account=${t.accountId}`));
}
