import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { Link, useNavigate } from 'react-router';
import { toast } from 'sonner';

import { InlineAlert } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { getErrorMessage } from '@/lib/api/api-error';
import { applyServerFieldErrors } from '@/lib/forms';
import { useAuthStore } from '@/stores/auth-store';

import { authApi } from '../api';
import { AuthHeader } from '../components/AuthHeader';
import { GoogleSignInButton } from '../components/GoogleSignInButton';
import { PasswordInput } from '../components/PasswordInput';
import { PasswordStrengthMeter } from '../components/PasswordStrengthMeter';
import { registerSchema, type RegisterValues } from '../schemas';

export function RegisterPage() {
  const navigate = useNavigate();
  const setSession = useAuthStore((state) => state.setSession);
  const form = useForm<RegisterValues>({
    resolver: zodResolver(registerSchema),
    defaultValues: { name: '', email: '', password: '', confirmPassword: '', acceptTerms: false },
  });
  const password = useWatch({ control: form.control, name: 'password' });
  const { errors } = form.formState;

  const register = useMutation({
    mutationFn: (values: RegisterValues) => authApi.register({ ...values, acceptTerms: true }),
    onSuccess: (_message, values) =>
      void navigate(`/check-email?email=${encodeURIComponent(values.email.trim())}`),
    onError: (error) =>
      applyServerFieldErrors(error, form.setError, [
        'name',
        'email',
        'password',
        'confirmPassword',
      ]),
  });

  const google = useMutation({
    mutationFn: (credential: string) => authApi.google(credential),
    onSuccess: (session) => {
      setSession(session);
      toast.success('Welcome to Eventra');
      void navigate('/account', { replace: true });
    },
  });
  const error = register.error ?? google.error;

  return (
    <>
      <AuthHeader
        title="Create your account"
        description={
          <>
            Already have one?{' '}
            <Link to="/login" className="text-foreground underline-offset-4 hover:underline">
              Sign in
            </Link>
          </>
        }
      />

      {error && (
        <InlineAlert variant="danger" className="mb-6">
          {getErrorMessage(error)}
        </InlineAlert>
      )}

      <div className="grid gap-6">
        <GoogleSignInButton
          onCredential={(credential) => google.mutate(credential)}
          text="signup_with"
        />

        <form
          noValidate
          onSubmit={(event) => void form.handleSubmit((values) => register.mutate(values))(event)}
          className="grid gap-5"
        >
          <FormField label="Full name" error={errors.name?.message}>
            <Input autoComplete="name" autoFocus {...form.register('name')} />
          </FormField>
          <FormField label="Email" error={errors.email?.message}>
            <Input type="email" autoComplete="email" {...form.register('email')} />
          </FormField>
          <FormField label="Password" error={errors.password?.message}>
            <PasswordInput autoComplete="new-password" {...form.register('password')} />
          </FormField>
          <PasswordStrengthMeter password={password} />
          <FormField label="Confirm password" error={errors.confirmPassword?.message}>
            <PasswordInput autoComplete="new-password" {...form.register('confirmPassword')} />
          </FormField>

          <div className="grid gap-2">
            <div className="flex items-start gap-3">
              <Controller
                control={form.control}
                name="acceptTerms"
                render={({ field }) => (
                  <Checkbox
                    id="accept-terms"
                    checked={field.value}
                    onCheckedChange={(checked) => field.onChange(checked === true)}
                    aria-invalid={errors.acceptTerms ? true : undefined}
                    aria-describedby={errors.acceptTerms ? 'accept-terms-error' : undefined}
                    className="mt-0.5"
                  />
                )}
              />
              <Label htmlFor="accept-terms" className="font-normal leading-relaxed text-muted">
                I agree to the Terms of Service and acknowledge the Privacy Policy.
              </Label>
            </div>
            {errors.acceptTerms && (
              <p id="accept-terms-error" role="alert" className="text-xs font-medium text-danger">
                {errors.acceptTerms.message}
              </p>
            )}
          </div>

          <Button type="submit" variant="primary" size="lg" loading={register.isPending}>
            Create account
          </Button>
        </form>
      </div>
    </>
  );
}
