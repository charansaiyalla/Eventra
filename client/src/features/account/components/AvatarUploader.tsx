import type { AuthUser } from '@eventra/shared';
import { useMutation } from '@tanstack/react-query';
import { Camera, Trash2 } from 'lucide-react';
import { useRef } from 'react';
import { toast } from 'sonner';

import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { getErrorMessage } from '@/lib/api/api-error';

import { accountApi, uploadAvatarFile, useAccountCapabilities, useApplyUser } from '../api';

const ACCEPTED = ['image/jpeg', 'image/png', 'image/webp'];

export function AvatarUploader({ user }: { user: AuthUser }) {
  const input = useRef<HTMLInputElement>(null);
  const applyUser = useApplyUser();
  const { data: capabilities } = useAccountCapabilities();
  const uploadsEnabled = capabilities?.avatarUploadsEnabled ?? false;

  const upload = useMutation({
    mutationFn: async (file: File) => accountApi.setAvatar(await uploadAvatarFile(file)),
    onSuccess: (updated) => {
      applyUser(updated);
      toast.success('Profile photo updated');
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });
  const remove = useMutation({
    mutationFn: () => accountApi.removeAvatar(),
    onSuccess: (updated) => {
      applyUser(updated);
      toast.success('Profile photo removed');
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });

  const onFile = (file: File | undefined) => {
    if (!file) return;
    if (!ACCEPTED.includes(file.type)) {
      toast.error('Choose a JPG, PNG or WebP image');
      return;
    }
    upload.mutate(file);
  };

  return (
    <div className="flex flex-wrap items-center gap-5">
      <Avatar name={user.name} src={user.avatarUrl} size="xl" />
      {uploadsEnabled ? (
        <div className="flex flex-wrap gap-2">
          <input
            ref={input}
            type="file"
            accept={ACCEPTED.join(',')}
            className="sr-only"
            aria-label="Choose a profile photo"
            onChange={(event) => {
              onFile(event.target.files?.[0]);
              event.target.value = '';
            }}
          />
          <Button
            variant="outline"
            size="sm"
            onClick={() => input.current?.click()}
            loading={upload.isPending}
          >
            <Camera aria-hidden /> {user.avatarUrl ? 'Change photo' : 'Upload photo'}
          </Button>
          {user.avatarUrl && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => remove.mutate()}
              loading={remove.isPending}
            >
              <Trash2 aria-hidden /> Remove
            </Button>
          )}
          <p className="w-full text-xs text-muted">JPG, PNG or WebP, up to 5 MB.</p>
        </div>
      ) : (
        <p className="max-w-xs text-sm text-muted">Profile photos are not available yet.</p>
      )}
    </div>
  );
}
