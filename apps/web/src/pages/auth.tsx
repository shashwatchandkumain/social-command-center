import { zodResolver } from '@hookform/resolvers/zod';
import { recoverSchema, signInSchema, signUpSchema, updatePasswordSchema } from '@scc/shared';
import { MailCheck } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useLocation, useNavigate } from 'react-router';
import { toast } from 'sonner';
import { Logo } from '@/components/shell.tsx';
import { Button } from '@/components/ui/button.tsx';
import { Field, Input } from '@/components/ui/fields.tsx';
import { Notice, useTitle } from '@/components/ui/misc.tsx';
import { api, ApiError, messageOf } from '@/lib/api.ts';
import { queryClient } from '@/lib/queries.ts';
import { SetupScreen } from './setup-screen.tsx';

type Mode = 'sign-in' | 'sign-up' | 'recover' | 'reset';
interface Values {
  email: string;
  password: string;
}

const COPY: Record<Mode, { title: string; sub: string; submit: string }> = {
  'sign-in': { title: 'Sign in', sub: 'Your calendar, posts and numbers in one place.', submit: 'Sign in' },
  'sign-up': { title: 'Create your account', sub: 'This app is private. Only emails listed on the server can join.', submit: 'Create account' },
  recover: { title: 'Reset your password', sub: 'We will email you a link to choose a new one.', submit: 'Send link' },
  reset: { title: 'Choose a new password', sub: 'Use at least 8 characters.', submit: 'Save password' },
};
const SCHEMA = { 'sign-in': signInSchema, 'sign-up': signUpSchema, recover: recoverSchema, reset: updatePasswordSchema };

export function AuthPage({ mode }: { mode: Mode }) {
  const navigate = useNavigate();
  const from = (useLocation().state as { from?: string } | null)?.from ?? '/';
  const [sent, setSent] = useState<string | null>(null);
  const [setup, setSetup] = useState<unknown>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- one form covers four small schemas
  const form = useForm<Values>({ resolver: zodResolver(SCHEMA[mode] as any) as any, defaultValues: { email: '', password: '' } });
  const { errors, isSubmitting } = form.formState;
  const copy = COPY[mode];

  const submit = form.handleSubmit(async (v) => {
    try {
      if (mode === 'recover') {
        await api.post('/auth/recover', { email: v.email });
        return setSent(`If ${v.email} can use this app, a reset link is on its way.`);
      }
      if (mode === 'reset') {
        await api.post('/auth/password', { password: v.password });
        toast.success('Password changed.');
      } else {
        const r = await api.post<{ confirmEmail?: boolean }>(`/auth/${mode}`, v);
        if (r.confirmEmail) return setSent(`Open the link we sent to ${v.email} to finish.`);
      }
      queryClient.clear();
      await navigate(from, { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'setup_required') setSetup(err.details);
      else form.setError('root', { message: messageOf(err) });
    }
  });

  useTitle(copy.title);
  if (setup) return <SetupScreen details={setup} retry={() => setSetup(null)} />;
  return (
    <AuthFrame>
      <h1 className="text-[28px] leading-9 font-semibold wide">{copy.title}</h1>
      <p className="mt-1.5 text-sm text-muted">{copy.sub}</p>
      {sent ? (
        <Notice tone="good" icon={<MailCheck />} className="mt-6">
          {sent}
        </Notice>
      ) : (
        <form onSubmit={(e) => void submit(e)} noValidate className="mt-6 space-y-4">
          {mode !== 'reset' && (
            <Field label="Email" error={errors.email?.message}>
              {(ids) => <Input {...ids} type="email" autoComplete="email" autoFocus className="h-11" {...form.register('email')} />}
            </Field>
          )}
          {mode !== 'recover' && (
            <Field label="Password" error={errors.password?.message} aside={mode === 'sign-in' && <Link to="/forgot-password" className="text-muted hover:text-text">Forgot password?</Link>}>
              {(ids) => <Input {...ids} type="password" autoComplete={mode === 'sign-in' ? 'current-password' : 'new-password'} className="h-11" {...form.register('password')} />}
            </Field>
          )}
          {errors.root && <Notice tone="bad">{errors.root.message}</Notice>}
          <Button type="submit" variant="primary" size="lg" className="w-full" loading={isSubmitting}>
            {copy.submit}
          </Button>
        </form>
      )}
      <p className="mt-6 text-[13px] text-muted">
        {mode === 'sign-in' ? (
          <>First time here? <AuthLink to="/signup">Create your account</AuthLink></>
        ) : (
          <>Already have an account? <AuthLink to="/login">Sign in</AuthLink></>
        )}
      </p>
      <p className="mt-3 text-xs text-faint">
        <Link to="/privacy" className="hover:text-text">Privacy policy</Link>
      </p>
    </AuthFrame>
  );
}
const AuthLink = (props: { to: string; children: ReactNode }) => <Link className="font-medium text-text underline decoration-line-strong underline-offset-4 hover:decoration-text" {...props} />;

export function AuthFrame({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col items-center px-5 py-10 sm:justify-center">
      <div className="w-full max-w-[360px]">
        <div className="mb-12 flex items-center gap-3">
          <Logo className="size-9" />
          <span className="text-sm leading-[1.15] font-semibold wide">Social<br />Command Center</span>
        </div>
        {children}
      </div>
    </div>
  );
}
