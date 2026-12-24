import { QueryClientProvider } from '@tanstack/react-query';
import { createRoot } from 'react-dom/client';
import { Toaster } from 'sonner';
import { App } from './app.tsx';
import { TipProvider } from './components/ui/overlays.tsx';
import { preload, queryClient } from './lib/queries.ts';
import { useUi } from './lib/ui-state.ts';
import './styles.css';

function Toasts() {
  const theme = useUi((s) => s.theme);
  return (
    <Toaster
      theme={theme}
      position="top-center"
      offset={{ top: 66 }}
      mobileOffset={{ top: 66 }}
      toastOptions={{ style: { background: 'var(--raised)', border: '1px solid var(--line-strong)', color: 'var(--text)', fontFamily: 'inherit' } }}
    />
  );
}

preload();
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}>
    <TipProvider delayDuration={350}>
      <App />
      <Toasts />
    </TipProvider>
  </QueryClientProvider>,
);
