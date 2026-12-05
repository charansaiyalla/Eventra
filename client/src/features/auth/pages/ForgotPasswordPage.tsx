import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { MailCheck } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { Link } from 'react-router';

import { InlineAlert } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { getErrorMessage } from '@/lib/api/api-error';

import { authApi } from '../api';
import { AuthHeader } from '../components/AuthHeader';
import { emailOnlySchema, type EmailOnlyValues } from '../schemas';

export function ForgotPasswordPage() {
  const form = useForm<EmailOnlyValues>({
    resolver: zodResolver(emailOnlySchema),
    defaultValues: { email: '' },
  });
  const request = useMutation({
    mutationFn: (values: EmailOnlyValues) => authApi.forgotPassword(values.email),
  });

  if (request.isSuccess) {
    return (
      <div className="grid gap-6">
        <span className="grid size-12 place-items-center rounded-full bg-accent-soft text-accent">
          <MailCheck className="size-5" aria-hidden />
        </span>
        <div className="grid gap-2">
          <h1 className="text-h2">Check your inbox</h1>
          {/* The server's wording: identical whether or not the account exists. */}
          <p className="text-muted">{request.data}</p>
          <p className="text-sm text-muted">The link expires in 30 minutes.</p>
        </div>
        <Button variant="ghost" asChild className="w-fit">
          <Link to="/login">Back to sign in</Link>
        </Button>
      </div>
    );
  }

  return (
    <>
      <AuthHeader
        title="Reset your password"
        description="Enter your account email and we'll send you a link."
      />
      {request.error && (
        <InlineAlert variant="danger" className="mb-6">
          {getErrorMessage(request.error)}
        </InlineAlert>
      )}
      <form
        noValidate
        onSubmit={(event) => void form.handleSubmit((values) => request.mutate(values))(event)}
        className="grid gap-5"
      >
        <FormField label="Email" error={form.formState.errors.email?.message}>
          <Input type="email" autoComplete="email" autoFocus {...form.register('email')} />
        </FormField>
        <Button type="submit" variant="primary" size="lg" loading={request.isPending}>
          Send reset link
        </Button>
        <Link to="/login" className="text-center text-sm text-muted hover:text-foreground">
          Back to sign in
        </Link>
      </form>
    </>
  );
}
