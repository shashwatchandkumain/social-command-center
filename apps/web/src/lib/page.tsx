import { lazy, useState, type ComponentType } from 'react';

/**
 * A page whose code comes separately. Once the code is here the page is drawn at once. `lazy` alone would still
 * show the loading sign first, and React keeps that on screen for a third of a second.
 */
export function page(get: () => Promise<{ default: ComponentType }>) {
  let ready: ComponentType | null = null;
  const load = async () => {
    const m = await get();
    ready = m.default;
    return m;
  };
  const Later = lazy(load);
  function Page() {
    // Chosen once: switching while the page is open would start it over.
    const [Now] = useState(() => ready ?? Later);
    return <Now />;
  }
  return Object.assign(Page, { load });
}
