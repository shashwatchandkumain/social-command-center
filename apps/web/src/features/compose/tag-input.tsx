import { X } from 'lucide-react';
import { useState, type KeyboardEvent } from 'react';
import { cn } from '@/lib/cn.ts';

/** Words as removable chips. Enter, comma or paste adds; Backspace takes the last one back for editing. */
export function TagInput(props: {
  id?: string;
  value: string[];
  onChange: (v: string[]) => void;
  parse: (text: string) => string[];
  prefix?: string;
  placeholder?: string;
  splitOnSpace?: boolean;
  'aria-describedby'?: string;
  'aria-invalid'?: true;
}) {
  const [text, setText] = useState('');
  const add = (raw: string) => {
    const known = new Set(props.value.map((v) => v.toLowerCase()));
    const fresh = props.parse(raw).filter((t) => !known.has(t.toLowerCase()));
    if (fresh.length) props.onChange([...props.value, ...fresh]);
    setText('');
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if ((e.key === 'Enter' || e.key === ',' || (props.splitOnSpace && e.key === ' ')) && text.trim()) {
      e.preventDefault();
      add(text);
    } else if (e.key === 'Enter') e.preventDefault();
    else if (e.key === 'Backspace' && !text && props.value.length) {
      e.preventDefault();
      setText(props.value.at(-1)!);
      props.onChange(props.value.slice(0, -1));
    }
  };
  return (
    <div className={cn('flex min-h-9 flex-wrap items-center gap-1.5 rounded-lg border border-transparent bg-fill px-2 py-1.5 focus-within:border-focus', props['aria-invalid'] && 'border-bad')}>
      {props.value.map((t, i) => (
        <span key={t} className="flex h-6 max-w-full items-center gap-1 rounded-[5px] border bg-raised pr-0.5 pl-2 text-xs">
          <span className="truncate">{props.prefix}{t}</span>
          <button type="button" aria-label={`Remove ${t}`} className="grid size-5 place-items-center rounded text-faint hover:text-text" onClick={() => props.onChange(props.value.filter((_, j) => j !== i))}>
            <X className="size-3" />
          </button>
        </span>
      ))}
      <input
        id={props.id}
        aria-describedby={props['aria-describedby']}
        aria-invalid={props['aria-invalid']}
        value={text}
        placeholder={props.value.length ? undefined : props.placeholder}
        onChange={(e) => (e.target.value.includes(',') ? add(e.target.value) : setText(e.target.value))}
        onKeyDown={onKey}
        onBlur={() => text.trim() && add(text)}
        onPaste={(e) => {
          const pasted = e.clipboardData.getData('text');
          if (/[,\n#]/.test(pasted) || (props.splitOnSpace && /\s/.test(pasted.trim()))) {
            e.preventDefault();
            add(text + pasted);
          }
        }}
        autoCapitalize="none"
        className="h-6 min-w-28 flex-1 bg-transparent px-1 text-[13px] outline-none placeholder:text-faint max-sm:text-base"
      />
    </div>
  );
}
