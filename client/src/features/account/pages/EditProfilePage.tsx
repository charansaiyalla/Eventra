import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useNavigate } from 'react-router';
import { toast } from 'sonner';

import { PageContainer, PageHeader } from '@/components/common/page';
import { ErrorState, PageLoader } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardFooter } from '@/components/ui/card';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { getErrorMessage } from '@/lib/api/api-error';
import { applyServerFieldErrors } from '@/lib/forms';

import { accountApi, useApplyUser, useProfile } from '../api';
import { AvatarUploader } from '../components/AvatarUploader';
import { profileSchema, type ProfileValues } from '../schemas';

export function EditProfilePage() {
  const { data: user, isPending, error, refetch } = useProfile();
  const applyUser = useApplyUser();
  const navigate = useNavigate();
  const form = useForm<ProfileValues>({
    resolver: zodResolver(profileSchema),
    defaultValues: { name: '', phone: '', city: '', countryCode: '', bio: '' },
  });
  const { errors, isDirty } = form.formState;

  useEffect(() => {
    if (user) {
      form.reset({
        name: user.name,
        phone: user.phone ?? '',
        city: user.city ?? '',
        countryCode: user.countryCode ?? '',
        bio: user.bio ?? '',
      });
    }
  }, [user, form]);

  const save = useMutation({
    // Empty strings clear optional fields.
    mutationFn: (values: ProfileValues) =>
      accountApi.update({
        name: values.name,
        phone: values.phone || null,
        city: values.city || null,
        countryCode: values.countryCode ? values.countryCode.toUpperCase() : null,
        bio: values.bio || null,
      }),
    onSuccess: (updated) => {
      applyUser(updated);
      toast.success('Profile saved');
      void navigate('/account/profile');
    },
    onError: (err) => {
      if (
        !applyServerFieldErrors(err, form.setError, ['name', 'phone', 'city', 'countryCode', 'bio'])
      ) {
        toast.error(getErrorMessage(err));
      }
    },
  });

  if (isPending) return <PageLoader label="Loading your profile" />;

  return (
    <PageContainer className="max-w-3xl">
      <PageHeader
        eyebrow="Profile"
        title="Edit profile"
        description="This is how you appear on Eventra."
      />
      {error && <ErrorState error={error} onRetry={() => void refetch()} />}
      {user && (
        <Card>
          <form
            noValidate
            onSubmit={(event) => void form.handleSubmit((values) => save.mutate(values))(event)}
          >
            <CardContent className="grid gap-6">
              <AvatarUploader user={user} />
              <FormField label="Full name" error={errors.name?.message} required>
                <Input autoComplete="name" {...form.register('name')} />
              </FormField>
              <div className="grid gap-6 sm:grid-cols-2">
                <FormField
                  label="Phone"
                  description="International format, e.g. +919876543210"
                  error={errors.phone?.message}
                >
                  <Input type="tel" autoComplete="tel" {...form.register('phone')} />
                </FormField>
                <FormField label="City" error={errors.city?.message}>
                  <Input autoComplete="address-level2" {...form.register('city')} />
                </FormField>
              </div>
              <FormField
                label="Country code"
                description="Two letters, e.g. IN"
                error={errors.countryCode?.message}
              >
                <Input
                  autoComplete="country"
                  maxLength={2}
                  className="w-24 uppercase"
                  {...form.register('countryCode')}
                />
              </FormField>
              <FormField label="Bio" description="Up to 280 characters" error={errors.bio?.message}>
                <Textarea rows={3} {...form.register('bio')} />
              </FormField>
            </CardContent>
            <CardFooter className="justify-end">
              <Button variant="ghost" asChild>
                <Link to="/account/profile">Cancel</Link>
              </Button>
              <Button type="submit" variant="primary" loading={save.isPending} disabled={!isDirty}>
                Save changes
              </Button>
            </CardFooter>
          </form>
        </Card>
      )}
    </PageContainer>
  );
}
