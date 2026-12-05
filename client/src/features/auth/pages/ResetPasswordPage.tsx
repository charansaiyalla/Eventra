import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { useForm, useWatch } from 'react-hook-form';
import { Link, useNavigate } from 'react-router';
import { toast } from 'sonner';

import { InlineAlert } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { normalizeApiError } from '@/lib/api/api-error';
import { applyServerFieldErrors } from '@/lib/forms';

import { authApi } from '../api';
import { AuthHeader } from '../components/AuthHeader';
import { PasswordInput } from '../components/PasswordInput';
import { PasswordStrengthMeter } from '../components/PasswordStrengthMeter';
import { resetPasswordSchema, type ResetPasswordValues } from '../schemas';
import { logout } from '../session';
import { useUrlToken } from '../use-url-token';

export function ResetPasswordPage() {
  const token = useUrlToken();
  const navigate = useNavigate();
  const form = useForm<ResetPasswordValues>({
    resolver: zodResolver(resetPasswordSchema),
    defaultValues: { password: '', confirmPassword: '' },
  });
  const password = useWatch({ control: form.control, name: 'password' });

  const reset = useMutation({
    mutationFn: (values: ResetPasswordValues) =>
      authApi.resetPassword({ token: token ?? '', ...values }),
    onSuccess: async () => {
      // Every session was revoked server-side; drop any local one too.
      await logout().catch(() => undefined);
      toast.success('Password updated. Sign in with your new password.');
      void navigate('/login', { replace: true });
    },
    onError: (error) =>
      applyServerFieldErrors(error, form.setError, ['password', 'confirmPassword']),
  });
  const apiError = reset.error ? normalizeApiError(reset.error) : null;
  const tokenProblem = apiError && ['INVALID_TOKEN', 'TOKEN_EXPIRED'].includes(apiError.code);

  if (!token || tokenProblem) {
    return (
      <div className="grid gap-6">
        <AuthHeader
          title={
            apiError?.code === 'TOKEN_EXPIRED' ? 'This link has expired' : "This link isn't valid"
          }
          description="Reset links work once and expire after 30 minutes. Request a new one."
        />
        <Button variant="primary" asChild className="w-fit">
          <Link to="/forgot-password">Request a new link</Link>
        </Button>
      </div>
    );
  }

  return (
    <>
      <AuthHeader
        title="Choose a new password"
        description="You'll be signed out of every device after changing it."
      />
      {apiError && (
        <InlineAlert variant="danger" className="mb-6">
          {apiError.message}
        </InlineAlert>
      )}
      <form
        noValidate
        onSubmit={(event) => void form.handleSubmit((values) => reset.mutate(values))(event)}
        className="grid gap-5"
      >
        <FormField label="New password" error={form.formState.errors.password?.message}>
          <PasswordInput autoComplete="new-password" autoFocus {...form.register('password')} />
        </FormField>
        <PasswordStrengthMeter password={password} />
        <FormField
          label="Confirm new password"
          error={form.formState.errors.confirmPassword?.message}
        >
          <PasswordInput autoComplete="new-password" {...form.register('confirmPassword')} />
        </FormField>
        <Button type="submit" variant="primary" size="lg" loading={reset.isPending}>
          Update password
        </Button>
      </form>
    </>
  );
}
