import { parseVideos, videoKey, type AccountDto, type IdeaDto } from '@scc/shared';
import { Copy, FileUp } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button.tsx';
import { Textarea } from '@/components/ui/fields.tsx';
import { Dialog } from '@/components/ui/overlays.tsx';
import { copyText } from '@/features/posts/actions.tsx';
import { messageOf } from '@/lib/api.ts';
import { useImport } from './data.ts';
import { promptFor } from './prompt.ts';

const count = (n: number) => `${n} ${n === 1 ? 'video' : 'videos'}`;

/** One prompt out, one answer back in. */
export function ImportDialog({ ideas, accounts, making = false, onClose }: { ideas: IdeaDto[]; accounts: AccountDto[]; /** Asks only about what is being made. */ making?: boolean; onClose: () => void }) {
  const [text, setText] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const save = useImport();
  const read = useMemo(() => parseVideos(text), [text]);
  const fresh = useMemo(() => {
    const known = new Set(ideas.map((i) => videoKey({ ...i, name: i.title })));
    return read.videos.filter((v) => !known.has(videoKey(v))).length;
  }, [read, ideas]);
  const n = read.videos.length;
  const submit = () => {
    if (!n || save.isPending) return;
    save.mutate(read.videos, {
      onSuccess: (r) => {
        toast.success(r.added || r.changed ? [r.added && `${count(r.added)} added`, r.changed && `${count(r.changed)} updated`].filter(Boolean).join(', ') + '.' : 'Nothing new. Your list is up to date.');
        onClose();
      },
      onError: (err) => toast.error(messageOf(err)),
    });
  };
  const problem = text.trim() && !n ? 'No videos found in this. Copy the whole answer, from the first { to the last }.' : read.cut ? 'The end of the answer is missing. What is there will be saved. Ask for the rest and paste it here too.' : read.unread ? `${count(read.unread)} could not be read and will be left out.` : null;
  return (
    <Dialog
      open
      keep={text !== ''}
      onOpenChange={onClose}
      title={making ? 'What is being made' : 'Update my videos'}
      footer={
        <>
          <input
            ref={file}
            type="file"
            accept=".json,.txt,.md,application/json,text/plain"
            className="hidden"
            aria-label="File with videos"
            onChange={(e) => {
              const [chosen] = e.target.files ?? [];
              e.target.value = '';
              if (chosen && chosen.size > 2_000_000) toast.error('That file is too large for a list of videos.');
              else void chosen?.text().then(setText);
            }}
          />
          <Button variant="ghost" className="sm:mr-auto" onClick={() => file.current?.click()}>
            <FileUp /> Choose a file
          </Button>
          <Button variant="primary" disabled={!n} loading={save.isPending} onClick={submit}>
            {n ? `Save ${count(n)}` : 'Save'}
          </Button>
        </>
      }
    >
      <ol className="space-y-6">
        <li>
          <h3 className="text-[13px] font-medium">1. Send this to the chat where you make your videos</h3>
          <p className="mt-1 mb-3 text-[13px] text-muted">It already names the videos listed here, so the answer only brings what is new or changed.</p>
          <Button onClick={() => void copyText(promptFor(accounts, ideas, making), 'Prompt')}>
            <Copy /> Copy the prompt
          </Button>
        </li>
        <li>
          <label htmlFor="answer" className="block text-[13px] font-medium">
            2. Paste the answer and press Enter
          </label>
          <Textarea
            id="answer"
            autoFocus
            spellCheck={false}
            className="mt-2 h-40 max-h-[40dvh] font-mono text-xs"
            placeholder="Paste here"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || !n) return;
              e.preventDefault();
              submit();
            }}
          />
          <p role="status" className="mt-2 min-h-5 text-[13px] text-muted">
            {n > 0 && (
              <span className="text-text">
                {[fresh && `${count(fresh)} new`, n - fresh && `${count(n - fresh)} already listed`].filter(Boolean).join(', ')}.{' '}
              </span>
            )}
            {problem ?? (n > 0 && 'Your ticks stay as they are.')}
          </p>
        </li>
      </ol>
    </Dialog>
  );
}
