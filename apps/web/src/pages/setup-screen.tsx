import { CircleAlert } from 'lucide-react';
import { Logo } from '@/components/shell.tsx';
import { Button } from '@/components/ui/button.tsx';

const HELP: Record<string, string> = {
  APP_URL: 'The address of this website, such as https://your-app.vercel.app',
  ALLOWED_EMAILS: 'Your email address. Only listed people can sign in.',
  DATABASE_URL: 'Supabase: Connect, then Session pooler, then the URI.',
  SUPABASE_URL: 'Supabase: Project Settings, then Data API, then Project URL.',
  SUPABASE_PUBLISHABLE_KEY: 'Supabase: Project Settings, then API Keys, then the publishable key.',
  TOKEN_ENCRYPTION_KEY: 'Create one with: npm run keygen',
};

/** Shown when the server starts without the settings it cannot work without. */
export function SetupScreen({ details, retry }: { details: unknown; retry: () => void }) {
  const problems = (Array.isArray(details) ? details : []) as Array<{ name: string; problem: string }>;
  return (
    <div className="mx-auto max-w-xl px-5 py-14">
      <Logo className="size-9" />
      <h1 className="mt-6 text-xl font-semibold tracking-tight">The server needs a few settings</h1>
      <p className="mt-1.5 text-[13px] leading-relaxed text-muted">
        Add these environment variables to the server, then restart it. On your own computer they go in <code className="font-mono text-text">apps/server/.env</code>. The full walkthrough is in <code className="font-mono text-text">docs/SETUP.md</code>.
      </p>
      <ul className="mt-6 divide-y rounded-xl border bg-surface">
        {problems.map((p) => (
          <li key={p.name + p.problem} className="flex gap-3 px-4 py-3">
            <CircleAlert className="mt-0.5 size-4 shrink-0 text-bad" />
            <div className="min-w-0">
              <p className="font-mono text-[13px] break-all">{p.name}</p>
              <p className="mt-0.5 text-xs text-muted">{p.problem === 'Not set' ? 'Not set.' : p.problem} {HELP[p.name]}</p>
            </div>
          </li>
        ))}
      </ul>
      <Button variant="primary" className="mt-5" onClick={retry}>
        Check again
      </Button>
    </div>
  );
}
