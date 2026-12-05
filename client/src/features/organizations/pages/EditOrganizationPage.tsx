import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { Link, Navigate, useNavigate } from 'react-router';
import { toast } from 'sonner';

import { PageContainer, PageHeader } from '@/components/common/page';
import { InlineAlert } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardFooter } from '@/components/ui/card';
import { getErrorMessage } from '@/lib/api/api-error';

import { can, orgApi, useApplyOrganization } from '../api';
import { OrganizationFields } from '../components/OrganizationForm';
import { OrganizationImageField } from '../components/OrganizationImageField';
import { organizationSchema, toOrganizationInput, type OrganizationFormValues } from '../schemas';
import { useScopedOrganization } from '../use-scoped-organization';

export function EditOrganizationPage() {
  const org = useScopedOrganization();
  const navigate = useNavigate();
  const applyOrganization = useApplyOrganization();
  const form = useForm<OrganizationFormValues>({
    resolver: zodResolver(organizationSchema),
    defaultValues: {
      name: org.name,
      description: org.description ?? '',
      contactEmail: org.contactEmail,
      contactPhone: org.contactPhone ?? '',
      website: org.website ?? '',
      line1: org.address.line1 ?? '',
      line2: org.address.line2 ?? '',
      city: org.address.city ?? '',
      state: org.address.state ?? '',
      postalCode: org.address.postalCode ?? '',
      countryCode: org.address.countryCode ?? '',
      instagram: org.socialLinks.instagram ?? '',
      x: org.socialLinks.x ?? '',
      facebook: org.socialLinks.facebook ?? '',
      linkedin: org.socialLinks.linkedin ?? '',
      youtube: org.socialLinks.youtube ?? '',
    },
  });

  const save = useMutation({
    mutationFn: (values: OrganizationFormValues) =>
      orgApi.update(org.id, toOrganizationInput(values)),
    onSuccess: (updated) => {
      applyOrganization(updated);
      toast.success('Organization saved');
      void navigate(`/organizer/${org.id}`);
    },
  });

  // UI guard only; the API rejects the update anyway.
  if (!can(org, 'organization.update')) return <Navigate to={`/organizer/${org.id}`} replace />;

  return (
    <PageContainer className="max-w-3xl">
      <PageHeader eyebrow={org.name} title="Edit organization" />
      {save.error && (
        <InlineAlert variant="danger" className="mb-6">
          {getErrorMessage(save.error)}
        </InlineAlert>
      )}
      <Card className="mb-6">
        <CardContent className="grid gap-5">
          <OrganizationImageField organization={org} kind="logo" />
          <OrganizationImageField organization={org} kind="cover" />
        </CardContent>
      </Card>
      <Card>
        <form
          noValidate
          onSubmit={(event) => void form.handleSubmit((values) => save.mutate(values))(event)}
        >
          <CardContent>
            <OrganizationFields form={form} variant="edit" />
          </CardContent>
          <CardFooter className="justify-end">
            <Button variant="ghost" asChild>
              <Link to={`/organizer/${org.id}`}>Cancel</Link>
            </Button>
            <Button
              type="submit"
              variant="primary"
              loading={save.isPending}
              disabled={!form.formState.isDirty}
            >
              Save changes
            </Button>
          </CardFooter>
        </form>
      </Card>
    </PageContainer>
  );
}
