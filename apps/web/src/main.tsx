import { QueryClientProvider } from '@tanstack/react-query';
import { createRoot } from 'react-dom/client';
import { Toaster } from 'sonner';
import { App, firstPage } from './app.tsx';
import { TipProvider } from './components/ui/overlays.tsx';
import { preload, queryClient } from './lib/queries.ts';
import { catchInstall } from './lib/push.ts';
import { rememberOnLeave, restore } from './lib/saved.ts';
import { useUi } from './lib/ui-state.ts';
import './styles.css';

function Toasts() {
  const theme = useUi((s) => s.theme);
  return (
    <Toaster
      theme={theme}
      position="top-center"
      offset={{ top: 20 }}
      mobileOffset={{ top: 66 }}
      toastOptions={{ style: { background: 'var(--raised)', border: 'none', boxShadow: 'var(--shadow)', borderRadius: 11, color: 'var(--text)', fontFamily: 'inherit' } }}
    />
  );
}

restore(queryClient);
rememberOnLeave(queryClient);
preload();
catchInstall();
const ready = firstPage();
// Coming back with the Back button from Google's or Meta's page would show this one frozen mid-click.
window.addEventListener('pageshow', (e) => e.persisted && window.location.reload());
await ready;
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}>
    <TipProvider delayDuration={350}>
      <App />
      <Toasts />
    </TipProvider>
  </QueryClientProvider>,
);
