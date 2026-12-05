import type { UseFormReturn } from 'react-hook-form';

import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Separator } from '@/components/ui/separator';
import { Textarea } from '@/components/ui/textarea';

import type { OrganizationFormValues } from '../schemas';

interface OrganizationFormProps {
  form: UseFormReturn<OrganizationFormValues>;
  /** Onboarding shows only the essentials; editing shows everything. */
  variant: 'create' | 'edit';
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="grid gap-5">
      <legend className="eyebrow mb-1">{title}</legend>
      {children}
    </fieldset>
  );
}

export function OrganizationFields({ form, variant }: OrganizationFormProps) {
  const { register, formState } = form;
  const e = formState.errors;

  return (
    <div className="grid gap-8">
      <Section title="Profile">
        <FormField label="Organization name" error={e.name?.message} required>
          <Input autoComplete="organization" {...register('name')} />
        </FormField>
        <FormField
          label="Description"
          description="What kind of events do you run?"
          error={e.description?.message}
        >
          <Textarea rows={4} {...register('description')} />
        </FormField>
      </Section>

      <Separator />

      <Section title="Contact">
        <div className="grid gap-5 sm:grid-cols-2">
          <FormField label="Contact email" error={e.contactEmail?.message} required>
            <Input type="email" autoComplete="email" {...register('contactEmail')} />
          </FormField>
          <FormField label="Contact phone" error={e.contactPhone?.message}>
            <Input type="tel" placeholder="+919876543210" {...register('contactPhone')} />
          </FormField>
        </div>
        <FormField label="Website" error={e.website?.message}>
          <Input type="url" placeholder="https://" {...register('website')} />
        </FormField>
      </Section>

      <Separator />

      <Section title="Location">
        {variant === 'edit' && (
          <>
            <FormField label="Address line 1" error={e.line1?.message}>
              <Input autoComplete="address-line1" {...register('line1')} />
            </FormField>
            <FormField label="Address line 2" error={e.line2?.message}>
              <Input autoComplete="address-line2" {...register('line2')} />
            </FormField>
          </>
        )}
        <div className="grid gap-5 sm:grid-cols-3">
          <FormField label="City" error={e.city?.message}>
            <Input autoComplete="address-level2" {...register('city')} />
          </FormField>
          {variant === 'edit' && (
            <FormField label="State" error={e.state?.message}>
              <Input autoComplete="address-level1" {...register('state')} />
            </FormField>
          )}
          {variant === 'edit' && (
            <FormField label="Postal code" error={e.postalCode?.message}>
              <Input autoComplete="postal-code" {...register('postalCode')} />
            </FormField>
          )}
          <FormField label="Country code" description="e.g. IN" error={e.countryCode?.message}>
            <Input maxLength={2} className="uppercase" {...register('countryCode')} />
          </FormField>
        </div>
      </Section>

      {variant === 'edit' && (
        <>
          <Separator />
          <Section title="Social links">
            <div className="grid gap-5 sm:grid-cols-2">
              {(['instagram', 'x', 'facebook', 'linkedin', 'youtube'] as const).map((network) => (
                <FormField
                  key={network}
                  label={
                    network === 'x' ? 'X (Twitter)' : network[0]!.toUpperCase() + network.slice(1)
                  }
                  error={e[network]?.message}
                >
                  <Input type="url" placeholder="https://" {...register(network)} />
                </FormField>
              ))}
            </div>
          </Section>
        </>
      )}
    </div>
  );
}
