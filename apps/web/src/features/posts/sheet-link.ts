import { useCallback } from 'react';
import { useSearchParams } from 'react-router';

/** The open post lives in the address, so Back closes it and the link can be bookmarked. */
export function useOpenPost(): (id: string | null) => void {
  const [, setParams] = useSearchParams();
  return useCallback(
    (id) =>
      setParams(
        (p) => {
          const next = new URLSearchParams(p);
          if (id) next.set('post', id);
          else next.delete('post');
          return next;
        },
        { preventScrollReset: true, replace: id === null },
      ),
    [setParams],
  );
}
