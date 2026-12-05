import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { toast } from 'sonner';

import { InlineAlert } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { normalizeApiError } from '@/lib/api/api-error';
import { useAuthStore } from '@/stores/auth-store';

import { authApi } from '../api';
import { AuthHeader } from '../components/AuthHeader';
import { GoogleSignInButton } from '../components/GoogleSignInButton';
import { PasswordInput } from '../components/PasswordInput';
import { safeRedirectPath } from '../redirect';
import { loginSchema, type LoginValues } from '../schemas';

export function LoginPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const setSession = useAuthStore((state) => state.setSession);
  const sessionEnded = useAuthStore((state) => state.sessionEndedReason);
  const acknowledge = useAuthStore((state) => state.acknowledgeSessionEnded);
  const next = safeRedirectPath(params.get('next'));
  const expired = sessionEnded === 'expired' || params.get('reason') === 'session-expired';

  const form = useForm<LoginValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: params.get('email') ?? '', password: '' },
  });

  useEffect(() => () => acknowledge(), [acknowledge]);

  const onSignedIn = (session: Parameters<typeof setSession>[0]) => {
    setSession(session);
    toast.success(`Welcome back, ${session.user.name.split(' ')[0]}`);
    void navigate(next, { replace: true });
  };

  const login = useMutation({
    mutationFn: (values: LoginValues) => authApi.login(values),
    onSuccess: onSignedIn,
  });
  const google = useMutation({
    mutationFn: (credential: string) => authApi.google(credential),
    onSuccess: onSignedIn,
  });
  const error = login.error ?? google.error;
  const apiError = error ? normalizeApiError(error) : null;

  return (
    <>
      <AuthHeader
        title="Sign in"
        description={
          <>
            New to Eventra?{' '}
            <Link to="/register" className="text-foreground underline-offset-4 hover:underline">
              Create an account
            </Link>
          </>
        }
      />

      {expired && !error && (
        <InlineAlert variant="warning" title="Your session ended" className="mb-6">
          For your security you were signed out. Sign in again to continue.
        </InlineAlert>
      )}

      {apiError && (
        <InlineAlert variant="danger" className="mb-6">
          {apiError.message}
          {apiError.code === 'EMAIL_NOT_VERIFIED' && (
            <>
              {' '}
              <Link
                to={`/check-email?email=${encodeURIComponent(form.getValues('email'))}`}
                className="text-foreground underline underline-offset-4"
              >
                Resend the link
              </Link>
            </>
          )}
        </InlineAlert>
      )}

      <div className="grid gap-6">
        <GoogleSignInButton
          onCredential={(credential) => google.mutate(credential)}
          text="signin_with"
        />

        <form
          noValidate
          onSubmit={(event) => void form.handleSubmit((values) => login.mutate(values))(event)}
          className="grid gap-5"
        >
          <FormField label="Email" error={form.formState.errors.email?.message}>
            <Input type="email" autoComplete="email" autoFocus {...form.register('email')} />
          </FormField>
          <FormField
            label="Password"
            error={form.formState.errors.password?.message}
            labelAside={
              <Link to="/forgot-password" className="text-xs text-muted hover:text-foreground">
                Forgot password?
              </Link>
            }
          >
            <PasswordInput autoComplete="current-password" {...form.register('password')} />
          </FormField>
          <Button
            type="submit"
            variant="primary"
            size="lg"
            loading={login.isPending || google.isPending}
          >
            Sign in
          </Button>
        </form>
      </div>
    </>
  );
}
