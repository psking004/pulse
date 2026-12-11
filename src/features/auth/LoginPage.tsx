import { useEffect, useId, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { AuthLayout } from '@/features/auth/AuthLayout';
import { useAuth } from '@/features/auth/AuthProvider';
import { authErrorMessage, isEmailNotConfirmed } from '@/features/auth/authErrors';

const inputClass =
  'h-9 w-full rounded-md border border-input bg-card px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

function getRedirectPath(state: unknown): string {
  if (typeof state === 'object' && state !== null && 'from' in state) {
    const from = state.from;
    if (typeof from === 'string' && from.startsWith('/') && !from.startsWith('//') && from !== '/login') {
      return from;
    }
  }
  return '/';
}

/** Supabase puts link errors in the URL fragment after a redirect. */
function linkErrorFromUrl(): string | null {
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const search = new URLSearchParams(window.location.search);
  const description = hash.get('error_description') ?? search.get('error_description');
  if (!description) return null;
  return description.replace(/\+/g, ' ');
}

export function LoginPage() {
  const { signIn, resendConfirmation } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const emailId = useId();
  const passwordId = useId();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [canResend, setCanResend] = useState(false);
  const [resendStatus, setResendStatus] = useState<string | null>(null);
  const [resending, setResending] = useState(false);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    const linkError = linkErrorFromUrl();
    if (linkError) {
      setError(authErrorMessage({ message: linkError }));
      window.history.replaceState(null, '', window.location.pathname);
    }
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setResendStatus(null);
    setCanResend(false);
    setPending(true);
    try {
      await signIn(email, password);
      navigate(getRedirectPath(location.state), { replace: true });
    } catch (err) {
      setError(authErrorMessage(err));
      setCanResend(isEmailNotConfirmed(err));
    } finally {
      setPending(false);
    }
  }

  async function handleResend() {
    if (!email.trim()) {
      setError('Enter your email address first, then resend the confirmation.');
      return;
    }
    setResending(true);
    setResendStatus(null);
    try {
      await resendConfirmation(email);
      setResendStatus('Confirmation email requested. Check your inbox and spam folder.');
    } catch (err) {
      setError(authErrorMessage(err));
    } finally {
      setResending(false);
    }
  }

  return (
    <AuthLayout title="Sign in" description="Use your email and password.">
      <form className="flex flex-col gap-4" onSubmit={handleSubmit}>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={emailId} className="text-sm font-medium">
            Email
          </label>
          <input
            id={emailId}
            name="email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className={inputClass}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-3">
            <label htmlFor={passwordId} className="text-sm font-medium">
              Password
            </label>
            <Link to="/forgot-password" className="text-sm text-primary underline-offset-4 hover:underline">
              Forgot password?
            </Link>
          </div>
          <input
            id={passwordId}
            name="password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className={inputClass}
          />
        </div>
        {error ? (
          <div className="space-y-2">
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
            {canResend ? (
              <Button type="button" variant="outline" size="sm" onClick={handleResend} disabled={resending}>
                {resending ? 'Sending…' : 'Resend confirmation email'}
              </Button>
            ) : null}
          </div>
        ) : null}
        {resendStatus ? (
          <p role="status" className="text-sm text-muted-foreground">
            {resendStatus}
          </p>
        ) : null}
        <Button type="submit" className="w-full" disabled={pending}>
          {pending ? 'Signing in…' : 'Sign in'}
        </Button>
      </form>
      <p className="mt-4 text-center text-sm text-muted-foreground">
        <Link to="/signup" className="font-medium text-primary underline-offset-4 hover:underline">
          Create an account
        </Link>
      </p>
    </AuthLayout>
  );
}
