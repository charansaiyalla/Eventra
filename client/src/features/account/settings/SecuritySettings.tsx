import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm, useWatch } from 'react-hook-form';
import { Link } from 'react-router';
import { toast } from 'sonner';

import { InlineAlert } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { FormField } from '@/components/ui/form-field';
import { PasswordInput } from '@/features/auth/components/PasswordInput';
import { PasswordStrengthMeter } from '@/features/auth/components/PasswordStrengthMeter';
import { getErrorMessage, normalizeApiError } from '@/lib/api/api-error';
import { applyServerFieldErrors } from '@/lib/forms';
import { useAuthStore } from '@/stores/auth-store';

import { accountApi, accountKeys } from '../api';
import { changePasswordSchema, type ChangePasswordValues } from '../schemas';

export function SecuritySettings() {
  const user = useAuthStore((state) => state.user);
  const queryClient = useQueryClient();
  const form = useForm<ChangePasswordValues>({
    resolver: zodResolver(changePasswordSchema),
    defaultValues: { currentPassword: '', newPassword: '', confirmPassword: '' },
  });
  const newPassword = useWatch({ control: form.control, name: 'newPassword' });
  const { errors } = form.formState;

  const change = useMutation({
    mutationFn: (values: ChangePasswordValues) => accountApi.changePassword(values),
    onSuccess: ({ revokedSessions }) => {
      form.reset();
      void queryClient.invalidateQueries({ queryKey: accountKeys.sessions });
      toast.success(
        revokedSessions > 0
          ? `Password changed. ${revokedSessions} other device${revokedSessions === 1 ? ' was' : 's were'} signed out.`
          : 'Password changed',
      );
    },
    onError: (error) => {
      const apiError = normalizeApiError(error);
      if (apiError.code === 'INVALID_PASSWORD') {
        form.setError('currentPassword', { message: apiError.message });
      } else if (apiError.code === 'PASSWORD_UNCHANGED') {
        form.setError('newPassword', { message: apiError.message });
      } else {
        applyServerFieldErrors(error, form.setError, ['newPassword', 'confirmPassword']);
      }
    },
  });

  if (!user) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Password</CardTitle>
        <CardDescription>Changing it signs out every other device.</CardDescription>
      </CardHeader>
      <CardContent>
        {!user.hasPassword ? (
          <InlineAlert title="You sign in with Google">
            To also sign in with a password,{' '}
            <Link to="/forgot-password" className="text-foreground underline">
              set one by email
            </Link>
            .
          </InlineAlert>
        ) : (
          <>
            {change.error &&
              !form.formState.errors.currentPassword &&
              !form.formState.errors.newPassword && (
                <InlineAlert variant="danger" className="mb-5">
                  {getErrorMessage(change.error)}
                </InlineAlert>
              )}
            <form
              noValidate
              onSubmit={(event) => void form.handleSubmit((values) => change.mutate(values))(event)}
              className="grid gap-5"
            >
              <FormField label="Current password" error={errors.currentPassword?.message}>
                <PasswordInput
                  autoComplete="current-password"
                  {...form.register('currentPassword')}
                />
              </FormField>
              <FormField label="New password" error={errors.newPassword?.message}>
                <PasswordInput autoComplete="new-password" {...form.register('newPassword')} />
              </FormField>
              <PasswordStrengthMeter password={newPassword} />
              <FormField label="Confirm new password" error={errors.confirmPassword?.message}>
                <PasswordInput autoComplete="new-password" {...form.register('confirmPassword')} />
              </FormField>
              <Button type="submit" variant="primary" className="w-fit" loading={change.isPending}>
                Change password
              </Button>
            </form>
          </>
        )}
      </CardContent>
    </Card>
  );
}
