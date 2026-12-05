import { useMutation } from '@tanstack/react-query';
import { MailCheck } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { getErrorMessage } from '@/lib/api/api-error';

import { authApi } from '../api';

/** Shown after registration: the account exists only once the email is verified. */
export function CheckEmailPage() {
  const [params] = useSearchParams();
  const email = params.get('email') ?? '';

  const resend = useMutation({
    mutationFn: () => authApi.resendVerification(email),
    onSuccess: (message) => toast.success(message),
    onError: (error) => toast.error(getErrorMessage(error)),
  });

  return (
    <div className="grid gap-6">
      <span className="grid size-12 place-items-center rounded-full bg-accent-soft text-accent">
        <MailCheck className="size-5" aria-hidden />
      </span>
      <div className="grid gap-2">
        <h1 className="text-h2">Check your inbox</h1>
        <p className="text-muted">
          If {email ? <span className="text-foreground">{email}</span> : 'this address'} can be used
          for an account, we've sent a link to verify it. The link expires in 24 hours.
        </p>
      </div>
      <p className="text-sm text-muted">Didn't get it? Check spam, or send a new link.</p>
      <div className="flex flex-wrap gap-3">
        <Button
          variant="outline"
          onClick={() => resend.mutate()}
          loading={resend.isPending}
          disabled={!email || resend.isSuccess}
        >
          {resend.isSuccess ? 'Link sent' : 'Resend link'}
        </Button>
        <Button variant="ghost" asChild>
          <Link to="/login">Back to sign in</Link>
        </Button>
      </div>
    </div>
  );
}
