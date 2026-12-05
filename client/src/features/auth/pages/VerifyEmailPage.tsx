import { useMutation } from '@tanstack/react-query';
import { CircleCheck, CircleX } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Link } from 'react-router';

import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { normalizeApiError } from '@/lib/api/api-error';
import { useAuthStore } from '@/stores/auth-store';

import { authApi } from '../api';
import { useUrlToken } from '../use-url-token';

/** Verification result for the link in the email (`/verify-email#token=...`). */
export function VerifyEmailPage() {
  const token = useUrlToken();
  const signedIn = useAuthStore((state) => state.status === 'authenticated');
  const verify = useMutation({ mutationFn: (token: string) => authApi.verifyEmail(token) });
  const started = useRef(false);

  useEffect(() => {
    // Exactly one request, even under StrictMode's double effects (the API is idempotent anyway).
    if (token && !started.current) {
      started.current = true;
      verify.mutate(token);
    }
  }, [token, verify]);

  if (token && (verify.isIdle || verify.isPending)) {
    return (
      <div className="grid justify-items-start gap-4" role="status">
        <Spinner size="lg" />
        <h1 className="text-h2">Verifying your email…</h1>
      </div>
    );
  }

  if (verify.isSuccess) {
    return (
      <div className="grid gap-6">
        <span className="grid size-12 place-items-center rounded-full bg-success/10 text-success">
          <CircleCheck className="size-5" aria-hidden />
        </span>
        <div className="grid gap-2">
          <h1 className="text-h2">
            {verify.data.alreadyVerified ? 'Already verified' : 'Email verified'}
          </h1>
          <p className="text-muted">Your account is ready. You can sign in now.</p>
        </div>
        <Button variant="primary" size="lg" asChild className="w-fit">
          <Link to={signedIn ? '/account' : '/login'}>
            {signedIn ? 'Go to my account' : 'Sign in'}
          </Link>
        </Button>
      </div>
    );
  }

  const error = verify.error ? normalizeApiError(verify.error) : null;
  const expired = error?.code === 'TOKEN_EXPIRED';

  return (
    <div className="grid gap-6">
      <span className="grid size-12 place-items-center rounded-full bg-danger-soft text-danger">
        <CircleX className="size-5" aria-hidden />
      </span>
      <div className="grid gap-2">
        <h1 className="text-h2">{expired ? 'This link has expired' : "This link isn't valid"}</h1>
        <p className="text-muted">
          {token
            ? (error?.message ?? 'The verification link could not be used.')
            : 'The verification link is incomplete. Open it directly from the email.'}
        </p>
      </div>
      <Button variant="outline" asChild className="w-fit">
        <Link to="/check-email">Send a new link</Link>
      </Button>
    </div>
  );
}
