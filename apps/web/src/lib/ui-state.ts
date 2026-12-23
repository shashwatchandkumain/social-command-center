import { create } from 'zustand';

const read = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

interface UiState {
  theme: 'dark' | 'light';
  collapsed: boolean;
  setTheme: (theme: 'dark' | 'light') => void;
  toggleSidebar: () => void;
}
/** Look and layout only. Nothing private is ever kept in the browser. */
export const useUi = create<UiState>((set) => ({
  theme: document.documentElement.dataset.theme === 'light' ? 'light' : 'dark',
  collapsed: read('scc-sidebar') === 'collapsed',
  setTheme: (theme) => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', theme === 'light' ? '#fafafa' : '#0b0b0d');
    localStorage.setItem('scc-theme', theme);
    set({ theme });
  },
  toggleSidebar: () =>
    set((s) => {
      localStorage.setItem('scc-sidebar', s.collapsed ? 'open' : 'collapsed');
      return { collapsed: !s.collapsed };
    }),
}));
