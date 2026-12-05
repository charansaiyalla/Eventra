import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { Link, useNavigate } from 'react-router';
import { toast } from 'sonner';

import { PageContainer, PageHeader } from '@/components/common/page';
import { InlineAlert } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardFooter } from '@/components/ui/card';
import { getErrorMessage } from '@/lib/api/api-error';
import { applyServerFieldErrors } from '@/lib/forms';
import { useAuthStore } from '@/stores/auth-store';

import { orgApi, useApplyOrganization } from '../api';
import { OrganizationFields } from '../components/OrganizationForm';
import {
  emptyOrganizationForm,
  organizationSchema,
  toOrganizationInput,
  type OrganizationFormValues,
} from '../schemas';

export function CreateOrganizationPage() {
  const email = useAuthStore((state) => state.user?.email ?? '');
  const navigate = useNavigate();
  const applyOrganization = useApplyOrganization();
  const form = useForm<OrganizationFormValues>({
    resolver: zodResolver(organizationSchema),
    defaultValues: { ...emptyOrganizationForm, contactEmail: email },
  });

  const create = useMutation({
    mutationFn: (values: OrganizationFormValues) => {
      const { socialLinks: _socialLinks, ...input } = toOrganizationInput(values);
      return orgApi.create(input);
    },
    onSuccess: (organization) => {
      applyOrganization(organization);
      toast.success(`${organization.name} is ready`);
      void navigate(`/organizer/${organization.id}`, { replace: true });
    },
    onError: (error) =>
      applyServerFieldErrors(error, form.setError, [
        'name',
        'description',
        'contactEmail',
        'contactPhone',
        'website',
      ]),
  });

  return (
    <PageContainer className="max-w-3xl">
      <PageHeader
        eyebrow="New organization"
        title="Create your organization"
        description="This is the brand attendees see on your events. You can change everything later."
      />
      {create.error && (
        <InlineAlert variant="danger" className="mb-6">
          {getErrorMessage(create.error)}
        </InlineAlert>
      )}
      <Card>
        <form
          noValidate
          onSubmit={(event) => void form.handleSubmit((values) => create.mutate(values))(event)}
        >
          <CardContent>
            <OrganizationFields form={form} variant="create" />
          </CardContent>
          <CardFooter className="justify-end">
            <Button variant="ghost" asChild>
              <Link to="/organizer">Cancel</Link>
            </Button>
            {/* Disabled while pending: a double click can't submit twice. */}
            <Button type="submit" variant="primary" loading={create.isPending}>
              Create organization
            </Button>
          </CardFooter>
        </form>
      </Card>
    </PageContainer>
  );
}
