import { Copy } from 'lucide-react';
import { Button } from '@/components/ui/button.tsx';
import { copyText } from '@/features/posts/actions.tsx';
import { cn } from '@/lib/cn.ts';
import type { Text } from './texts.ts';

/** Each text with its own copy button. Short ones show a single line. */
export function CopyTexts({ texts, short = false }: { texts: Text[]; short?: boolean }) {
  return (
    <div className={short ? 'space-y-1.5' : 'space-y-4'}>
      {texts.map(([label, text]) => (
        <section key={label} aria-label={label} className={cn(short && 'flex items-center gap-2 rounded-lg bg-fill py-1.5 pr-1.5 pl-3')}>
          <header className={cn('flex items-center justify-between', short ? 'min-w-0 flex-1' : 'mb-1.5')}>
            <div className="min-w-0">
              <h4 className={short ? 'text-xs text-faint' : 'text-[13px] font-medium'}>{label}</h4>
              {short && <p className="truncate text-[13px]">{text}</p>}
            </div>
            <Button size={short ? 'iconSm' : 'xs'} variant={short ? 'ghost' : 'secondary'} className="shrink-0" aria-label={`Copy ${label.toLowerCase()}`} onClick={() => void copyText(text, label)}>
              <Copy /> {!short && 'Copy'}
            </Button>
          </header>
          {!short && <p className="max-h-52 overflow-y-auto rounded-lg bg-fill px-3 py-2.5 text-[13px] leading-relaxed break-words whitespace-pre-line text-muted">{text}</p>}
        </section>
      ))}
    </div>
  );
}
