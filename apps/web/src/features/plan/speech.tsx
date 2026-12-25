import { Mic, Square } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button.tsx';
import { Segmented } from '@/components/ui/fields.tsx';
import { Tip } from '@/components/ui/overlays.tsx';
import { cn } from '@/lib/cn.ts';

/** The part of the Web Speech API that is used. The browser turns speech into text itself, and TypeScript does not know it yet. */
interface Recognition {
  lang: string;
  interimResults: boolean;
  onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void;
  onerror: (e: { error: string }) => void;
  onend: () => void;
  start: () => void;
  stop: () => void;
  abort: () => void;
}
type Lang = 'hi-IN' | 'en-IN';
const LANG = 'scc-speech';
const Recognizer = (globalThis as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition }).SpeechRecognition ?? (globalThis as { webkitSpeechRecognition?: new () => Recognition }).webkitSpeechRecognition;

const PROBLEM: Record<string, string> = {
  'not-allowed': 'Allow the microphone for this site, then try again.',
  'audio-capture': 'No microphone was found.',
  'no-speech': 'Nothing was heard. Try again, a little closer to the microphone.',
};

/** Speaks into a text box. `onText` gets the words as they come, and `done` with the last ones. */
export function useSpeech(onText: (text: string, done: boolean) => void) {
  const [listening, setListening] = useState(false);
  const [lang, setLang] = useState<Lang>(() => (localStorage.getItem(LANG) === 'en-IN' ? 'en-IN' : 'hi-IN'));
  const current = useRef<Recognition | null>(null);
  const handler = useRef(onText);
  handler.current = onText;

  const stop = useCallback(() => current.current?.stop(), []);
  const start = useCallback((language: Lang) => {
    if (!Recognizer) return;
    current.current?.abort();
    const r = new Recognizer();
    current.current = r;
    let text = '';
    r.lang = language;
    r.interimResults = true;
    r.onresult = (e) => {
      text = Array.from(e.results, (part) => part[0]?.transcript ?? '').join(' ').replace(/\s+/g, ' ').trim();
      if (current.current === r && text) handler.current(text, false);
    };
    r.onerror = (e) => {
      if (current.current === r && e.error !== 'aborted') toast.error(PROBLEM[e.error] ?? 'This browser could not listen just now. Type it instead.');
    };
    r.onend = () => {
      if (current.current !== r) return;
      current.current = null;
      setListening(false);
      if (text) handler.current(text, true);
    };
    try {
      r.start();
      setListening(true);
    } catch {
      current.current = null;
      setListening(false);
    }
  }, []);
  useEffect(
    () => () => {
      const r = current.current;
      current.current = null;
      r?.abort();
    },
    [],
  );
  const choose = (next: Lang) => {
    setLang(next);
    localStorage.setItem(LANG, next);
    if (listening) start(next);
  };
  return { supported: Boolean(Recognizer), listening, lang, setLang: choose, start: () => start(lang), stop };
}
type Speech = ReturnType<typeof useSpeech>;

/** Sits at the right end of a text box. */
export function SpeakButton({ speech, className }: { speech: Speech; className?: string }) {
  if (!speech.supported) return null;
  return (
    <Tip label={speech.listening ? 'Stop' : 'Say it instead'}>
      <Button variant="ghost" size="iconSm" aria-label={speech.listening ? 'Stop listening' : 'Say it instead'} aria-pressed={speech.listening} className={cn(speech.listening && 'text-bad hover:text-bad', className)} onClick={speech.listening ? speech.stop : speech.start}>
        {speech.listening ? <Square className="fill-current" /> : <Mic />}
      </Button>
    </Tip>
  );
}

export function Listening({ speech, children }: { speech: Speech; children: string }) {
  if (!speech.listening) return null;
  return (
    <div className="mt-2 flex items-center gap-2.5 rounded-lg bg-fill py-1.5 pr-1.5 pl-3 text-[13px]" role="status">
      <span className="relative flex size-2 shrink-0">
        <span className="absolute inset-0 animate-ping rounded-full bg-bad opacity-60" />
        <span className="size-2 rounded-full bg-bad" />
      </span>
      <span className="min-w-0 flex-1 text-muted">{children}</span>
      <Segmented<Lang> label="Language you speak" size="sm" value={speech.lang} onChange={speech.setLang} options={[{ value: 'hi-IN', label: 'हिन्दी' }, { value: 'en-IN', label: 'English' }]} />
    </div>
  );
}
