import type { Organization } from '@eventra/shared';
import { useMutation } from '@tanstack/react-query';
import { ImagePlus, Trash2 } from 'lucide-react';
import { useRef } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { useAccountCapabilities } from '@/features/account/api';
import { getErrorMessage } from '@/lib/api/api-error';
import { ACCEPTED_IMAGE_TYPES, uploadSignedImage } from '@/lib/media-upload';

import { orgApi, useApplyOrganization } from '../api';

interface Props {
  organization: Organization;
  kind: 'logo' | 'cover';
}

export function OrganizationImageField({ organization, kind }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const applyOrganization = useApplyOrganization();
  const { data: capabilities } = useAccountCapabilities();
  const url = kind === 'logo' ? organization.logoUrl : organization.coverImageUrl;
  const label = kind === 'logo' ? 'Logo' : 'Cover image';

  const upload = useMutation({
    mutationFn: async (file: File) => {
      const image = await uploadSignedImage(await orgApi.imageSignature(organization.id), file);
      return orgApi.setImage(organization.id, kind, image);
    },
    onSuccess: (updated) => {
      applyOrganization(updated);
      toast.success(`${label} updated`);
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });
  const remove = useMutation({
    mutationFn: () => orgApi.removeImage(organization.id, kind),
    onSuccess: (updated) => applyOrganization(updated),
    onError: (error) => toast.error(getErrorMessage(error)),
  });

  if (!capabilities?.avatarUploadsEnabled) return null;

  return (
    <div className="flex flex-wrap items-center gap-4">
      <div
        className={
          kind === 'logo'
            ? 'grid size-16 place-items-center overflow-hidden rounded-card border border-border bg-elevated'
            : 'grid h-16 w-40 place-items-center overflow-hidden rounded-card border border-border bg-elevated'
        }
      >
        {url ? (
          <img src={url} alt="" className="size-full object-cover" />
        ) : (
          <ImagePlus className="size-5 text-muted" aria-hidden />
        )}
      </div>
      <input
        ref={input}
        type="file"
        className="sr-only"
        accept={ACCEPTED_IMAGE_TYPES.join(',')}
        aria-label={`Choose ${label.toLowerCase()}`}
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) upload.mutate(file);
          event.target.value = '';
        }}
      />
      <Button
        variant="outline"
        size="sm"
        onClick={() => input.current?.click()}
        loading={upload.isPending}
      >
        {url ? `Change ${label.toLowerCase()}` : `Upload ${label.toLowerCase()}`}
      </Button>
      {url && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => remove.mutate()}
          loading={remove.isPending}
          aria-label={`Remove ${label.toLowerCase()}`}
        >
          <Trash2 aria-hidden />
        </Button>
      )}
    </div>
  );
}
