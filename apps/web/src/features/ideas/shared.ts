import type { IdeaDto } from '@scc/shared';

export type SharedIdea = Pick<IdeaDto, 'title' | 'notes' | 'stage'>;

/** What another app hands over when something is shared to this one: often only a link, or a text with a link in it. */
export function shared(params: URLSearchParams): SharedIdea | null {
  const [title, text, url] = ['title', 'text', 'url'].map((k) => params.get(k)?.trim() ?? '') as [string, string, string];
  if (!title && !text && !url) return null;
  const link = url || (/https?:\/\/\S+/.exec(text)?.[0] ?? '');
  const words = text.replace(link, '').trim();
  const name = title || words.split('\n')[0]!.slice(0, 200);
  return { title: name, notes: [words !== name && words, link].filter(Boolean).join('\n'), stage: 'idea' };
}
