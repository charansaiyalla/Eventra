import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { Navigate } from 'react-router';
import { toast } from 'sonner';

import { PageContainer, PageHeader } from '@/components/common/page';
import { InlineAlert } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { getErrorMessage } from '@/lib/api/api-error';

import { can, orgApi, useApplyOrganization } from '../api';
import { VerificationBadge } from '../components/VerificationBadge';
import { verificationSchema, type VerificationValues } from '../schemas';
import { useScopedOrganization } from '../use-scoped-organization';

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** Verification status and (re)submission. Review happens on Eventra's side. */
export function VerificationPage() {
  const org = useScopedOrganization();
  const applyOrganization = useApplyOrganization();
  const { verification } = org;
  const form = useForm<VerificationValues>({
    resolver: zodResolver(verificationSchema),
    defaultValues: {
      legalName: verification.legalName ?? '',
      registrationNumber: verification.registrationNumber ?? '',
      note: '',
    },
  });

  const submit = useMutation({
    mutationFn: (values: VerificationValues) =>
      orgApi.submitVerification(org.id, {
        legalName: values.legalName,
        registrationNumber: values.registrationNumber || null,
        note: values.note || null,
      }),
    onSuccess: (updated) => {
      applyOrganization(updated);
      toast.success('Submitted for review');
    },
  });

  if (!can(org, 'organization.settings.manage'))
    return <Navigate to={`/organizer/${org.id}`} replace />;
  const canSubmit = verification.status === 'unverified' || verification.status === 'rejected';

  return (
    <PageContainer className="max-w-3xl">
      <PageHeader
        eyebrow={org.name}
        title="Verification"
        description="Verified organizers get a badge on their events, which builds attendee trust."
      />
      <Card className="mb-6">
        <CardContent className="grid gap-3">
          <VerificationBadge status={verification.status} />
          {verification.status === 'pending' && verification.submittedAt && (
            <p className="text-sm text-muted">
              Submitted {dateFormat.format(new Date(verification.submittedAt))}. Our team will
              review it shortly.
            </p>
          )}
          {verification.status === 'verified' && (
            <p className="text-sm text-muted">Your organization is verified.</p>
          )}
          {verification.status === 'rejected' && (
            <InlineAlert variant="danger" title="Your last submission was not approved">
              {verification.rejectionReason ?? 'No reason was given.'} Update the details and submit
              again.
            </InlineAlert>
          )}
        </CardContent>
      </Card>

      {canSubmit && (
        <Card>
          <CardHeader>
            <CardTitle>
              {verification.status === 'rejected' ? 'Resubmit details' : 'Submit for verification'}
            </CardTitle>
            <CardDescription>
              Use the details exactly as registered with the authorities.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {submit.error && (
              <InlineAlert variant="danger" className="mb-5">
                {getErrorMessage(submit.error)}
              </InlineAlert>
            )}
            <form
              noValidate
              onSubmit={(event) => void form.handleSubmit((values) => submit.mutate(values))(event)}
              className="grid gap-5"
            >
              <FormField
                label="Registered legal name"
                error={form.formState.errors.legalName?.message}
                required
              >
                <Input {...form.register('legalName')} />
              </FormField>
              <FormField
                label="Registration number"
                description="Company or GST registration, if any"
              >
                <Input {...form.register('registrationNumber')} />
              </FormField>
              <FormField label="Notes for the reviewer" error={form.formState.errors.note?.message}>
                <Textarea rows={3} {...form.register('note')} />
              </FormField>
              <Button type="submit" variant="primary" className="w-fit" loading={submit.isPending}>
                Submit for review
              </Button>
            </form>
          </CardContent>
        </Card>
      )}
    </PageContainer>
  );
}
