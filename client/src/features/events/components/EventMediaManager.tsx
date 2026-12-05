import type { EventImage, OrganizerEvent } from '@eventra/shared';
import { useMutation } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, ImagePlus, Trash2, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';

import { InlineAlert } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { useAccountCapabilities } from '@/features/account/api';
import { getErrorMessage } from '@/lib/api/api-error';
import { ACCEPTED_IMAGE_TYPES, uploadSignedImage } from '@/lib/media-upload';

import { eventsApi, useApplyEvent } from '../api';

const MAX_GALLERY = 10;

function Progress({ value, label }: { value: number; label: string }) {
  return (
    <div
      className="grid gap-1"
      role="progressbar"
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
        <div className="h-full bg-accent transition-[width]" style={{ width: `${value}%` }} />
      </div>
      <span className="text-xs text-muted">
        {label} · {value}%
      </span>
    </div>
  );
}

function AltField({ event, image }: { event: OrganizerEvent; image: EventImage }) {
  const applyEvent = useApplyEvent(event.organizationId);
  const [value, setValue] = useState(image.alt ?? '');
  const save = useMutation({
    mutationFn: () => eventsApi.setImageAlt(event.organizationId, event.id, image.id, value.trim()),
    onSuccess: applyEvent,
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  return (
    <Input
      aria-label="Image description"
      placeholder="Describe the image (for screen readers)"
      maxLength={200}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => value.trim() !== (image.alt ?? '') && save.mutate()}
    />
  );
}

/**
 * Cover and gallery management for a saved event. Files go straight from the
 * browser to Cloudinary with a server-issued signature; the API then verifies
 * the upload (format, size, dimensions) before attaching it.
 */
export function EventMediaManager({
  event,
  disabled,
}: {
  event: OrganizerEvent;
  disabled?: boolean;
}) {
  const orgId = event.organizationId;
  const applyEvent = useApplyEvent(orgId);
  const { data: capabilities, isPending } = useAccountCapabilities();
  const coverInput = useRef<HTMLInputElement>(null);
  const galleryInput = useRef<HTMLInputElement>(null);
  const [coverProgress, setCoverProgress] = useState<number | null>(null);
  const [galleryProgress, setGalleryProgress] = useState<{
    index: number;
    total: number;
    percent: number;
  } | null>(null);
  const onError = (e: unknown) => toast.error(getErrorMessage(e));

  const uploadCover = useMutation({
    mutationFn: async (file: File) => {
      setCoverProgress(0);
      const signature = await eventsApi.mediaSignature(orgId, event.id, 'cover');
      const { publicId } = await uploadSignedImage(signature, file, setCoverProgress);
      return eventsApi.setCover(orgId, event.id, publicId, event.coverImage?.alt ?? null);
    },
    onSuccess: (updated) => {
      applyEvent(updated);
      toast.success('Cover image updated');
    },
    onError,
    onSettled: () => setCoverProgress(null),
  });

  const removeCover = useMutation({
    mutationFn: () => eventsApi.removeCover(orgId, event.id),
    onSuccess: applyEvent,
    onError,
  });

  const uploadGallery = useMutation({
    mutationFn: async (files: File[]) => {
      let latest: OrganizerEvent | null = null;
      // Sequential: each upload is verified and attached before the next starts.
      for (const [index, file] of files.entries()) {
        setGalleryProgress({ index, total: files.length, percent: 0 });
        const signature = await eventsApi.mediaSignature(orgId, event.id, 'gallery');
        const { publicId } = await uploadSignedImage(signature, file, (percent) =>
          setGalleryProgress({ index, total: files.length, percent }),
        );
        latest = await eventsApi.addGalleryImage(orgId, event.id, publicId);
        applyEvent(latest);
      }
      return latest;
    },
    onSuccess: (latest) => latest && toast.success('Gallery updated'),
    onError,
    onSettled: () => setGalleryProgress(null),
  });

  const removeImage = useMutation({
    mutationFn: (imageId: string) => eventsApi.removeGalleryImage(orgId, event.id, imageId),
    onSuccess: applyEvent,
    onError,
  });
  const reorder = useMutation({
    mutationFn: (ids: string[]) => eventsApi.reorderGallery(orgId, event.id, ids),
    onSuccess: applyEvent,
    onError,
  });

  const move = (index: number, delta: -1 | 1) => {
    const ids = event.gallery.map((image) => image.id);
    const target = index + delta;
    if (target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target]!, ids[index]!];
    reorder.mutate(ids);
  };

  if (isPending) return null;
  if (!capabilities?.avatarUploadsEnabled) {
    return (
      <InlineAlert variant="info" title="Image uploads are not configured">
        Cloudinary credentials are not set on the server, so event images can't be uploaded yet.
      </InlineAlert>
    );
  }

  const room = MAX_GALLERY - event.gallery.length;
  const busy = disabled || uploadCover.isPending || uploadGallery.isPending;

  return (
    <div className="grid gap-6">
      <Card>
        <CardContent className="grid gap-4">
          <div>
            <h3 className="font-heading text-lg font-semibold">Cover image</h3>
            <p className="text-sm text-muted">
              Wide image, at least 1000×500 px. JPG, PNG or WebP up to 5 MB.
            </p>
          </div>
          <div className="relative aspect-[21/9] overflow-hidden rounded-card border border-border bg-elevated">
            {event.coverImage?.url ? (
              <img
                src={event.coverImage.url}
                alt={event.coverImage.alt ?? ''}
                className="size-full object-cover"
              />
            ) : (
              <div className="grid size-full place-items-center text-muted">
                <ImagePlus className="size-8" aria-hidden />
              </div>
            )}
          </div>
          {coverProgress !== null && <Progress value={coverProgress} label="Uploading cover" />}
          {event.coverImage && (
            <AltField key={event.coverImage.id} event={event} image={event.coverImage} />
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              disabled={busy}
              loading={uploadCover.isPending}
              onClick={() => coverInput.current?.click()}
            >
              <Upload aria-hidden /> {event.coverImage ? 'Replace cover' : 'Upload cover'}
            </Button>
            {event.coverImage && (
              <Button
                variant="ghost"
                disabled={busy}
                loading={removeCover.isPending}
                onClick={() => removeCover.mutate()}
              >
                <Trash2 aria-hidden /> Remove
              </Button>
            )}
          </div>
          <input
            ref={coverInput}
            type="file"
            accept={ACCEPTED_IMAGE_TYPES.join(',')}
            className="hidden"
            data-testid="cover-input"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) uploadCover.mutate(file);
              e.target.value = '';
            }}
          />
        </CardContent>
      </Card>

      <Card>
        <CardContent className="grid gap-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h3 className="font-heading text-lg font-semibold">Gallery</h3>
              <p className="text-sm text-muted">
                {event.gallery.length} of {MAX_GALLERY} images · at least 600×400 px
              </p>
            </div>
            <Button
              variant="outline"
              disabled={busy || room <= 0}
              onClick={() => galleryInput.current?.click()}
            >
              <ImagePlus aria-hidden /> Add images
            </Button>
          </div>
          {galleryProgress && (
            <Progress
              value={galleryProgress.percent}
              label={`Uploading ${galleryProgress.index + 1} of ${galleryProgress.total}`}
            />
          )}
          {event.gallery.length > 0 && (
            <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {event.gallery.map((image, index) => (
                <li key={image.id} className="grid gap-2 rounded-card border border-border p-2">
                  <div className="aspect-video overflow-hidden rounded-md bg-elevated">
                    {image.thumbnailUrl && (
                      <img
                        src={image.thumbnailUrl}
                        alt={image.alt ?? ''}
                        className="size-full object-cover"
                      />
                    )}
                  </div>
                  <AltField event={event} image={image} />
                  <div className="flex justify-between">
                    <div className="flex gap-1">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Move image ${index + 1} earlier`}
                        disabled={busy || index === 0}
                        onClick={() => move(index, -1)}
                      >
                        <ArrowLeft aria-hidden />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Move image ${index + 1} later`}
                        disabled={busy || index === event.gallery.length - 1}
                        onClick={() => move(index, 1)}
                      >
                        <ArrowRight aria-hidden />
                      </Button>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Remove image ${index + 1}`}
                      disabled={busy}
                      onClick={() => removeImage.mutate(image.id)}
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <input
            ref={galleryInput}
            type="file"
            multiple
            accept={ACCEPTED_IMAGE_TYPES.join(',')}
            className="hidden"
            data-testid="gallery-input"
            onChange={(e) => {
              const files = [...(e.target.files ?? [])].slice(0, room);
              if (files.length > 0) uploadGallery.mutate(files);
              e.target.value = '';
            }}
          />
        </CardContent>
      </Card>
    </div>
  );
}
