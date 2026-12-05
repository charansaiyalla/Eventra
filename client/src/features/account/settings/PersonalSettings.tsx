import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { Link } from 'react-router';

import { InlineAlert } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { PasswordInput } from '@/features/auth/components/PasswordInput';
import { getErrorMessage } from '@/lib/api/api-error';
import { applyServerFieldErrors } from '@/lib/forms';
import { useAuthStore } from '@/stores/auth-store';

import { accountApi } from '../api';
import { changeEmailSchema, type ChangeEmailValues } from '../schemas';

export function PersonalSettings() {
  const user = useAuthStore((state) => state.user);
  const form = useForm<ChangeEmailValues>({
    resolver: zodResolver(changeEmailSchema),
    defaultValues: { newEmail: '', password: '' },
  });

  const change = useMutation({
    mutationFn: (values: ChangeEmailValues) =>
      accountApi.changeEmail(
        user?.hasPassword
          ? { newEmail: values.newEmail, password: values.password }
          : { newEmail: values.newEmail, confirmEmail: user?.email },
      ),
    onSuccess: () => form.reset(),
    onError: (error) => applyServerFieldErrors(error, form.setError, ['newEmail', 'password']),
  });

  if (!user) return null;

  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader>
          <CardTitle>Profile details</CardTitle>
          <CardDescription>Your name, photo, phone and location.</CardDescription>
        </CardHeader>
        <CardContent>
          <Button asChild variant="outline">
            <Link to="/account/profile/edit">Edit profile</Link>
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Email address</CardTitle>
          <CardDescription>
            Currently <span className="text-foreground">{user.email}</span>. We'll send a
            confirmation link to the new address; nothing changes until you open it.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {change.isSuccess && (
            <InlineAlert variant="success" className="mb-5">
              {change.data}
            </InlineAlert>
          )}
          {change.error && !form.formState.errors.password && (
            <InlineAlert variant="danger" className="mb-5">
              {getErrorMessage(change.error)}
            </InlineAlert>
          )}
          <form
            noValidate
            onSubmit={(event) => void form.handleSubmit((values) => change.mutate(values))(event)}
            className="grid gap-5"
          >
            <FormField label="New email" error={form.formState.errors.newEmail?.message}>
              <Input type="email" autoComplete="email" {...form.register('newEmail')} />
            </FormField>
            {user.hasPassword && (
              <FormField label="Current password" error={form.formState.errors.password?.message}>
                <PasswordInput autoComplete="current-password" {...form.register('password')} />
              </FormField>
            )}
            <Button type="submit" className="w-fit" loading={change.isPending}>
              Send confirmation link
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
