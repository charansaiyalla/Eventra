import { useMutation } from '@tanstack/react-query';
import { CircleCheck, CircleX } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Link } from 'react-router';

import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { useUrlToken } from '@/features/auth/use-url-token';
import { getErrorMessage } from '@/lib/api/api-error';
import { useAuthStore } from '@/stores/auth-store';

import { accountApi } from '../api';

/** Target of the email-change confirmation link (`/confirm-email#token=...`). */
export function ConfirmEmailChangePage() {
  const token = useUrlToken();
  const signedIn = useAuthStore((state) => state.status === 'authenticated');
  const user = useAuthStore((state) => state.user);
  const setUser = useAuthStore((state) => state.setUser);
  const confirm = useMutation({
    mutationFn: (value: string) => accountApi.confirmEmailChange(value),
    onSuccess: ({ email }) => {
      if (user) setUser({ ...user, email, emailVerified: true });
    },
  });
  const started = useRef(false);

  useEffect(() => {
    if (token && !started.current) {
      started.current = true;
      confirm.mutate(token);
    }
  }, [token, confirm]);

  if (token && (confirm.isIdle || confirm.isPending)) {
    return (
      <div className="grid justify-items-start gap-4" role="status">
        <Spinner size="lg" />
        <h1 className="text-h2">Confirming your new email…</h1>
      </div>
    );
  }

  if (confirm.isSuccess) {
    return (
      <div className="grid gap-6">
        <span className="grid size-12 place-items-center rounded-full bg-success/10 text-success">
          <CircleCheck className="size-5" aria-hidden />
        </span>
        <div className="grid gap-2">
          <h1 className="text-h2">Email updated</h1>
          <p className="text-muted">
            You'll now sign in with <span className="text-foreground">{confirm.data.email}</span>.
          </p>
        </div>
        <Button variant="primary" asChild className="w-fit">
          <Link to={signedIn ? '/account/profile' : '/login'}>
            {signedIn ? 'Back to profile' : 'Sign in'}
          </Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="grid gap-6">
      <span className="grid size-12 place-items-center rounded-full bg-danger-soft text-danger">
        <CircleX className="size-5" aria-hidden />
      </span>
      <div className="grid gap-2">
        <h1 className="text-h2">We couldn't confirm this email</h1>
        <p className="text-muted">
          {token
            ? getErrorMessage(confirm.error)
            : 'The link is incomplete. Open it directly from the email.'}
        </p>
      </div>
      <Button variant="outline" asChild className="w-fit">
        <Link to="/account/settings/personal">Try again</Link>
      </Button>
    </div>
  );
}
